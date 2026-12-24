import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import path from "node:path";
import os from "node:os";
import { randomUUID } from "node:crypto";
import { supabase } from "../../src/lib/supabase";
import { runReconciliation } from "../../src/lib/reconciliation";
import { testDb } from "../helpers/targetDb";

// OW-60(b) targeted verification (2026-11-17): the REAL suspense_age reconciliation check (runReconciliation("suspense_age")) against a real PostgreSQL database that has the suspense-account migration, not a mocked engine.
// Items are created by the real ledger posting function (process_ledger_credit) and back-dated by the database owner, so the age tiers are measured on real rows. Local disposable database only (the guard in tests/setup.live.ts
// refuses anything else, and this file additionally requires a 127.0.0.1 address). Run with the guarded runner, e.g.  run_guarded_test.sh opfund_verify_v v <label> tests/reconciliation/suspense-age.live.test.ts
// What is proved: age calculation and both thresholds (24 h overdue/high, 72 h escalated/critical, 7 d urgent/critical) from half an hour either side; unresolved vs resolved/refunded items; an item with no recorded status is treated as
// unresolved; the unexplained-balance rule; no duplicate finding on a re-run; and that the check never moves money (no release, no ledger or status change).

const LOCAL = /^http:\/\/127\.0\.0\.1/.test(process.env.SUPABASE_URL ?? "");
const d = describe.skipIf(!LOCAL);
const PSQL = path.join(os.homedir(), "chiuba-tools", "pgsql", "bin", "psql.exe");
const sql = (q: string): string => execFileSync(PSQL, ["-h", "127.0.0.1", "-p", "5432", "-U", "postgres", "-d", testDb("opfund_verify_v"), "-At", "-v", "ON_ERROR_STOP=1", "-c", q], { encoding: "utf8" }).replace(/\r/g, "").trim();
const first = (q: string) => sql(q).split("\n")[0].trim();

const TAG = `SUSAGE-${Date.now()}`;
const tagged: Record<string, string> = {};   // label -> transaction id

/** A staged suspense item: a real credit to the suspense account, back-dated `ageHours`, with the given resolution status (null = none recorded). Resolved and refunded items also get their release debit, as the real release flow posts one. */
function seed(label: string, ageHours: number, status: "pending" | "resolved" | "refunded" | null, amount: number): string {
  const id = randomUUID(); tagged[label] = id;
  const meta = status === null ? "{}" : JSON.stringify({ resolutionStatus: status });
  sql(`do $$ declare s uuid; begin select id into s from accounts where account_type='suspense' and account_status='active'; insert into transactions (id, transaction_type, status, total_amount, currency, reference, metadata, created_at) values ('${id}','suspense_credit','pending',${amount},'NGN','${TAG}-${label}','${meta}'::jsonb, now() - interval '${ageHours} hours'); perform public.process_ledger_credit(s, '${id}', ${amount}, 'suspense age test'); update transactions set status='success' where id='${id}'; end $$`);
  if (status === "resolved" || status === "refunded") {
    const rel = randomUUID();
    sql(`do $$ declare s uuid; begin select id into s from accounts where account_type='suspense' and account_status='active'; insert into transactions (id, transaction_type, status, total_amount, currency, reference) values ('${rel}','withdrawal','pending',${amount},'NGN','${TAG}-${label}-release'); perform public.process_ledger_debit(s, '${rel}', ${amount}, 'suspense age test release'); update transactions set status='success' where id='${rel}'; end $$`);
  }
  return id;
}
const suspenseBalance = () => Number(first("select balance from accounts where account_type='suspense' and account_status='active'"));
const ledgerCount = () => Number(first("select count(*) from ledger_entries"));
async function findings(runId: string) {
  const { data, error } = await supabase.from("reconciliation_mismatches").select("transaction_id, issue_type, severity, description").eq("run_id", runId);
  if (error) throw new Error(error.message);
  return data ?? [];
}
// REPEATABILITY (OW-74 / FI-022, Day 8): the check never resolves its own finding, and the finding writer REFRESHES an existing open finding in place instead of writing a new row for the run. The unexplained-balance
// test below also leaves a permanent ₦321 in Suspense (the ledger is immutable, so it can never be undone). On a database that has run this file before, an open finding therefore already exists and a run-scoped read sees
// nothing. So the finding is read BY STATE (the single open row), the true variance comes from an independent SQL oracle, and every assertion is RELATIVE to a baseline stored at the start. Nothing here resolves a finding
// or changes financial history; each execution leaves one more ₦321 residue and refreshes the one open finding, which is the intended production behaviour.
const SUBJECT = "[subject=suspense-balance]";
async function openUnexplained() {
  const { data, error } = await supabase.from("reconciliation_mismatches").select("id, severity, description")
    .eq("issue_type", "suspense_unexplained_balance").eq("resolved", false).like("description", `%${SUBJECT}%`);
  if (error) throw new Error(error.message);
  return data ?? [];
}
/** Signed variance in the one open unexplained-balance finding: + = money held with no item to explain it, - = items claim money not held, 0 = no open finding. */
async function reportedVariance(): Promise<number> {
  const open = await openUnexplained();
  if (open.length === 0) return 0;
  if (open.length > 1) throw new Error(`expected at most one open unexplained-balance finding, found ${open.length}`);
  const m = /explain ₦(-?\d+): ₦(\d+) (is held with no item|is claimed by items)/.exec(open[0].description);
  if (!m) throw new Error("unexpected unexplained-balance wording: " + open[0].description);
  return (m[3].startsWith("is held") ? 1 : -1) * Number(m[2]);
}
/** INDEPENDENT ORACLE: the true variance from the ledger, written separately from the application code. = suspense balance minus the net ledger entries on the suspense account that belong to unresolved suspense_credit items (resolutionStatus not resolved/refunded). */
const trueVariance = (): number => Number(first(`select a.balance - coalesce((select sum(case when e.entry_type='credit' then e.amount else -e.amount end) from ledger_entries e join transactions t on t.id = e.transaction_id where e.account_id = a.id and t.transaction_type = 'suspense_credit' and t.status = 'success' and coalesce(t.metadata->>'resolutionStatus','') not in ('resolved','refunded')), 0) from accounts a where a.account_type='suspense' and a.account_status='active'`));

d("suspense_age on a real database (real reconciliation run)", () => {
  let baselineTrue = 0;

  it("exactly one active suspense account exists, so the check has an unambiguous account to read", () => {
    expect(Number(first("select count(*) from accounts where account_type='suspense' and account_status='active'"))).toBe(1);
  });

  it("BASELINE run before any seeding: completes; records what the database already shows (variance carried forward, not assumed to be zero)", async () => {
    const run = await runReconciliation("suspense_age");
    expect(run.status).toBe("completed");
    baselineTrue = trueVariance();
    expect(Number.isFinite(baselineTrue)).toBe(true);
    expect(await reportedVariance(), "what the check reports equals the independent oracle, on a clean or a reused database").toBe(baselineTrue);
  }, 600000);

  it("age tiers on real rows, half an hour either side of each threshold; resolved and refunded items are skipped; an item with no recorded status is unresolved", async () => {
    seed("t01h", 1, "pending", 101);
    seed("t23h30", 23.5, "pending", 102);
    seed("t24h30", 24.5, "pending", 103);
    seed("t71h30", 71.5, "pending", 104);
    seed("t72h30", 72.5, "pending", 105);
    seed("t167h30", 167.5, "pending", 106);
    seed("t168h30", 168.5, "pending", 107);
    seed("nostatus40h", 40, null, 108);
    seed("resolved100h", 100, "resolved", 109);
    seed("refunded100h", 100, "refunded", 110);

    const balance0 = suspenseBalance(); const ledger0 = ledgerCount();
    const statusBefore = sql(`select string_agg(id::text || ':' || status || ':' || coalesce(metadata->>'resolutionStatus','-'), ',' order by id) from transactions where reference like '${TAG}-%'`);
    const run = await runReconciliation("suspense_age");
    expect(run.status).toBe("completed");
    const rows = await findings(run.runId);
    const of = (label: string) => rows.find(r => r.transaction_id === tagged[label]);

    expect(of("t01h"), "1 h: not flagged").toBeUndefined();
    expect(of("t23h30"), "23.5 h: below the 24 h threshold, not flagged").toBeUndefined();
    for (const l of ["t24h30", "t71h30", "nostatus40h"]) { const r = of(l); expect(r, `${l} flagged`).toBeDefined(); expect(r!.issue_type).toBe("suspense_item_aged"); expect(r!.severity).toBe("high"); expect(r!.description).toMatch(/overdue/); }
    expect(of("nostatus40h")!.description).toMatch(/not recorded: treated as unresolved/);
    for (const l of ["t72h30", "t167h30"]) { const r = of(l); expect(r, `${l} flagged`).toBeDefined(); expect(r!.severity).toBe("critical"); expect(r!.description).toMatch(/ESCALATED/); }
    { const r = of("t168h30"); expect(r).toBeDefined(); expect(r!.severity).toBe("critical"); expect(r!.description).toMatch(/URGENT/); }
    expect(of("resolved100h"), "a resolved item is not reported").toBeUndefined();
    expect(of("refunded100h"), "a refunded item is not reported").toBeUndefined();
    // hours are computed from created_at (24.5 h -> 24 hours)
    expect(of("t24h30")!.description).toMatch(/waited in Suspense 24 hours/);

    // all seeded credits and releases are explained by the ledger, so the unexplained-balance variance is exactly what it was before seeding
    expect(trueVariance(), "seeded items are fully explained by the ledger: the true variance is unchanged").toBe(baselineTrue);
    expect(await reportedVariance(), "and the check reports exactly that").toBe(baselineTrue);

    // the check never moves money: balance, ledger and every item's status and resolution status unchanged
    expect(suspenseBalance()).toBe(balance0);
    expect(ledgerCount()).toBe(ledger0);
    expect(sql(`select string_agg(id::text || ':' || status || ':' || coalesce(metadata->>'resolutionStatus','-'), ',' order by id) from transactions where reference like '${TAG}-%'`)).toBe(statusBefore);
  }, 600000);

  it("RE-RUN: no duplicate finding for any item (one finding per aged item across runs)", async () => {
    const run = await runReconciliation("suspense_age");
    expect(run.status).toBe("completed");
    for (const l of ["t24h30", "t71h30", "t72h30", "t167h30", "t168h30", "nostatus40h"]) {
      const { count } = await supabase.from("reconciliation_mismatches").select("id", { count: "exact", head: true }).eq("transaction_id", tagged[l]).eq("issue_type", "suspense_item_aged");
      expect(count, `${l}: findings across runs`).toBe(1);
    }
  }, 600000);

  it("no duplicate suspense entries: the staged references are unique and there is still exactly one active suspense account", () => {
    expect(Number(first(`select count(*) from (select reference from transactions where reference like '${TAG}-%' group by 1 having count(*) > 1) s`))).toBe(0);
    expect(Number(first("select count(*) from accounts where account_type='suspense' and account_status='active'"))).toBe(1);
  });

  it("UNEXPLAINED BALANCE: money credited to Suspense by something that is not a staged item is reported as critical, with the exact variance", async () => {
    const id = randomUUID();
    sql(`do $$ declare s uuid; begin select id into s from accounts where account_type='suspense' and account_status='active'; insert into transactions (id, transaction_type, status, total_amount, currency, reference) values ('${id}','deposit','pending',321,'NGN','${TAG}-unexplained'); perform public.process_ledger_credit(s, '${id}', 321, 'not a staged suspense item'); update transactions set status='success' where id='${id}'; end $$`);
    const balance0 = suspenseBalance();
    const run = await runReconciliation("suspense_age");
    expect(run.status).toBe("completed");
    expect(trueVariance(), "the independent oracle sees exactly the new unexplained credit").toBe(baselineTrue + 321);
    const open = await openUnexplained();
    expect(open.length, "exactly ONE open unexplained-balance finding (created if none existed, refreshed in place if one did; never duplicated)").toBe(1);
    expect(open[0].severity).toBe("critical");
    expect(await reportedVariance(), "the open finding carries the new exact variance").toBe(baselineTrue + 321);
    expect(suspenseBalance()).toBe(balance0);   // reported only, never "fixed" by the check
  }, 600000);
});
