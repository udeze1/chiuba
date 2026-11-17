import { describe, it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import os from "node:os";
import path from "node:path";

// D-MF-04 against the REAL ledger on disposable PostgreSQL: a missing mirror posting is found and posted exactly once (the ledger's movement-key index refuses a second), concurrent retries
// post once, and a debit the mirror cannot cover is never forced through. Run with ~/chiuba-tools/s1live/run_live_twopin.sh. Refused anywhere else.
const LOCAL = /^http:\/\/127\.0\.0\.1/.test(process.env.SUPABASE_URL ?? "") && process.env.TWOPIN_LIVE === "1";
const d = describe.skipIf(!LOCAL);
process.env.VFD_MOCK_MODE = "true"; process.env.OTP_MOCK_MODE = "true"; process.env.NODE_ENV = "test";

import { findMirrorGaps, retryMirrorGaps, getMirrorReport, movementKeyOf } from "../../src/lib/mirrorControls";
import { testDb } from "../helpers/targetDb";

const PSQL = path.join(os.homedir(), "chiuba-tools", "pgsql", "bin", "psql.exe");
const sql = (q: string): string => execFileSync(PSQL, ["-h", "127.0.0.1", "-p", "5432", "-U", "postgres", "-d", testDb("twopin_rehearsal"), "-v", "ON_ERROR_STOP=1", "-At", "-c", q], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const mirrorBalance = () => Number(sql("select balance from accounts where account_type='mfb_mirror'"));
const postedFor = (tx: string) => Number(sql(`select coalesce(sum(e.amount),0) from ledger_entries e join accounts a on a.id=e.account_id where a.account_type='mfb_mirror' and e.transaction_id='${tx}'`));
const entriesFor = (tx: string) => Number(sql(`select count(*) from ledger_entries e join accounts a on a.id=e.account_id where a.account_type='mfb_mirror' and e.transaction_id='${tx}'`));

function gapEvent(type: "deposit_received" | "withdrawal_processed", amount: number) {
  const tx = randomUUID();
  sql(`insert into transactions(id, transaction_type, total_amount, status, reference) values ('${tx}', '${type === "deposit_received" ? "deposit" : "withdrawal"}', ${amount}, 'success', 'MIRR-${tx.slice(0, 8)}')`);
  sql(`insert into liquidity_events(treasury_account_id, event_type, amount, reference_id, reference_type, status) values ((select id from treasury_accounts where account_type='float' and status='active' limit 1), '${type}', ${amount}, '${tx}', 'transaction', 'recorded')`);
  return tx;
}

d("bank mirror controls (real ledger)", () => {
  it("a credit whose mirror posting is missing is found, posted exactly once, and a repeat or a concurrent run changes nothing", async () => {
    const tx = gapEvent("deposit_received", 1234);   // other gaps left by earlier runs on this shared test database are also posted by a retry, so this test measures ITS OWN transaction
    expect((await findMirrorGaps()).some(g => g.transactionId === tx)).toBe(true);
    await Promise.all([retryMirrorGaps(), retryMirrorGaps()]);
    expect(postedFor(tx)).toBe(1234); expect(entriesFor(tx)).toBe(1);
    expect(sql(`select e.metadata->>'movement_key' from ledger_entries e join accounts a on a.id=e.account_id where a.account_type='mfb_mirror' and e.transaction_id='${tx}'`)).toBe(movementKeyOf("deposit_received", tx));
    await retryMirrorGaps(); expect(postedFor(tx)).toBe(1234); expect(entriesFor(tx)).toBe(1);
    expect((await findMirrorGaps()).some(g => g.transactionId === tx)).toBe(false);
  });

  it("a debit the mirror cannot cover is NOT forced: no entry, no negative balance, it stays a visible gap, and the report says so in plain words", async () => {
    const tx = gapEvent("withdrawal_processed", mirrorBalance() + 1_000_000); const b0 = mirrorBalance();
    const r = await retryMirrorGaps(); expect(r.blockedInsufficient).toBeGreaterThanOrEqual(1);
    expect(mirrorBalance()).toBe(b0); expect(entriesFor(tx)).toBe(0); expect(mirrorBalance()).toBeGreaterThanOrEqual(0);
    expect((await findMirrorGaps()).some(g => g.transactionId === tx)).toBe(true);
    const rep = await getMirrorReport(); expect(rep.unposted.count).toBeGreaterThanOrEqual(1); expect(rep.openingBalance.established).toBe(false);
    expect(rep.plain.join(" ")).toMatch(/No verified opening balance/);
  });
});
