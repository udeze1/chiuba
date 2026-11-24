import { describe, it, expect } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { sql, sqlAsync, codeOf, mkUser, mkTx, fund, OP, rand } from "../helpers/w0Sql";

// OW-92 STAGE 4 (Day 106): REPRODUCTION PROBE for the single "deadlock detected" seen on an admin reversal (Day 104). DISPOSABLE database only (the w0Sql helpers refuse anything else). It races the REAL admin reversal function
// (post_operating_credit, type reversal) against each candidate concurrent writer on the SAME original transaction, many rounds each with a random start offset, and records for every round the SQLSTATEs, then checks the money
// post-conditions (at most one reversal credit, balances derivable from the ledger, no orphan rows). It asserts SAFETY (no duplicate or partial effect); it does NOT assert that a deadlock can or cannot occur, it reports the count.
// Results are written to the evidence folder as JSON. NOT covered: the application (HTTP/Node) layer's separate statements, real provider calls, Chiuba-dev (never touched).
const LOCAL = /^http:\/\/127\.0\.0\.1/.test(process.env.SUPABASE_URL ?? "") && process.env.TWOPIN_LIVE === "1";
const d = describe.skipIf(!LOCAL);
const ROUNDS = Number(process.env.DEADLOCK_ROUNDS ?? 60);
const OUT = path.resolve(__dirname, "../../../docs/evidence/money_movement_closure/ow60_followup_2026-11-17/ow92_execution/stage4_deadlock_probe_RESULT.json");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Fx = { user: string; acct: string; orig: string; op: string; mirror: string };
function fixture(mirror: string): Fx {
  const u = mkUser("dl"); fund(u.acct, 2000);
  const orig = mkTx(u.user, "withdrawal", "pending", 1000);
  sql(`select process_ledger_debit('${u.acct}','${orig}',1000,'withdrawal debit')`); sql(`update transactions set status='success' where id='${orig}'`);
  return { user: u.user, acct: u.acct, orig, op: OP(), mirror };
}
const reversal = (f: Fx) => `select outcome from post_operating_credit('reversal','${f.op}','${f.acct}','${f.user}',1000,'outward-reversal-${f.orig}','admin reversal','{"originalTransactionId":"${f.orig}","_origin":"admin","_actorId":"${randomUUID()}"}'::jsonb)`;
const CANDIDATES: Record<string, (f: Fx) => string> = {
  // the withdrawal's treasury mirror write: a ledger entry on the mirror account that REUSES the original transaction id (FK to the transactions row)
  treasury_mirror_credit: (f) => `select process_ledger_credit('${f.mirror}','${f.orig}',1000,'MFB balance mirror: probe')`,
  // the withdrawal's fee charge, keyed to the same original
  fee_charge: (f) => `select * from post_fee_charge('${f.acct}','${f.op}','${f.user}',10,'outward-fee-${f.orig}','fee probe','{"originalTransactionId":"${f.orig}"}'::jsonb)`,
  // the automatic (customer-path) reversal with the SAME key family: exactly one of the two may post
  automatic_reversal_same_key: (f) => `select outcome from post_reversal_credit('${f.acct}','${f.user}',1000,'outward-reversal-${f.orig}','${f.orig}','auto reversal','{"originalTransactionId":"${f.orig}"}'::jsonb)`,
  // the application's compare-and-set metadata write on the original row
  metadata_write_on_original: (f) => `update transactions set metadata = metadata || '{"probe":1}'::jsonb, updated_at = now() where id='${f.orig}'`,
};

const num = (q: string) => Number(sql(q));
d("treasury mirror / reversal deadlock probe (disposable database)", () => {
  const summary: Record<string, unknown> = { database: process.env.TEST_DB_NAME, rounds: ROUNDS, startedAt: new Date().toISOString(), scenarios: {} };
  const mirrorAcct = () => sql("select id from accounts where account_type='mfb_mirror' limit 1");

  for (const [name, racer] of Object.entries(CANDIDATES)) {
    it(`${name}: ${ROUNDS} rounds racing the admin reversal; record SQLSTATEs; no duplicate or partial financial effect`, async () => {
      const mirror = mirrorAcct();
      const tally: Record<string, number> = {}; let deadlocks = 0; const violations: string[] = []; const samples: string[] = [];
      for (let i = 0; i < ROUNDS; i++) {
        const f = fixture(mirror); const balBefore = num(`select balance from accounts where id='${f.acct}'`);
        const bFirst = i % 2 === 0; const jitter = Math.floor(Math.random() * 25);
        const [rb, ra] = await Promise.all([
          (async () => { if (!bFirst) await sleep(jitter); return sqlAsync(reversal(f)); })(),
          (async () => { if (bFirst) await sleep(jitter); return sqlAsync(CANDIDATES[name](f)); })(),
        ]);
        const cb = codeOf(rb.err), ca = codeOf(ra.err);
        tally[`B:${cb}`] = (tally[`B:${cb}`] ?? 0) + 1; tally[`A:${ca}`] = (tally[`A:${ca}`] ?? 0) + 1;
        for (const e of [rb.err, ra.err]) if (/deadlock detected/i.test(e)) { deadlocks++; if (samples.length < 2) samples.push(e.replace(/\s+/g, " ").slice(0, 600)); }
        // post-conditions
        const credits = num(`select count(*) from ledger_entries l join transactions t on t.id = l.transaction_id where t.idempotency_key = 'outward-reversal-${f.orig}' and l.account_id='${f.acct}' and l.entry_type='credit'`);   // the credit belongs to the reversal's own transaction row
        if (credits > 1) violations.push(`round ${i}: ${credits} reversal credits`);
        const reversedRows = num(`select count(*) from transactions where idempotency_key='outward-reversal-${f.orig}'`);
        if (reversedRows > 1) violations.push(`round ${i}: ${reversedRows} reversal rows`);
        if (cb === "OK" && credits !== 1) violations.push(`round ${i}: reversal reported OK but ${credits} credits`);
        if (cb !== "OK" && cb !== "CG043" && cb !== "CG042" && credits !== 0) violations.push(`round ${i}: reversal failed (${cb}) but ${credits} credit(s) exist`);
        if (cb !== "OK" && reversedRows !== 0 && credits === 0 && rb.err.indexOf("deadlock") >= 0) violations.push(`round ${i}: deadlock left a reversal row without credit`);
        const derivable = sql(`select (a.balance = coalesce((select sum(case when entry_type='credit' then amount else -amount end) from ledger_entries where account_id=a.id),0))::text from accounts a where a.id='${f.acct}'`);
        const expected = balBefore + (credits >= 1 ? 1000 : 0) - (name === "fee_charge" && ca === "OK" ? 10 : 0);
        if (num(`select balance from accounts where id='${f.acct}'`) !== expected) violations.push(`round ${i}: wallet balance ${num(`select balance from accounts where id='${f.acct}'`)} != expected ${expected}`);
        if (derivable !== "true" && !name.startsWith("treasury")) violations.push(`round ${i}: wallet balance not derivable from ledger`);
      }
      (summary.scenarios as Record<string, unknown>)[name] = { tally, deadlocks, deadlockSamples: samples, violations: violations.slice(0, 5), violationCount: violations.length };
      expect(violations, JSON.stringify(violations.slice(0, 3))).toHaveLength(0);
    }, 600_000);
  }

  it("write the evidence file and report whether any deadlock was reproduced", () => {
    summary.finishedAt = new Date().toISOString();
    summary.postgresLogDeadlockLines = "see stage4_postgres_log_deadlocks.txt";
    fs.writeFileSync(OUT, JSON.stringify(summary, null, 2));
    expect(fs.existsSync(OUT)).toBe(true);
  });
});
