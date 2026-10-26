import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import fs from "node:fs";
import path from "node:path";

// ── Funds segregation ───────────────────────────────────────────────────────────
// Runs the REAL money-movement functions (tests/fixtures/ledger/live_rpcs.sql) in an in-process Postgres (PGlite), no
// network, no live project. A realistic mix of money movements goes through, then the segregation rules are checked
// from the ledger alone, the way an auditor would:
//   * customer money (wallets, group pools, Emergency Funds) and Suspense are separate from the company's own money
//     (chiuba_operating), and every naira that crossed between them did so through a typed transaction;
//   * cash at the bank (mfb_mirror) always equals customer money + Suspense + company money;
//   * no customer-class account is ever negative;
//   * each class's balance can be explained by its own inflows and outflows.
// Tests named "KNOWN GAP" use it.fails: they assert the behaviour we WANT and currently fail.

const FIX = path.join(__dirname, "..", "fixtures", "ledger");
const PROPOSED = path.join(__dirname, "..", "..", "..", "supabase", "proposed", "20261026000000_ledger_integrity_guards.sql");
// LEDGER_GUARDS=1 re-runs everything with the PROPOSED ledger-guards migration applied (still no real database): the
// lifecycle must be unchanged and the three KNOWN GAP tests below must then pass.
const GUARDED = process.env.LEDGER_GUARDS === "1";
const gap = GUARDED ? it : it.fails;
let db: PGlite;
beforeAll(async () => {
  db = new PGlite({ extensions: { pgcrypto } });
  await db.exec(fs.readFileSync(path.join(FIX, "schema.sql"), "utf8"));
  await db.exec(fs.readFileSync(path.join(FIX, "live_rpcs.sql"), "utf8"));
  await db.exec(`CREATE TRIGGER trg_prevent_ledger_mutation BEFORE DELETE OR UPDATE ON ledger_entries
                 FOR EACH ROW EXECUTE FUNCTION prevent_ledger_mutation();`);
  if (GUARDED) {
    await db.exec(fs.readFileSync(path.join(FIX, "schema_extra.sql"), "utf8"));
    await db.exec(fs.readFileSync(PROPOSED, "utf8"));
  }
}, 60_000);
afterAll(async () => { await db?.close(); });

type AcctType = "user_main" | "group_pool" | "group_emergency_fund" | "chiuba_operating" | "mfb_mirror" | "suspense";
let seq = 0;
async function account(type: AcctType): Promise<string> {
  seq += 1;
  return (await db.query<{ id: string }>(`INSERT INTO accounts (account_number, owner_type, account_type) VALUES ($1, 'user', $2::account_type) RETURNING id`, [`S${seq}-${Math.random().toString(36).slice(2, 8)}`, type])).rows[0].id;
}
async function tx(type: string, amount: number): Promise<string> {
  return (await db.query<{ id: string }>(`INSERT INTO transactions (transaction_type, total_amount) VALUES ($1, $2) RETURNING id`, [type, amount])).rows[0].id;
}
const bal = async (id: string) => Number((await db.query<{ balance: number }>(`SELECT balance FROM accounts WHERE id = $1`, [id])).rows[0].balance);
const sql = (q: string, p: unknown[] = []) => db.query(q, p);

/** Money entering from the bank: a one-sided credit to the account AND the matching credit to the bank mirror. */
async function bankIn(mirror: string, acct: string, amount: number, type = "deposit") {
  const t = await tx(type, amount);
  await sql(`SELECT * FROM process_ledger_credit($1, $2, $3, 'bank in')`, [acct, t, amount]);
  await sql(`SELECT * FROM process_ledger_credit($1, $2, $3, 'MFB mirror')`, [mirror, t, amount]);
  return t;
}
/** Money leaving to the bank: a one-sided debit from the account AND the matching debit from the bank mirror. */
async function bankOut(mirror: string, acct: string, amount: number, type = "withdrawal") {
  const t = await tx(type, amount);
  await sql(`SELECT * FROM process_ledger_debit($1, $2, $3, 'bank out')`, [acct, t, amount]);
  await sql(`SELECT * FROM process_ledger_debit($1, $2, $3, 'MFB mirror')`, [mirror, t, amount]);
  return t;
}
const fee = async (payer: string, op: string, amt: number, type = "fee") => sql(`SELECT * FROM process_platform_fee_charge($1, $2, $3, $4, 'fee')`, [payer, op, await tx(type, amt), amt]);

/** Net of the ledger per account class, optionally limited to transactions of the given types. */
async function classNet(accountType: AcctType, types?: string[]): Promise<number> {
  const r = await sql(
    `SELECT COALESCE(SUM(CASE WHEN e.entry_type = 'credit' THEN e.amount ELSE -e.amount END), 0) AS n
       FROM ledger_entries e JOIN accounts a ON a.id = e.account_id JOIN transactions t ON t.id = e.transaction_id
      WHERE a.account_type = $1::account_type AND ($2::text[] IS NULL OR t.transaction_type::text = ANY($2::text[]))`, [accountType, types ?? null]);
  return Number((r.rows[0] as { n: number }).n);
}
const classBalance = async (accountType: AcctType) => Number(((await sql(`SELECT COALESCE(SUM(balance), 0) AS b FROM accounts WHERE account_type = $1::account_type`, [accountType])).rows[0] as { b: number }).b);

describe("a realistic lifecycle keeps customer money, group money, Suspense and company money separate", () => {
  const w: Record<string, string> = {};
  let mirror: string, op: string, suspense: string, pool: string, ef: string;

  beforeAll(async () => {
    mirror = await account("mfb_mirror"); op = await account("chiuba_operating"); suspense = await account("suspense");
    pool = await account("group_pool"); ef = await account("group_emergency_fund");
    for (const u of ["A", "B", "C"]) w[u] = await account("user_main");

    for (const u of ["A", "B", "C"]) await bankIn(mirror, w[u], 10_000);                      // 30,000 comes in
    for (const u of ["A", "B", "C"]) {                                                       // each contributes 1,000 (970 pool / 30 EF) + 100 fee
      const t = await tx("contribution", 1000);
      await sql(`SELECT * FROM process_group_contribution_split($1, $2, $3, $4, 1000, 970, 30, 'contribution')`, [w[u], pool, ef, t]);
      await fee(w[u], op, 100);
    }
    await sql(`SELECT * FROM process_wallet_transfer($1, $2, $3, 30, 'Emergency Fund cover')`, [ef, pool, await tx("emergency_fund_disbursement", 30)]);
    await sql(`SELECT * FROM process_group_payout_with_debt_repayment($1, $2, $3, $4, 2940, ARRAY[]::uuid[], 'payout')`, [pool, w.A, ef, await tx("payout", 2940)]);

    await bankIn(mirror, suspense, 500);                                                      // an inbound transfer nobody claimed: staged in Suspense
    await sql(`SELECT * FROM process_wallet_transfer($1, $2, $3, 300, 'Suspense resolved')`, [suspense, w.C, await tx("transfer", 300)]);   // matched to a user
    await bankOut(mirror, suspense, 200);                                                     // the rest is refunded to the sender

    await sql(`SELECT * FROM process_platform_expense($1, $2, $3, 200, 'referral reward')`, [op, w.C, await tx("reward", 200)]);
    await bankOut(mirror, w.B, 1000);                                                         // B withdraws 1,000
    await fee(w.B, op, 10);                                                                   // and pays the withdrawal fee
    await sql(`SELECT * FROM process_platform_expense($1, $2, $3, 5000, 'refund')`, [op, w.B, await tx("refund", 5000)]);   // the company refunds more than it has earned
  });

  it("cash at the bank equals customer money + Suspense + company money, to the naira", async () => {
    const customer = (await classBalance("user_main")) + (await classBalance("group_pool")) + (await classBalance("group_emergency_fund"));
    const m = await bal(mirror);
    expect(m).toBe(30_000 + 500 - 200 - 1000);                                              // in minus out, from the bank's side
    expect(customer + (await bal(suspense)) + (await bal(op))).toBe(m);
  });

  it("every account's stored balance equals the net of its own ledger entries", async () => {
    const r = await sql(`SELECT a.id FROM accounts a LEFT JOIN (SELECT account_id, SUM(CASE WHEN entry_type = 'credit' THEN amount ELSE -amount END) s FROM ledger_entries GROUP BY 1) l ON l.account_id = a.id WHERE a.balance <> COALESCE(l.s, 0)`);
    expect(r.rows).toHaveLength(0);
  });

  it("no customer-class account is negative; only the company's own account may be (its P&L)", async () => {
    const neg = await sql(`SELECT account_type::text AS t FROM accounts WHERE balance < 0`);
    expect((neg.rows as Array<{ t: string }>).map(r => r.t)).toEqual(["chiuba_operating"]);
    expect(await bal(op)).toBe(300 + 10 - 200 - 5000);
  });

  it("the company's account is explained only by fees in and expenses out; nothing else touched it", async () => {
    expect(await classNet("chiuba_operating", ["fee"])).toBe(310);
    expect(await classNet("chiuba_operating", ["reward", "refund"])).toBe(-5200);
    expect(await classNet("chiuba_operating")).toBe(310 - 5200);
    const other = await sql(`SELECT DISTINCT t.transaction_type::text AS t FROM ledger_entries e JOIN accounts a ON a.id = e.account_id JOIN transactions t ON t.id = e.transaction_id WHERE a.account_type = 'chiuba_operating'`);
    expect((other.rows as Array<{ t: string }>).map(r => r.t).sort()).toEqual(["fee", "refund", "reward"]);
  });

  it("the group pool is explained by contributions (net) + Emergency Fund cover - payouts; the Emergency Fund by its 3% - cover", async () => {
    expect(await classNet("group_pool", ["contribution"])).toBe(2910);
    expect(await classNet("group_pool", ["emergency_fund_disbursement"])).toBe(30);
    expect(await classNet("group_pool", ["payout"])).toBe(-2940);
    expect(await bal(pool)).toBe(0);
    expect(await classNet("group_emergency_fund", ["contribution"])).toBe(90);
    expect(await classNet("group_emergency_fund", ["emergency_fund_disbursement"])).toBe(-30);
    expect(await bal(ef)).toBe(60);
  });

  it("Suspense is explained by what was staged, matched to a user, and refunded; it ends at zero", async () => {
    expect(await classNet("suspense", ["deposit"])).toBe(500);
    expect(await classNet("suspense", ["transfer"])).toBe(-300);
    expect(await classNet("suspense", ["withdrawal"])).toBe(-200);
    expect(await bal(suspense)).toBe(0);
  });

  it("customer wallets are explained by deposits, contributions, fees, payouts, rewards and withdrawals, and nothing else", async () => {
    const types = await sql(`SELECT DISTINCT t.transaction_type::text AS t FROM ledger_entries e JOIN accounts a ON a.id = e.account_id JOIN transactions t ON t.id = e.transaction_id WHERE a.account_type = 'user_main'`);
    expect((types.rows as Array<{ t: string }>).map(r => r.t).sort()).toEqual(["contribution", "deposit", "fee", "payout", "refund", "reward", "transfer", "withdrawal"]);
    expect(await classBalance("user_main")).toBe(30_000 - 3000 - 300 + 2940 + 300 + 200 - 1000 - 10 + 5000);
  });

  it("an overdraft is refused: a payment larger than a wallet writes nothing", async () => {
    const before = await bal(w.A);
    const t = await tx("withdrawal", 10_000_000);
    await expect(sql(`SELECT * FROM process_ledger_debit($1, $2, 10000000, 'too much')`, [w.A, t])).rejects.toThrow(/Insufficient funds/);
    expect(await bal(w.A)).toBe(before);
    expect((await sql(`SELECT 1 FROM ledger_entries WHERE transaction_id = $1`, [t])).rows).toHaveLength(0);
  });
});

// The database functions never look at WHICH KIND of account they are given. Segregation therefore rests on the
// application always passing the right accounts (it does today: each route looks the accounts up by type). These tests
// pin the defence-in-depth the database does NOT yet provide.
describe("KNOWN GAP (database layer, defence in depth; the application routes currently pass the right accounts)", () => {
  async function fundedWallet(amount = 1000) { const a = await account("user_main"); await sql(`SELECT * FROM process_ledger_credit($1, $2, $3, 'seed')`, [a, await tx("deposit", amount), amount]); return a; }

  gap("a platform fee cannot be credited to anything but the company's operating account", async () => {
    const payer = await fundedWallet(); const someoneElsesWallet = await fundedWallet(0 + 1);
    await expect(sql(`SELECT * FROM process_platform_fee_charge($1, $2, $3, 100, 'fee')`, [payer, someoneElsesWallet, await tx("fee", 100)])).rejects.toThrow();
  });

  gap("a platform expense cannot be paid out of a group's pool: only the company's operating account may fund one", async () => {
    const pool = await account("group_pool"); const user = await fundedWallet(1);
    await sql(`SELECT * FROM process_ledger_credit($1, $2, 1000, 'pool money')`, [pool, await tx("contribution", 1000)]);
    await expect(sql(`SELECT * FROM process_platform_expense($1, $2, $3, 400, 'reward')`, [pool, user, await tx("reward", 400)])).rejects.toThrow();
  });

  gap("a group payout cannot draw from an ordinary customer wallet standing in for the pool", async () => {
    const notAPool = await fundedWallet(1000); const rec = await fundedWallet(1); const ef = await account("group_emergency_fund");
    await expect(sql(`SELECT * FROM process_group_payout_with_debt_repayment($1, $2, $3, $4, 500, ARRAY[]::uuid[], 'payout')`, [notAPool, rec, ef, await tx("payout", 500)])).rejects.toThrow();
  });
});
