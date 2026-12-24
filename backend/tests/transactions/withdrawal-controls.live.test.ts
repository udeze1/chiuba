import { describe, it, expect, beforeAll } from "vitest";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import os from "node:os";
import path from "node:path";

// D-MF-16 stage 4: the two detection gaps. A successful withdrawal whose fee was never charged (or charged twice, or recorded with no ledger entry), and a successful outward payment with no
// liquidity event (or two). Real PostgreSQL, the real ledger functions for the "correct" case. The controls are READ-ONLY: nothing is charged, posted or corrected by detecting a problem.
// Run with ~/chiuba-tools/s1live/run_live_twopin.sh. Refused anywhere else.
const LOCAL = /^http:\/\/127\.0\.0\.1/.test(process.env.SUPABASE_URL ?? "") && process.env.TWOPIN_LIVE === "1";
const d = describe.skipIf(!LOCAL);
process.env.VFD_MOCK_MODE = "true"; process.env.OTP_MOCK_MODE = "true"; process.env.NODE_ENV = "test";

import { findWithdrawalFeeExceptions, findMissingLiquidityEvents } from "../../src/lib/withdrawalControls";
import { buildMoneyControlCheck } from "../../src/lib/opsMoneyChecks";
import { createTestUser } from "../helpers/testUser";
import { getUserAccount } from "../../src/lib/groupAccounts";
import { creditAccount, chargePlatformFee } from "../../src/lib/ledger";
import { getChiubaOperatingAccount } from "../../src/lib/platformAccounts";
import { insertIdempotentTransaction } from "../../src/lib/idempotency";
import { testDb } from "../helpers/targetDb";

const PSQL = path.join(os.homedir(), "chiuba-tools", "pgsql", "bin", "psql.exe");
const sql = (q: string): string => execFileSync(PSQL, ["-h", "127.0.0.1", "-p", "5432", "-U", "postgres", "-d", testDb("twopin_rehearsal"), "-v", "ON_ERROR_STOP=1", "-At", "-c", q], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).replace(/\r/g, "").trim();
const snap = () => sql("select (select count(*) from transactions) || '|' || (select count(*) from ledger_entries) || '|' || (select coalesce(sum(balance),0) from accounts) || '|' || (select count(*) from liquidity_events)");

let userId = "", accountId = "", operatingId = "";
const withdrawal = (meta: Record<string, unknown>, type = "withdrawal"): string => {
  const id = randomUUID();
  sql(`insert into transactions(id, transaction_type, total_amount, status, reference, initiated_by, created_at, metadata) values ('${id}', '${type}', 1000, 'success', 'WC-${id.slice(0, 8)}', '${userId}', now(), '${JSON.stringify(meta)}')`);
  return id;
};
const feeTx = async (original: string, post: boolean, status = "success"): Promise<string> => {
  const id = randomUUID();
  sql(`insert into transactions(id, transaction_type, total_amount, status, reference, initiated_by, metadata) values ('${id}', 'fee', 25, '${status}', 'WCF-${id.slice(0, 8)}', '${userId}', '{"originalTransactionId": "${original}", "reason": "withdrawal_fee"}')`);
  if (post) await chargePlatformFee({ payerAccountId: accountId, operatingAccountId: operatingId, transactionId: id, amount: 25, description: "test fee" });
  return id;
};
const event = (txId: string, type: string) => sql(`insert into liquidity_events(treasury_account_id, event_type, amount, reference_id, reference_type, status) values ((select id from treasury_accounts where account_type='float' limit 1), '${type}', 1000, '${txId}', 'transaction', 'recorded')`);

beforeAll(async () => {
  if (!LOCAL) return;
  const t = await createTestUser("wc"); userId = t.userId; const acct = (await getUserAccount(userId))!; accountId = acct.id;
  operatingId = (await getChiubaOperatingAccount())!.id;
  const tx = (await insertIdempotentTransaction({ transaction_type: "deposit", total_amount: 50_000, status: "success", metadata: {} })).transaction.transactionId;
  await creditAccount({ accountId, transactionId: tx, amount: 50_000, referenceType: "deposit" });
}, 120_000);

d("withdrawal fee control", () => {
  it("detects a fee that was never charged, a fee charged twice and a fee never posted to the ledger; a correct fee and an older withdrawal without fee facts are NOT exceptions; nothing is changed", async () => {
    const missing = withdrawal({ feeAmount: 25 });
    const twice = withdrawal({ feeAmount: 25 }); await feeTx(twice, true); await feeTx(twice, false);
    const unposted = withdrawal({ feeAmount: 25 }); await feeTx(unposted, false);
    const correct = withdrawal({ feeAmount: 25 }); await feeTx(correct, true);
    const noFee = withdrawal({ feeAmount: 0 });
    const old = withdrawal({});                                                       // never recorded its fee facts
    const before = snap();
    const r = await findWithdrawalFeeExceptions({ windowDays: 1 }); expect(r.measured).toBe(true); if (!r.measured) return;
    const mine = new Map(r.exceptions.filter(e => [missing, twice, unposted, correct, noFee, old].includes(e.transactionId)).map(e => [e.transactionId, e.problem]));
    expect(mine.get(missing)).toBe("fee_missing"); expect(mine.get(twice)).toBe("fee_charged_twice"); expect(mine.get(unposted)).toBe("fee_not_posted");
    expect(mine.has(correct)).toBe(false); expect(mine.has(noFee)).toBe(false); expect(mine.has(old)).toBe(false);
    expect(r.withoutFeeFacts).toBeGreaterThanOrEqual(1);                              // the older withdrawal is counted as "cannot be judged", not assumed fine
    expect(snap()).toBe(before);                                                      // read-only: nothing charged, nothing created
  });

  it("the Command Center control is never OK while an exception exists, is critical for a double charge, and says so in plain words", async () => {
    const c = (await buildMoneyControlCheck("withdrawal_fees"))!;
    expect(c.status).toBe("critical");                                                // the previous test left a double-charged fee in the window
    expect(c.summary).toMatch(/charged twice/); expect(c.summary).toMatch(/Nothing was charged or corrected automatically/);
    expect((c.details as Record<string, string>).customerMoney).toMatch(/twice/);
  });
});

d("liquidity event control", () => {
  it("detects a missing and a duplicated liquidity event; a correct one is not an exception; a read-only run changes nothing", async () => {
    const missing = withdrawal({ feeAmount: 0 }), ok = withdrawal({ feeAmount: 0 }), dup = withdrawal({ feeAmount: 0 }), airMissing = withdrawal({}, "airtime"), airOk = withdrawal({}, "airtime");
    event(ok, "withdrawal_processed"); event(dup, "withdrawal_processed"); event(dup, "withdrawal_processed"); event(airOk, "utility_payment_processed");
    event(missing, "deposit_received");                                               // an event of the WRONG kind does not count
    const before = snap();
    const r = await findMissingLiquidityEvents({ windowDays: 1 }); expect(r.measured).toBe(true); if (!r.measured) return;
    const mine = new Map(r.exceptions.map(e => [e.transactionId, e.problem]));
    expect(mine.get(missing)).toBe("liquidity_event_missing"); expect(mine.get(dup)).toBe("liquidity_event_duplicated"); expect(mine.get(airMissing)).toBe("liquidity_event_missing");
    expect(mine.has(ok)).toBe(false); expect(mine.has(airOk)).toBe(false);
    expect(snap()).toBe(before);
    const c = (await buildMoneyControlCheck("liquidity_events"))!; expect(c.status).toBe("warn"); expect(c.summary).toMatch(/Nothing was posted or corrected automatically/);
  });
});
