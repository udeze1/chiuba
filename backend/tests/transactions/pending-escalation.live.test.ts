import { describe, it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import os from "node:os";
import path from "node:path";

// D-MF-07 against real PostgreSQL: an overdue pending transaction raises an alert event and fails the job (which is what pages operations), and NOTHING else changes: the transaction stays
// pending, no ledger entry, no new transaction, no refund, no retry. Run with ~/chiuba-tools/s1live/run_live_twopin.sh. Refused anywhere else.
const LOCAL = /^http:\/\/127\.0\.0\.1/.test(process.env.SUPABASE_URL ?? "") && process.env.TWOPIN_LIVE === "1";
const d = describe.skipIf(!LOCAL);
process.env.VFD_MOCK_MODE = "true"; process.env.OTP_MOCK_MODE = "true"; process.env.NODE_ENV = "test";

import { runPendingTransactionEscalation } from "../../src/lib/pendingEscalation";
import { testDb } from "../helpers/targetDb";

const PSQL = path.join(os.homedir(), "chiuba-tools", "pgsql", "bin", "psql.exe");
const sql = (q: string): string => execFileSync(PSQL, ["-h", "127.0.0.1", "-p", "5432", "-U", "postgres", "-d", testDb("twopin_rehearsal"), "-v", "ON_ERROR_STOP=1", "-At", "-c", q], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

d("pending-transaction escalation (real database)", () => {
  it("raises an event and fails the job for an overdue payout, and changes nothing about money or the transaction", async () => {
    const id = randomUUID();
    sql(`insert into transactions(id, transaction_type, total_amount, status, reference, created_at, updated_at) values ('${id}', 'payout', 4321, 'pending', 'ESC-${id.slice(0, 8)}', now() - interval '3 hours', now() - interval '3 hours')`);
    const snap = () => sql("select (select count(*) from transactions) || '|' || (select count(*) from ledger_entries) || '|' || (select coalesce(sum(balance),0) from accounts)");
    const before = snap(); const ev0 = Number(sql("select count(*) from system_events_aggregated where event_type='pending_transaction_overdue'"));
    const r = await runPendingTransactionEscalation({ thresholds: { payout: { alertMinutes: 30, escalateMinutes: 120 } } });
    expect(r.success).toBe(false); expect(r.byType.find(t => t.transactionType === "payout")!.overdue).toBeGreaterThanOrEqual(1);
    expect(r.errors.join(" ")).toMatch(/pending payout transaction\(s\) past 30 min/);
    expect(Number(sql("select count(*) from system_events_aggregated where event_type='pending_transaction_overdue'")) - ev0).toBe(1);
    expect(sql(`select metadata->>'note' from system_events_aggregated where event_type='pending_transaction_overdue' order by created_at desc limit 1`)).toMatch(/monitoring only/);
    expect(snap()).toBe(before);                                                  // no transaction, ledger entry or balance changed
    expect(sql(`select status from transactions where id='${id}'`)).toBe("pending"); expect(sql(`select count(*) from ledger_entries where transaction_id='${id}'`)).toBe("0");
    await runPendingTransactionEscalation({ thresholds: { payout: { alertMinutes: 30, escalateMinutes: 120 } } });   // repeats alert again, still changes nothing
    expect(snap()).toBe(before); expect(sql(`select status from transactions where id='${id}'`)).toBe("pending");
  });
});
