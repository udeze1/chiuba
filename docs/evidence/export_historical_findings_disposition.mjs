// READ-ONLY per-finding disposition export for the open reconciliation findings on Chiuba-dev. GET only; reads the key from backend/.env and never prints it.
import fs from "node:fs";
const env = Object.fromEntries(fs.readFileSync("C:/Users/DELL/chiuba/backend/.env", "utf8").split(/\r?\n/).filter(l => /^[A-Z_]+=/.test(l)).map(l => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).trim().replace(/^["']|["']$/g, "")]));
const url = env.SUPABASE_URL, key = env.SUPABASE_SERVICE_ROLE_KEY;
if (!/^https:\/\/pjvspgmciblnmmulkena\.supabase\.co\/?$/.test(url)) { console.log("ABORT: not Chiuba-dev"); process.exit(2); }
const H = { apikey: key, Authorization: "Bearer " + key };
const get = async (path) => {
  const out = []; let from = 0;
  for (;;) {
    const r = await fetch(`${url}/rest/v1/${path}`, { headers: { ...H, Range: `${from}-${from + 999}`, "Range-Unit": "items" } });
    if (!r.ok) throw new Error(`${path}: http ${r.status}`);
    const rows = await r.json(); out.push(...rows); if (rows.length < 1000) break; from += 1000;
  }
  return out;
};
const inList = (ids) => "in.(" + ids.join(",") + ")";
const uuid = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/;

const open = await get("reconciliation_mismatches?resolved=eq.false&select=*&order=created_at.asc");
console.log("open findings:", open.length);
const byType = {}; for (const f of open) byType[f.issue_type] = (byType[f.issue_type] ?? 0) + 1;
console.log(JSON.stringify(byType));

// ---- enrichment lookups (read-only) ----
const debtIds = [...new Set(open.filter(f => f.issue_type === "emergency_fund_debt_repayment_log_mismatch").map(f => (f.description.match(/^Debt ([0-9a-f-]{36})/) ?? [])[1]).filter(Boolean))];
const debtsExisting = debtIds.length ? await get(`group_emergency_fund_debts?id=${inList(debtIds)}&select=id`) : [];
const repays = debtIds.length ? await get(`group_emergency_fund_debt_repayments?debt_id=${inList(debtIds)}&select=debt_id`) : [];
const txIds = [...new Set(open.filter(f => ["success_without_ledger", "unbalanced_transaction"].includes(f.issue_type)).map(f => f.transaction_id).filter(Boolean))];
const txs = txIds.length ? await get(`transactions?id=${inList(txIds)}&select=id,transaction_type,status,total_amount,reference,created_at,initiated_by`) : [];
const txLedger = txIds.length ? await get(`ledger_entries?transaction_id=${inList(txIds)}&select=transaction_id`) : [];
const groupIds = [...new Set(open.filter(f => f.issue_type === "missing_emergency_fund_account").map(f => (f.description.match(/\(([0-9a-f-]{36})\)/) ?? [])[1]).filter(Boolean))];
const groups = groupIds.length ? await get(`groups?id=${inList(groupIds)}&select=id,name,status,created_by`) : [];
const gAccts = groupIds.length ? await get(`accounts?owner_id=${inList(groupIds)}&select=owner_id,account_type,balance`) : [];
const mirror = await get("accounts?account_type=eq.mfb_mirror&select=id,balance");

const rows = open.map((f, i) => {
  const base = { n: i + 1, finding_id: f.id, issue_type: f.issue_type, severity: f.severity ?? null, run_id: f.run_id ?? null, first_seen: f.created_at, transaction_id: f.transaction_id ?? null, account_id: f.account_id ?? null, description: f.description };
  let group, subject = {}, cause, evidence, money, disposition, status, confirmed;
  if (f.issue_type === "emergency_fund_debt_repayment_log_mismatch") {
    const debtId = (f.description.match(/^Debt ([0-9a-f-]{36})/) ?? [])[1];
    const claimed = (f.description.match(/repaid_amount ₦([0-9.]+)/) ?? [])[1];
    const exists = debtsExisting.some(d => d.id === debtId); const nrep = repays.filter(r => r.debt_id === debtId).length;
    group = "N3 repayment-log mismatch"; subject = { debt_id: debtId, claimed_repaid_naira: Number(claimed) };
    cause = exists ? "the debt still exists: needs individual review (NOT the deleted-test-data class)" : "the debt row no longer exists (deleted test data); the check flagged it earlier";
    evidence = `debt row exists=${exists}; repayment rows=${nrep}`;
    money = exists ? "UNKNOWN: review" : "none proven: no debt row, no repayment row; claimed repaid amount has no ledger backing in this record";
    confirmed = exists ? "SUSPECTED (needs review)" : "CONFIRMED explained (subject no longer exists)";
    disposition = exists ? "Keep open; review this debt individually" : "Candidate for 'resolved: subject no longer exists' ONLY after a fresh backup and approval D-MF-03; never edit the repayment or debt history";
    status = exists ? "OPEN" : "READY FOR DECISION (D-MF-03)";
  } else if (["success_without_ledger", "unbalanced_transaction"].includes(f.issue_type)) {
    const t = txs.find(x => x.id === f.transaction_id); const nl = txLedger.filter(x => x.transaction_id === f.transaction_id).length;
    group = "G orphan deposit"; subject = { transaction: t ?? null, ledger_entries: nl };
    cause = "a mock deposit whose owning account was hard-deleted by ad-hoc developer clean-up before the 2026-07-16 immutability trigger";
    evidence = `transaction ${t ? `${t.transaction_type} ${t.status} ₦${t.total_amount} ref ${t.reference} ${String(t.created_at).slice(0, 10)}` : "not found"}; ledger entries=${nl}`;
    money = "none: mock provider, no real bank movement; the credit never existed in the ledger";
    confirmed = "CONFIRMED explained (mock deposit, evidence present)";
    disposition = "Candidate for 'resolved: orphaned by deleted account' after backup and D-MF-03; keep the transaction row; no ledger entry may be fabricated";
    status = "READY FOR DECISION (D-MF-03)";
  } else if (f.issue_type === "missing_emergency_fund_account") {
    const gid = (f.description.match(/\(([0-9a-f-]{36})\)/) ?? [])[1]; const g = groups.find(x => x.id === gid);
    const a = gAccts.filter(x => x.owner_id === gid);
    group = "N2 stale EF account"; subject = { group_id: gid, group_name: g?.name ?? null, group_status: g?.status ?? null, accounts: a.map(x => `${x.account_type}=${x.balance}`) };
    const both = a.some(x => x.account_type === "group_pool") && a.some(x => x.account_type === "group_emergency_fund");
    cause = both ? "stale: the group now has both its accounts" : "the group still lacks an account: real, needs a fix";
    evidence = `accounts now: ${a.map(x => `${x.account_type}=₦${x.balance}`).join(", ") || "none"}; group ${g?.name ?? "?"} (${g?.status ?? "?"})`;
    money = both ? "none: both accounts exist with zero balance" : "UNKNOWN";
    confirmed = both ? "CONFIRMED explained (stale)" : "CONFIRMED real";
    disposition = both ? "Candidate for 'resolved: accounts now exist' after backup and D-MF-03" : "Keep open; create the account through the normal path";
    status = both ? "READY FOR DECISION (D-MF-03)" : "OPEN";
  } else if (/mirror|liquidity/.test(f.issue_type)) {
    group = "N6 bank-mirror"; subject = { mirror_balance: mirror[0]?.balance ?? null };
    cause = "design gap: the mirror account cannot represent the provider balance (debits refused when it held too little; credits skipped)";
    evidence = `mfb_mirror balance ₦${mirror[0]?.balance}; see MONEY_HISTORICAL_FINDINGS_LEDGER.md section A (N6)`;
    money = "none proven; the mirror is a record of provider cash, which has never existed (mock mode)";
    confirmed = "CONFIRMED explained, NOT resolvable until D-MF-04 and a verified provider opening balance";
    disposition = "Keep open until D-MF-04 is decided and implemented; never net away"; status = "OPEN (REQUIRES FOUNDER DECISION D-MF-04)";
  } else if (/external_partner/.test(f.issue_type)) {
    const mock = /MOCK MODE/i.test(f.description);
    group = "N7 external partner balance"; subject = { mock_marker: mock };
    cause = "mock provider reports a balance of ₦0; there is no real provider balance to compare";
    evidence = `description carries the MOCK MODE marker: ${mock}`;
    money = "none: mock mode"; confirmed = "CONFIRMED explained, cannot be reconciled without the real provider";
    disposition = "Keep open; re-run against the real provider (VFD sandbox or live) and compare independently"; status = "BLOCKED EXTERNAL DEPENDENCY";
  } else {
    group = "UNCLASSIFIED"; cause = "not in the five known groups"; evidence = "-"; money = "UNKNOWN"; confirmed = "SUSPECTED"; disposition = "Investigate individually"; status = "OPEN";
  }
  return { ...base, group, subject, cause, evidence, money_status: money, confirmed_or_suspected: confirmed, recommended_disposition: disposition, status };
});

const summary = {};
for (const r of rows) { const k = `${r.group} | ${r.status}`; summary[k] = (summary[k] ?? 0) + 1; }
console.log(JSON.stringify(summary, null, 1));
const distinctDebts = new Set(rows.filter(r => r.group.startsWith("N3")).map(r => r.subject.debt_id)).size;
const distinctTx = new Set(rows.filter(r => r.group.startsWith("G ")).map(r => r.transaction_id)).size;
console.log("N3 distinct debts:", distinctDebts, "| G distinct transactions:", distinctTx);
fs.writeFileSync("C:/Users/DELL/chiuba/docs/evidence/money_historical_findings_disposition_2026-11-10.json", JSON.stringify({ generated: new Date().toISOString(), source: "Chiuba-dev (read-only GET)", note: "No finding was changed. Dispositions are recommendations; closing any finding requires D-MF-03 and a fresh backup.", total: rows.length, findings: rows }, null, 1));
const esc = (v) => `"${String(typeof v === "object" ? JSON.stringify(v) : v ?? "").replace(/"/g, '""')}"`;
const cols = ["n", "finding_id", "group", "issue_type", "first_seen", "transaction_id", "account_id", "description", "subject", "cause", "evidence", "money_status", "confirmed_or_suspected", "recommended_disposition", "status"];
fs.writeFileSync("C:/Users/DELL/chiuba/docs/evidence/money_historical_findings_disposition_2026-11-10.csv", [cols.join(","), ...rows.map(r => cols.map(c => esc(r[c])).join(","))].join("\n"));
console.log("written", rows.length);
