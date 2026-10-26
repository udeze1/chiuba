import { describe, it, expect, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";

// The REAL triage-resolution statement (scripts/reconciliation_triage_resolution_final.sql) run in an in-process Postgres over a
// small synthetic copy of the tables it touches. It proves the predicates select only what they should, the guard refuses to
// write on any drift, only reconciliation_mismatches.resolved and audit_logs change, and a second run changes nothing.
// Nothing here connects to any project. The approved production counts are swapped for the synthetic counts below.

const ROOT = path.join(__dirname, "..", "..", "..");
const FINAL = fs.readFileSync(path.join(ROOT, "scripts", "reconciliation_triage_resolution_final.sql"), "utf8");
const PREVIEW = fs.readFileSync(path.join(ROOT, "scripts", "reconciliation_triage_preview.sql"), "utf8");

const SCHEMA = `
CREATE TABLE profiles (user_id uuid PRIMARY KEY, full_name text);
CREATE TABLE transactions (id uuid PRIMARY KEY, transaction_type text, status text, initiated_by uuid, total_amount numeric, reference text, metadata jsonb DEFAULT '{}'::jsonb, idempotency_key text, created_at timestamptz DEFAULT now());
CREATE TABLE accounts (id uuid PRIMARY KEY, account_type text, owner_id uuid, balance numeric DEFAULT 0);
CREATE TABLE ledger_entries (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), transaction_id uuid, account_id uuid, entry_type text, amount numeric);
CREATE TABLE groups (id uuid PRIMARY KEY, name text);
CREATE TABLE group_emergency_fund_debts (id uuid PRIMARY KEY, group_id uuid, user_id uuid);
CREATE TABLE reconciliation_mismatches (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), run_id uuid, transaction_id uuid, issue_type text, severity text, description text, resolved boolean DEFAULT false, created_at timestamptz DEFAULT now());
CREATE TABLE audit_logs (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid, action text NOT NULL, entity_type text, entity_id uuid, metadata jsonb, created_at timestamptz NOT NULL DEFAULT now());
`;

let db: PGlite;
let n = 0;
const uid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;

async function user(name: string) { const id = uid(); await db.query(`INSERT INTO profiles VALUES ($1,$2)`, [id, name]); return id; }
async function account(type: string, owner: string | null = null) { const id = uid(); await db.query(`INSERT INTO accounts (id, account_type, owner_id) VALUES ($1,$2,$3)`, [id, type, owner]); return id; }
async function tx(o: { type: string; by?: string | null; amount?: number; ref?: string | null; meta?: object; at?: string; id?: string; key?: string }) {
  const id = o.id ?? uid();
  await db.query(`INSERT INTO transactions (id, transaction_type, status, initiated_by, total_amount, reference, metadata, created_at, idempotency_key) VALUES ($1,$2,'success',$3,$4,$5,$6,$7,$8)`,
    [id, o.type, o.by ?? null, o.amount ?? 100, o.ref ?? null, JSON.stringify(o.meta ?? {}), o.at ?? "2026-10-01T10:00:00Z", o.key ?? null]);
  return id;
}
async function entry(txId: string, acct: string, type: "debit" | "credit", amount: number) { await db.query(`INSERT INTO ledger_entries (transaction_id, account_id, entry_type, amount) VALUES ($1,$2,$3,$4)`, [txId, acct, type, amount]); }
async function finding(issue: string, o: { tx?: string; desc?: string; sev?: string } = {}) {
  const id = uid();
  await db.query(`INSERT INTO reconciliation_mismatches (id, transaction_id, issue_type, severity, description) VALUES ($1,$2,$3,$4,$5)`, [id, o.tx ?? null, issue, o.sev ?? "critical", o.desc ?? `${issue} test`]);
  return id;
}
const isOpen = async (id: string) => ((await db.query<{ resolved: boolean }>(`SELECT resolved FROM reconciliation_mismatches WHERE id=$1`, [id])).rows[0].resolved === false);

/** The statement with its approved production counts replaced by the synthetic ones. */
function withCounts(sql: string, counts: Record<string, number>) {
  return sql.replace(/\('([A-Z0-9]+)',\s*\d+,/g, (m, cls) => (cls in counts ? `('${cls}', ${counts[cls]},` : m));
}

let ids: Record<string, string>;
let before: Record<string, unknown>;
const snapshot = async () => ({
  ledger: (await db.query(`SELECT * FROM ledger_entries ORDER BY id`)).rows,
  accounts: (await db.query(`SELECT * FROM accounts ORDER BY id`)).rows,
  transactions: (await db.query(`SELECT * FROM transactions ORDER BY id`)).rows,
  profiles: (await db.query(`SELECT * FROM profiles ORDER BY user_id`)).rows,
});

beforeEach(async () => {
  db = new PGlite(); n = 0;
  await db.exec(`CREATE EXTENSION IF NOT EXISTS pgcrypto;`).catch(() => undefined);
  await db.exec(SCHEMA);
  ids = {};
  const zz = await user("ZZ_TEST_FIXTURE (efd-1-0)");
  const dev = await user("DEV · Ngozi 3");
  const real = await user("Chinedu Okafor");
  const fixture = await user("Real E2E Fixture 1789993925682");
  const zzWallet = await account("user_main", zz);
  const realWallet = await account("user_main", real);
  const fixtureWallet = await account("user_main", fixture);
  const pool = await account("group_pool"); const ef = await account("group_emergency_fund");

  // A: test and development-persona users (selected). A real customer's transaction stays open.
  ids.A1 = await finding("stuck_pending", { tx: await tx({ type: "payout", by: zz }) });
  ids.A2 = await finding("success_without_ledger", { tx: await tx({ type: "deposit", by: dev }) });
  const aTouchingReal = await tx({ type: "transfer", by: zz }); await entry(aTouchingReal, zzWallet, "debit", 50); await entry(aTouchingReal, realWallet, "credit", 50);
  ids.A_touches_real_wallet = await finding("unbalanced_transaction", { tx: aTouchingReal });
  ids.REAL = await finding("success_without_ledger", { tx: await tx({ type: "deposit", by: real }) });

  // E: superseded payout check, balanced, two credits, EF credit = deducted_for_debt. Beats A (the initiator is a test user too).
  const e = await tx({ type: "payout", by: zz, amount: 9700, meta: { deducted_for_debt: 2000 } });
  await entry(e, pool, "debit", 9700); await entry(e, zzWallet, "credit", 7700); await entry(e, ef, "credit", 2000);
  ids.E1 = await finding("unbalanced_transaction", { tx: e, desc: "PAY-1: expected exactly 1 debit + 1 credit for a payout, found 1 debit(s) + 2 credit(s)" });
  const eBad = await tx({ type: "payout", by: zz, amount: 9700, meta: { deducted_for_debt: 2000 } });      // credits do NOT add up: falls to A, not E
  await entry(eBad, pool, "debit", 9700); await entry(eBad, zzWallet, "credit", 7000); await entry(eBad, ef, "credit", 2000);
  ids.E_unbalanced_goes_to_A = await finding("unbalanced_transaction", { tx: eBad, desc: "PAY-2: expected exactly 1 debit + 1 credit for a payout, found 1 debit(s) + 2 credit(s)" });

  // B: three provable shapes; each lookalike stays open.
  ids.B1 = await finding("success_without_ledger", { tx: await tx({ type: "emergency_fund_disbursement", amount: 30 }) });
  ids.B2 = await finding("unbalanced_transaction", { tx: await tx({ type: "emergency_fund_disbursement", amount: 77, ref: "ZZEFD-123" }) });
  ids.B3 = await finding("unbalanced_transaction", { tx: await tx({ type: "emergency_fund_disbursement", amount: 500, meta: { test: "ownership-attribution-regression" } }) });
  const bWithLedger = await tx({ type: "emergency_fund_disbursement", amount: 30 }); await entry(bWithLedger, ef, "debit", 30); await entry(bWithLedger, pool, "credit", 30);
  ids.B_with_ledger = await finding("unbalanced_transaction", { tx: bWithLedger });
  ids.B_has_initiator = await finding("success_without_ledger", { tx: await tx({ type: "emergency_fund_disbursement", amount: 30, by: real }) });
  ids.B_other_amount = await finding("success_without_ledger", { tx: await tx({ type: "emergency_fund_disbursement", amount: 31 }) });

  // C: the 2026-09-21 run. The same shape on another day stays open.
  ids.C1 = await finding("unbalanced_transaction", { tx: await tx({ type: "transfer", amount: 777, at: "2026-09-21T09:00:00Z" }) });
  const c2 = await tx({ type: "transfer", amount: 777, by: fixture, ref: "REAL-REF-1789993927829", at: "2026-09-21T09:00:00Z" }); await entry(c2, fixtureWallet, "debit", 777);
  ids.C2 = await finding("unbalanced_transaction", { tx: c2 });
  ids.C_other_day = await finding("unbalanced_transaction", { tx: await tx({ type: "transfer", amount: 777, at: "2026-09-20T09:00:00Z" }) });

  // D: a test prefix is accepted only with independent proof; a bare or look-alike prefix stays open.
  const testId = "4113b713-0000-4000-8000-000000000001";
  const fixtureNote = { data_integrity_note: "synthetic integration-test fixture inserted directly by scripts/integration-test.ts, never went through the real API or ledger" };
  ids.D1 = await finding("stuck_pending", { tx: await tx({ type: "payout", by: uid(), ref: "ZZPAY-1785960161267", meta: { group_id: uid() } }) });       // group_id names no existing group
  ids.D2 = await finding("success_without_ledger", { tx: await tx({ type: "transfer", by: uid(), id: testId, ref: "TEST-4113b713", meta: fixtureNote }) });
  ids.D3 = await finding("stuck_pending", { tx: await tx({ type: "emergency_fund_repayment", by: uid(), ref: "ZZEFR-1785960167590", key: "zz-efrepay-test-1785960167590" }) });
  ids.D4 = await finding("unbalanced_transaction", { tx: await tx({ type: "fee", ref: "INTEGRITY-TEST-abc", meta: { purpose: "ledger_hash_reproducibility_test" } }) });
  ids.D_lookalike = await finding("stuck_pending", { tx: await tx({ type: "payout", by: uid(), ref: "ATTEST-1" }) });
  ids.D_bare_TEST_prefix = await finding("success_without_ledger", { tx: await tx({ type: "transfer", by: uid(), ref: "TEST-deadbeef", amount: 50000 }) });   // no proof: stays open
  ids.D_TEST_wrong_id = await finding("success_without_ledger", { tx: await tx({ type: "transfer", by: uid(), ref: "TEST-cafe1234", meta: fixtureNote }) });   // reference does not match its own id
  const realGroup0 = uid(); await db.query(`INSERT INTO groups VALUES ($1,'A real group')`, [realGroup0]);
  ids.D_ZZPAY_real_group = await finding("stuck_pending", { tx: await tx({ type: "payout", by: uid(), ref: "ZZPAY-1", meta: { group_id: realGroup0 } }) });
  ids.D_ZZEFR_no_key = await finding("stuck_pending", { tx: await tx({ type: "emergency_fund_repayment", by: uid(), ref: "ZZEFR-1" }) });

  // F: null-initiator ₦30 deposit fixtures.
  ids.F1 = await finding("success_without_ledger", { tx: await tx({ type: "deposit", amount: 30 }) });
  ids.F_real_looking = await finding("success_without_ledger", { tx: await tx({ type: "deposit", amount: 5000 }) });

  // G: the documented orphan is never selected.
  ids.G = await finding("unbalanced_transaction", { tx: await tx({ type: "deposit", ref: "DEP-1783885801933-GSAD1X", amount: 10000 }) });

  // N1-N5 and the kept-open N6/N7.
  const zzGroup = uid(), realGroup = uid();
  await db.query(`INSERT INTO groups VALUES ($1,'ZZ_TEST_GROUP_1'), ($2,'Enugu Market Ajo')`, [zzGroup, realGroup]);
  ids.N1 = await finding("missing_pool_account", { desc: `Group "ZZ_TEST_GROUP_1" (${zzGroup}) has no pool account` });
  ids.N1_real = await finding("missing_pool_account", { desc: `Group "Enugu Market Ajo" (${realGroup}) has no pool account` });
  ids.N2 = await finding("missing_emergency_fund_account", { desc: `Group "ZZ Test Payout Group" (${uid()}) has no Emergency Fund account` });
  ids.N2_real = await finding("missing_emergency_fund_account", { desc: `Group "Test Ajo" (${realGroup}) has no Emergency Fund account` });
  const debtZz = uid(), debtReal = uid(), debtGone = uid();
  await db.query(`INSERT INTO group_emergency_fund_debts VALUES ($1,$2,$3), ($4,$5,$3)`, [debtZz, zzGroup, zz, debtReal, realGroup]);
  ids.N3 = await finding("emergency_fund_debt_repayment_log_mismatch", { desc: `Debt ${debtZz}: repaid_amount ₦15 ≠ sum of logged repayments ₦0.00` });
  ids.N3_real_group = await finding("emergency_fund_debt_repayment_log_mismatch", { desc: `Debt ${debtReal}: repaid_amount ₦15 ≠ sum of logged repayments ₦0.00` });
  ids.N3_debt_gone = await finding("emergency_fund_debt_repayment_log_mismatch", { desc: `Debt ${debtGone}: repaid_amount ₦15 ≠ sum of logged repayments ₦0.00` });
  ids.N4_zz = await finding("emergency_fund_balance_mismatch", { desc: `Group "ZZ_TEST_EFD_GROUP_1" Emergency Fund ₦50000 ≠ skims` });
  ids.N4_dev = await finding("emergency_fund_balance_mismatch", { desc: `Group "DEV · Savings Circle 10-09 16:06" Emergency Fund ₦12360 ≠ skims` });
  ids.N4_real = await finding("emergency_fund_balance_mismatch", { desc: `Group "Enugu Market Ajo" Emergency Fund ₦50000 ≠ skims` });
  ids.N5 = await finding("pool_balance_mismatch", { desc: `Group "ZZ_TEST_EFD_GROUP_1" pool ₦0 ≠ net contributions` });
  ids.N6 = await finding("mfb_mirror_balance_mismatch", { sev: "high", desc: "mfb_mirror ₦19 ≠ expected" });
  ids.N7 = await finding("external_partner_balance_mismatch", { sev: "low", desc: "[MOCK MODE] CHiUBA-recorded total" });
  before = await snapshot();
});

const SYNTH = { A: 3, B: 3, C: 2, D: 4, E: 1, F: 1, N1: 1, N2: 1, N3: 1, N4: 2, N5: 1 };
const RESOLVED = ["A1", "A2", "E1", "E_unbalanced_goes_to_A", "B1", "B2", "B3", "C1", "C2", "D1", "D2", "D3", "D4", "F1", "N1", "N2", "N3", "N4_zz", "N4_dev", "N5"];
// A_touches_real_wallet is a test user's transaction with a ledger entry on a real customer's wallet: the universal guard keeps it open.
const STAYS_OPEN = ["A_touches_real_wallet", "REAL", "B_with_ledger", "B_has_initiator", "B_other_amount", "C_other_day", "D_lookalike", "D_bare_TEST_prefix", "D_TEST_wrong_id", "D_ZZPAY_real_group", "D_ZZEFR_no_key", "F_real_looking", "G", "N1_real", "N2_real", "N3_real_group", "N3_debt_gone", "N4_real", "N6", "N7"];

describe("triage resolution statement (real SQL, synthetic data)", () => {
  // A = A1, A2, E_unbalanced_goes_to_A  (3); the wallet-touching finding is excluded by the universal guard.
  const counts = { ...SYNTH, A: 3 };

  it("the preview selects exactly the intended findings and nothing else", async () => {
    const r = await db.query<{ k: string; v: string }>(withCounts(PREVIEW, counts));
    const check = r.rows.filter(x => x.k === "check").map(x => x.v);
    expect(check.every(v => v.endsWith(" OK")), check.join("; ")).toBe(true);
    expect(r.rows.find(x => x.k === "total_selected")!.v).toBe(String(RESOLVED.length));
    expect(r.rows.find(x => x.k === "selected_with_ledger_entries_on_customer_wallets_outside_test")!.v).toBe("0");
    expect(r.rows.find(x => x.k === "orphan_G_untouched")!.v).toBe("1");
    expect((await snapshot())).toEqual(before);        // read-only
    for (const k of RESOLVED) expect(await isOpen(ids[k]), k).toBe(true);   // the preview resolved nothing
  });

  it("resolves exactly the approved classes, writes one audit row each, and changes nothing else", async () => {
    const r = await db.query<any>(withCounts(FINAL, counts));
    expect(r.rows.every(x => x.guard_ok === true)).toBe(true);
    expect(r.rows.reduce((s, x) => s + Number(x.resolved_now), 0)).toBe(RESOLVED.length);
    for (const k of RESOLVED) expect(await isOpen(ids[k]), `${k} should be resolved`).toBe(false);
    for (const k of STAYS_OPEN) expect(await isOpen(ids[k]), `${k} should stay open`).toBe(true);

    const audit = (await db.query<any>(`SELECT * FROM audit_logs`)).rows;
    expect(audit).toHaveLength(RESOLVED.length);
    expect(new Set(audit.map(a => a.entity_id))).toEqual(new Set(RESOLVED.map(k => ids[k])));
    for (const a of audit) {
      expect(a.action).toBe("reconciliation_mismatch_resolved");
      expect(a.user_id).toBeNull();
      expect(a.metadata.reason).toMatch(/not customer money|left unchanged/);
      expect(a.metadata.class).toBeTruthy();
    }
    expect((await snapshot())).toEqual(before);        // ledger, accounts, transactions, profiles untouched
    const flipped = await db.query(`SELECT count(*)::int n FROM reconciliation_mismatches WHERE resolved`);
    expect((flipped.rows[0] as any).n).toBe(RESOLVED.length);
  });

  it("the first matching class wins: a balanced stale-check payout is E, an unbalanced one falls to A", async () => {
    await db.query(withCounts(FINAL, counts));
    const byEntity = Object.fromEntries((await db.query<any>(`SELECT entity_id, metadata->>'class' c FROM audit_logs`)).rows.map(a => [a.entity_id, a.c]));
    expect(byEntity[ids.E1]).toBe("E");
    expect(byEntity[ids.E_unbalanced_goes_to_A]).toBe("A");
    expect(byEntity[ids.B1]).toBe("B"); expect(byEntity[ids.C2]).toBe("C"); expect(byEntity[ids.D1]).toBe("D"); expect(byEntity[ids.F1]).toBe("F");
    expect(["N1", "N2", "N3", "N4_zz", "N4_dev", "N5"].map(k => byEntity[ids[k]])).toEqual(["N1", "N2", "N3", "N4", "N4", "N5"]);
  });

  it("the guard refuses to write anything when any class count has drifted from the approved count", async () => {
    // an extra open finding that would join class B appears after approval
    await finding("success_without_ledger", { tx: await tx({ type: "emergency_fund_disbursement", amount: 30 }) });
    const r = await db.query<any>(withCounts(FINAL, counts));
    expect(r.rows.every(x => x.guard_ok === false)).toBe(true);
    expect(r.rows.reduce((s, x) => s + Number(x.resolved_now), 0)).toBe(0);
    expect((await db.query(`SELECT count(*)::int n FROM reconciliation_mismatches WHERE resolved`)).rows[0]).toEqual({ n: 0 });
    expect((await db.query(`SELECT count(*)::int n FROM audit_logs`)).rows[0]).toEqual({ n: 0 });
  });

  it("run twice: the second run changes nothing (the guard sees zero selected and refuses)", async () => {
    await db.query(withCounts(FINAL, counts));
    const second = await db.query<any>(withCounts(FINAL, counts));
    expect(second.rows.every(x => x.guard_ok === false)).toBe(true);
    expect((await db.query(`SELECT count(*)::int n FROM audit_logs`)).rows[0]).toEqual({ n: RESOLVED.length });
  });

  it("the committed script carries the approved production counts and never names a table it must not write", () => {
    const approved = Object.fromEntries([...FINAL.matchAll(/\('([A-Z0-9]+)',\s*(\d+),/g)].map(m => [m[1], Number(m[2])]));
    expect(approved).toEqual({ A: 1054, B: 2287, C: 15, D: 35, E: 23, F: 61, N1: 452, N2: 3, N3: 287, N4: 14, N5: 11 });
    expect(FINAL).not.toMatch(/\b(UPDATE|DELETE\s+FROM|INSERT\s+INTO|TRUNCATE|ALTER|DROP)\s+(ledger_entries|accounts|transactions|profiles|groups)\b/i);
    expect([...FINAL.matchAll(/\bUPDATE\s+(\w+)/gi)].map(m => m[1])).toEqual(["reconciliation_mismatches"]);
    expect([...FINAL.matchAll(/\bINSERT\s+INTO\s+(\w+)/gi)].map(m => m[1])).toEqual(["audit_logs"]);
    expect(FINAL).not.toMatch(/\bDELETE\b|\bTRUNCATE\b/i);
    expect(PREVIEW).not.toMatch(/\b(UPDATE|DELETE|INSERT|TRUNCATE|ALTER|DROP)\b/i);
  });
});
