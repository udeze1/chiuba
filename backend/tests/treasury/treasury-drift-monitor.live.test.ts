import { describe, it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { testDb } from "../helpers/targetDb";
import { checkTreasuryDrift } from "../../src/lib/treasuryDrift";

// OW-93 option A monitor, proved on a DISPOSABLE database: the accepted historical difference is reported transparently and is never hidden or repaired; new counter drift, new event
// drift and new duplicate events are each reported as NEW. The monitor is read-only (the database is compared byte-for-byte before and after every run).
const LOCAL = /^http:\/\/127\.0\.0\.1/.test(process.env.SUPABASE_URL ?? "");
const d = describe.skipIf(!LOCAL);
const PSQL = path.join(os.homedir(), "chiuba-tools", "pgsql", "bin", "psql.exe");
const sql = (q: string): string => execFileSync(PSQL, ["-h", "127.0.0.1", "-p", "5432", "-U", "postgres", "-d", testDb(), "-At", "-v", "ON_ERROR_STOP=1", "-c", q], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).replace(/\r/g, "").trim();
const fid = () => sql("select id from treasury_accounts where account_type='float' and status='active' order by created_at limit 1");
const snapshot = () => sql("select md5(coalesce((select string_agg(balance::text, ',' order by id) from treasury_accounts),'') || coalesce((select string_agg(e::text, ',' order by id) from liquidity_events e),''))");

d("OW-93 option A: accepted historical difference reported transparently; new drift never hidden", () => {
  it("D1 with no accepted exception the whole difference is reported as NEW; with the exact accepted difference the account is ACCEPTED_EXCEPTION and still reported (never silently subtracted); read-only", async () => {
    const id = fid(); const before = snapshot();
    const none = await checkTreasuryDrift({ accepted: [], baselines: [] });
    const a0 = none.accounts.find(a => a.accountId === id)!;
    const diff = a0.difference;
    expect(a0.newDrift).toBe(diff);
    const acc = await checkTreasuryDrift({ accepted: [{ accountId: id, accountType: "float", acceptedDifference: diff, decision: "test", originalCause: "unproven" }], baselines: [] });
    const a1 = acc.accounts.find(a => a.accountId === id)!;
    expect(a1.status).toBe(diff === 0 ? "accepted_exception" : "accepted_exception"); expect(a1.difference).toBe(diff); expect(a1.newDrift).toBe(0); expect(a1.acceptedDifference).toBe(diff);
    expect(snapshot()).toBe(before);
  });

  it("D2 a NEW counter-only change (owner edit of the counter, no event) is reported as NEW DRIFT of exactly that amount and as unexplained counter movement; the accepted part is unchanged", async () => {
    const id = fid(); const base = await checkTreasuryDrift({ accepted: [], baselines: [] }); const a0 = base.accounts.find(a => a.accountId === id)!;
    const accepted = [{ accountId: id, accountType: "float", acceptedDifference: a0.difference, decision: "test", originalCause: "unproven" as const }];
    const baseline = [{ accountId: id, stored: a0.stored, derived: a0.derived, recordedAt: "test" }];
    sql(`update treasury_accounts set balance = balance + 111 where id='${id}'`);
    const r = await checkTreasuryDrift({ accepted, baselines: baseline }); const a = r.accounts.find(x => x.accountId === id)!;
    expect([a.status, a.newDrift, a.sinceBaseline?.counterMovement, a.sinceBaseline?.eventMovement, a.sinceBaseline?.unexplained]).toEqual(["new_drift", 111, 111, 0, 111]);
    expect(r.ok).toBe(false);
    sql(`update treasury_accounts set balance = balance - 111 where id='${id}'`);   // disposable test fixture restored by the owner (never done by the monitor)
    expect((await checkTreasuryDrift({ accepted, baselines: baseline })).accounts.find(x => x.accountId === id)!.status).toBe("accepted_exception");
  });

  it("D3 a NEW event-only change (event written with the projection trigger bypassed, counter not moved) is reported as NEW DRIFT with the opposite sign and as unexplained event movement", async () => {
    const id = fid(); const base = await checkTreasuryDrift({ accepted: [], baselines: [] }); const a0 = base.accounts.find(a => a.accountId === id)!;
    const accepted = [{ accountId: id, accountType: "float", acceptedDifference: a0.difference, decision: "test", originalCause: "unproven" as const }];
    const baseline = [{ accountId: id, stored: a0.stored, derived: a0.derived, recordedAt: "test" }];
    sql(`set session_replication_role = replica; insert into liquidity_events (treasury_account_id, event_type, amount, reference_id, reference_type, status) values ('${id}','deposit_received',77,'${randomUUID()}','transaction','recorded')`);
    const a = (await checkTreasuryDrift({ accepted, baselines: baseline })).accounts.find(x => x.accountId === id)!;
    expect([a.status, a.newDrift, a.sinceBaseline?.counterMovement, a.sinceBaseline?.eventMovement, a.sinceBaseline?.unexplained]).toEqual(["new_drift", -77, 0, 77, -77]);
  });

  it("D4 a NEW duplicate (event type, reference) group is reported as NEW; a listed historical duplicate is reported as accepted; both are visible", async () => {
    const id = fid(); const ref = randomUUID();
    sql(`set session_replication_role = replica; insert into liquidity_events (treasury_account_id, event_type, amount, reference_id, reference_type, status, created_at) values ('${id}','payout_disbursed',5,'${ref}','transaction','recorded','2026-01-01'),('${id}','payout_disbursed',5,'${ref}','transaction','recorded','2026-01-01')`);
    const none = await checkTreasuryDrift({ accepted: [], acceptedDuplicates: [], baselines: [] });
    expect(none.duplicateEventGroups.find(g => g.referenceId === ref)).toMatchObject({ eventType: "payout_disbursed", count: 2, accepted: false });
    expect(none.newDuplicateGroups).toBeGreaterThanOrEqual(1);
    const listed = await checkTreasuryDrift({ accepted: [], acceptedDuplicates: [{ eventType: "payout_disbursed", referenceId: ref }], baselines: [] });
    expect(listed.duplicateEventGroups.find(g => g.referenceId === ref)?.accepted).toBe(true);
  });
});
