import { describe, it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import os from "node:os";
import path from "node:path";

// Founder visibility: the Command Center money-control checks against real PostgreSQL. They must be READ-ONLY, say in plain words what happened / whether customer money is affected / what to do,
// never show OK for something that is not clean, and show held deposits, held payouts, uncertain provider outcomes and operating-funds warnings when they exist.
// Run with ~/chiuba-tools/s1live/run_live_twopin.sh. Refused anywhere else.
const LOCAL = /^http:\/\/127\.0\.0\.1/.test(process.env.SUPABASE_URL ?? "") && process.env.TWOPIN_LIVE === "1";
const d = describe.skipIf(!LOCAL);
process.env.VFD_MOCK_MODE = "true"; process.env.OTP_MOCK_MODE = "true"; process.env.NODE_ENV = "test";

import { buildMoneyControlChecks, MONEY_CHECK_KEYS } from "../../src/lib/opsMoneyChecks";
import { buildDrilldown } from "../../src/lib/opsDrilldown";
import { testDb } from "../helpers/targetDb";

const PSQL = path.join(os.homedir(), "chiuba-tools", "pgsql", "bin", "psql.exe");
const sql = (q: string): string => execFileSync(PSQL, ["-h", "127.0.0.1", "-p", "5432", "-U", "postgres", "-d", testDb("twopin_rehearsal"), "-v", "ON_ERROR_STOP=1", "-At", "-c", q], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const snap = () => sql("select (select count(*) from transactions) || '|' || (select count(*) from ledger_entries) || '|' || (select coalesce(sum(balance),0) from accounts) || '|' || (select count(*) from reconciliation_mismatches where resolved)");

d("Command Center: money-control checks (real database)", () => {
  it("eight checks, each honest and in plain words, and the whole thing changes nothing", async () => {
    const before = snap();
    const checks = await buildMoneyControlChecks();
    expect(snap()).toBe(before);
    expect(checks.map(c => c.key).sort()).toEqual([...MONEY_CHECK_KEYS].sort());
    for (const c of checks) {
      expect(["ok", "warn", "critical", "unknown"]).toContain(c.status); expect(c.summary.length).toBeGreaterThan(20);
      if (c.status !== "unknown") for (const k of ["whyItMatters", "customerMoney", "needsAttention", "alreadyDone"]) expect(typeof (c.details as any)?.[k], `${c.key}.${k}`).toBe("string");
    }
    // the bank mirror has no verified opening balance in this database: it must NOT be shown as fine
    expect(checks.find(c => c.key === "bank_mirror")!.status).not.toBe("ok");
    // an unset buffer must not give the impression of adequate liquidity
    const op = checks.find(c => c.key === "operating_funds")!; if (op.status !== "unknown") { expect(op.status).not.toBe("ok"); expect(op.summary).toMatch(/No operating buffer has been set|NEGATIVE|below/); }
  });

  it("the money-integrity control agrees with the report itself: it is NEVER ok while the report lists anything that needs attention (a missing key must not read as clean)", async () => {
    const na = Number(sql("select jsonb_array_length(money_integrity_report(60, 0, false)->'needs_attention')"));
    const c = (await buildMoneyControlChecks()).find(x => x.key === "money_integrity")!;
    if (na > 0) expect(c.status).not.toBe("ok"); else expect(c.status).toBe("ok");
    expect(na).toBeGreaterThan(0);                  // this shared test database always has open measures; if that ever changes this test must be updated deliberately
  });

  it("every drill-down answers all ten questions in words, lists its rows, is read-only, and shows backup readiness as UNKNOWN rather than healthy", async () => {
    const before = snap();
    for (const key of MONEY_CHECK_KEYS) {
      const d = (await buildDrilldown(key))!; expect(d, key).toBeTruthy();
      for (const [q, v] of Object.entries(d.answers)) expect(String(v).length, key + "." + q).toBeGreaterThan(0);
      expect(["ok", "warn", "critical", "unknown"]).toContain(d.status);
      if (d.status === "ok") expect(d.answers.resolved).toMatch(/^Yes/); else expect(d.answers.resolved).not.toMatch(/^Yes/);
    }
    expect(snap()).toBe(before);
    expect((await buildDrilldown("backup_readiness"))!.status).toBe("unknown");
    expect(await buildDrilldown("not_a_check")).toBeNull();
  }, 240_000);

  it("a held mismatched deposit, a held old payout and an uncertain provider outcome each appear, with their plain-language meaning", async () => {
    const dep = randomUUID(), pay = randomUUID(), air = randomUUID();
    sql(`insert into transactions(id, transaction_type, total_amount, status, reference, created_at, metadata) values ('${dep}', 'deposit', 3000, 'failed', 'OPS-D-${dep.slice(0, 8)}', now() - interval '30 hours', '{"requiresManualReview": true, "amountVerification": {"status": "quarantined", "reason": "amount_lower", "requestedAmount": 3000, "confirmedAmount": 1000}}')`);
    sql(`insert into transactions(id, transaction_type, total_amount, status, reference, created_at, metadata) values ('${pay}', 'payout', 2500, 'pending', 'OPS-P-${pay.slice(0, 8)}', now() - interval '3 hours', '{"requiresManualReview": true}')`);
    sql(`insert into transactions(id, transaction_type, total_amount, status, reference, created_at, metadata) values ('${air}', 'airtime', 500, 'pending', 'OPS-A-${air.slice(0, 8)}', now() - interval '2 hours', '{"providerOutcome": "unknown"}')`);
    const before = snap(); const checks = await buildMoneyControlChecks(); expect(snap()).toBe(before);
    const held = checks.find(c => c.key === "held_deposits")!; expect(held.status).toBe("critical"); expect(held.summary).toMatch(/NOT been credited/); expect(held.summary).toMatch(/held for review/); expect((held.details as any).customerMoney).toMatch(/not yet credited/);
    const payout = checks.find(c => c.key === "payout_recovery")!; expect(payout.status).toBe("critical"); expect(payout.summary).toMatch(/nothing was sent twice/);
    const unc = checks.find(c => c.key === "uncertain_outcomes")!; expect(["warn", "critical"]).toContain(unc.status); expect(unc.summary).toMatch(/None is refunded, completed or re-sent without the provider's answer or approved evidence/);
    const thr = checks.find(c => c.key === "pending_thresholds")!; expect(thr.status).not.toBe("ok"); expect(thr.summary).toMatch(/alert only/);
  });
});
