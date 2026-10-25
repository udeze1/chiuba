import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import fs from "node:fs";
import path from "node:path";

// ── Isolated ledger tests ───────────────────────────────────────────────────────
// Runs the REAL money-movement functions (a read-only snapshot of the live definitions,
// tests/fixtures/ledger/live_rpcs.sql) against an in-process Postgres (PGlite) whose tables mirror the
// live constraints (tests/fixtures/ledger/schema.sql). It never touches the network or the live project,
// so it is safe to run anywhere, as often as needed.
//
// What this proves: the arithmetic, atomicity (all-or-nothing), hash chain, immutability and constraint
// behaviour of the database functions every balance movement goes through.
// What it cannot prove: row-lock behaviour under concurrent connections (PGlite is single-connection),
// and anything that depends on Supabase/PostgREST or a payment provider.
//
// Tests named "KNOWN GAP" use it.fails: they assert the behaviour we WANT and currently fail, which keeps the
// suite green while documenting the gap. When the gap is closed they start passing and vitest reports them,
// at which point switch them to plain `it`.

const FIX = path.join(__dirname, "..", "fixtures", "ledger");
const PROPOSED = path.join(__dirname, "..", "..", "..", "supabase", "proposed", "20261026000000_ledger_integrity_guards.sql");
// LEDGER_GUARDS=1 re-runs this whole suite with the PROPOSED ledger-integrity migration applied, to prove it
// breaks none of the existing money movements and closes the KNOWN GAP tests below.
const GUARDED = process.env.LEDGER_GUARDS === "1";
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

let seq = 0;
type AcctType = "user_main" | "group_pool" | "group_emergency_fund" | "chiuba_operating" | "mfb_mirror" | "suspense";

async function account(type: AcctType = "user_main"): Promise<string> {
  seq += 1;
  const r = await db.query<{ id: string }>(
    `INSERT INTO accounts (account_number, owner_type, account_type) VALUES ($1, 'user', $2::account_type) RETURNING id`,
    [`T${seq}-${Math.random().toString(36).slice(2, 8)}`, type],
  );
  return r.rows[0].id;
}
async function tx(type = "transfer", amount = 1): Promise<string> {
  const r = await db.query<{ id: string }>(`INSERT INTO transactions (transaction_type, total_amount) VALUES ($1, $2) RETURNING id`, [type, amount]);
  return r.rows[0].id;
}
const balance = async (id: string) => Number((await db.query<{ balance: number }>(`SELECT balance FROM accounts WHERE id = $1`, [id])).rows[0].balance);
const entries = async (txId: string) => (await db.query<{ account_id: string; entry_type: string; amount: number }>(
  `SELECT account_id, entry_type::text AS entry_type, amount FROM ledger_entries WHERE transaction_id = $1 ORDER BY created_at, entry_type`, [txId])).rows
  .map(r => ({ ...r, amount: Number(r.amount) }));
const countEntries = async (txId: string) => (await entries(txId)).length;

/** Fund an account the way a real deposit does: a one-sided credit through the credit function. */
async function fund(acct: string, amount: number): Promise<void> {
  await db.query(`SELECT * FROM process_ledger_credit($1, $2, $3, 'test funding')`, [acct, await tx("deposit", amount), amount]);
}

/** Every account's stored balance must equal the net of its ledger entries, and its chain must be unbroken. */
async function expectLedgerConsistent(accountIds: string[]): Promise<void> {
  for (const id of accountIds) {
    const net = Number((await db.query<{ n: number }>(
      `SELECT COALESCE(SUM(CASE WHEN entry_type = 'credit' THEN amount ELSE -amount END), 0) AS n FROM ledger_entries WHERE account_id = $1`, [id])).rows[0].n);
    expect(await balance(id), `balance == ledger net for ${id}`).toBe(net);
    const rows = (await db.query<{ previous_hash: string; entry_hash: string; balance_before: number; balance_after: number; entry_type: string; amount: number }>(
      `SELECT previous_hash, entry_hash, balance_before, balance_after, entry_type::text AS entry_type, amount
         FROM ledger_entries WHERE account_id = $1 ORDER BY created_at, id`, [id])).rows;
    rows.forEach((r, i) => {
      expect(r.previous_hash, `chain link ${i} of ${id}`).toBe(i === 0 ? "GENESIS" : rows[i - 1].entry_hash);
      if (i > 0) expect(Number(r.balance_before), `continuity ${i} of ${id}`).toBe(Number(rows[i - 1].balance_after));
      const delta = r.entry_type === "credit" ? Number(r.amount) : -Number(r.amount);
      expect(Number(r.balance_after), `arithmetic ${i} of ${id}`).toBe(Number(r.balance_before) + delta);
    });
  }
}

/** Recompute an entry's hash from the stored row: proves the hash covers exactly what was persisted. */
async function hashReproduces(entryId: string): Promise<boolean> {
  const r = await db.query<{ ok: boolean }>(
    `SELECT entry_hash = encode(digest(account_id::text || ':' || transaction_id::text || ':' || entry_type::text || ':' || amount::text || ':' ||
            balance_before::text || ':' || balance_after::text || ':' || previous_hash || ':' || extract(epoch from created_at)::text, 'sha256'), 'hex') AS ok
       FROM ledger_entries WHERE id = $1`, [entryId]);
  return r.rows[0].ok;
}

describe("credit and debit", () => {
  it("credit increases the balance and writes one hash-chained entry that starts at GENESIS", async () => {
    const a = await account(); const t = await tx("deposit", 500);
    const r = await db.query<{ balance_before: string; balance_after: string }>(`SELECT * FROM process_ledger_credit($1, $2, 500, 'deposit')`, [a, t]);
    expect(Number(r.rows[0].balance_before)).toBe(0);
    expect(Number(r.rows[0].balance_after)).toBe(500);
    expect(await balance(a)).toBe(500);
    const e = (await db.query<{ previous_hash: string; entry_hash: string }>(`SELECT previous_hash, entry_hash FROM ledger_entries WHERE transaction_id = $1`, [t])).rows;
    expect(e).toHaveLength(1);
    expect(e[0].previous_hash).toBe("GENESIS");
    expect(e[0].entry_hash).toMatch(/^[a-f0-9]{64}$/);
  });

  it("debit decreases the balance; a later entry links to the previous entry's hash", async () => {
    const a = await account(); await fund(a, 1000);
    await db.query(`SELECT * FROM process_ledger_debit($1, $2, 300, 'withdrawal')`, [a, await tx("withdrawal", 300)]);
    expect(await balance(a)).toBe(700);
    await expectLedgerConsistent([a]);
  });

  it("a debit larger than the balance is refused, writes nothing and leaves the balance unchanged", async () => {
    const a = await account(); await fund(a, 100);
    const t = await tx("withdrawal", 500);
    await expect(db.query(`SELECT * FROM process_ledger_debit($1, $2, 500)`, [a, t])).rejects.toThrow(/Insufficient funds/);
    expect(await countEntries(t)).toBe(0);
    expect(await balance(a)).toBe(100);
  });

  it("each stored entry's hash can be recomputed from the stored row (credit, debit)", async () => {
    const a = await account(); await fund(a, 900);
    await db.query(`SELECT * FROM process_ledger_debit($1, $2, 250)`, [a, await tx("withdrawal", 250)]);
    const ids = (await db.query<{ id: string }>(`SELECT id FROM ledger_entries WHERE account_id = $1 ORDER BY created_at, id`, [a])).rows;
    expect(ids).toHaveLength(2);
    for (const r of ids) expect(await hashReproduces(r.id)).toBe(true);
  });

  it("an unknown account is refused", async () => {
    await expect(db.query(`SELECT * FROM process_ledger_credit($1, $2, 10)`, ["00000000-0000-0000-0000-000000000001", await tx("deposit", 10)])).rejects.toThrow(/Account not found/);
  });

  it("a zero or negative amount cannot be posted (blocked by the amount > 0 constraint), and nothing changes", async () => {
    const a = await account(); await fund(a, 100);
    const t = await tx("deposit", 0);
    await expect(db.query(`SELECT * FROM process_ledger_credit($1, $2, 0)`, [a, t])).rejects.toThrow();
    await expect(db.query(`SELECT * FROM process_ledger_credit($1, $2, -50)`, [a, t])).rejects.toThrow();
    await expect(db.query(`SELECT * FROM process_ledger_debit($1, $2, -50)`, [a, t])).rejects.toThrow();
    expect(await countEntries(t)).toBe(0);
    expect(await balance(a)).toBe(100);
  });
});

describe("wallet transfer", () => {
  it("moves exactly the amount, writes a debit and a credit under one transaction id, and conserves money", async () => {
    const a = await account(); const b = await account(); await fund(a, 1000); await fund(b, 50);
    const t = await tx("transfer", 400);
    await db.query(`SELECT * FROM process_wallet_transfer($1, $2, $3, 400, 'rent')`, [a, b, t]);
    expect(await balance(a)).toBe(600);
    expect(await balance(b)).toBe(450);
    const e = await entries(t);
    expect(e.map(x => x.entry_type).sort()).toEqual(["credit", "debit"]);
    expect(e.every(x => x.amount === 400)).toBe(true);
    await expectLedgerConsistent([a, b]);
  });

  it("insufficient funds: all-or-nothing, no entries, both balances unchanged", async () => {
    const a = await account(); const b = await account(); await fund(a, 100);
    const t = await tx("transfer", 101);
    await expect(db.query(`SELECT * FROM process_wallet_transfer($1, $2, $3, 101)`, [a, b, t])).rejects.toThrow(/Insufficient funds/);
    expect(await countEntries(t)).toBe(0);
    expect([await balance(a), await balance(b)]).toEqual([100, 0]);
  });

  it("an unknown recipient: the sender is not debited", async () => {
    const a = await account(); await fund(a, 100);
    const t = await tx("transfer", 10);
    await expect(db.query(`SELECT * FROM process_wallet_transfer($1, $2, $3, 10)`, [a, "00000000-0000-0000-0000-000000000002", t])).rejects.toThrow(/Recipient account not found/);
    expect(await countEntries(t)).toBe(0);
    expect(await balance(a)).toBe(100);
  });

  it("transfer in either lock order works (the lower and the higher account id as sender)", async () => {
    const x = await account(); const y = await account(); await fund(x, 100); await fund(y, 100);
    await db.query(`SELECT * FROM process_wallet_transfer($1, $2, $3, 10)`, [x, y, await tx("transfer", 10)]);
    await db.query(`SELECT * FROM process_wallet_transfer($1, $2, $3, 10)`, [y, x, await tx("transfer", 10)]);
    expect([await balance(x), await balance(y)]).toEqual([100, 100]);
    await expectLedgerConsistent([x, y]);
  });

  it("the transfer's debit and credit entries have reproducible hashes", async () => {
    const a = await account(); const b = await account(); await fund(a, 300);
    const t = await tx("transfer", 120);
    await db.query(`SELECT * FROM process_wallet_transfer($1, $2, $3, 120)`, [a, b, t]);
    const ids = (await db.query<{ id: string }>(`SELECT id FROM ledger_entries WHERE transaction_id = $1`, [t])).rows;
    expect(ids).toHaveLength(2);
    for (const r of ids) expect(await hashReproduces(r.id)).toBe(true);
  });

  it("200 pseudo-random transfers among 6 accounts: total money is conserved and every account reconciles to its ledger", async () => {
    const accts = [await account(), await account(), await account(), await account(), await account(), await account()];
    for (const a of accts) await fund(a, 1000);
    let s = 0x2f6e2b1; // mulberry32, fixed seed so a failure is reproducible
    const rnd = () => { s |= 0; s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    let ok = 0, refused = 0;
    for (let i = 0; i < 200; i++) {
      const from = accts[Math.floor(rnd() * accts.length)];
      let to = accts[Math.floor(rnd() * accts.length)];
      if (to === from) to = accts[(accts.indexOf(from) + 1) % accts.length];
      const amount = 1 + Math.floor(rnd() * 900);
      try { await db.query(`SELECT * FROM process_wallet_transfer($1, $2, $3, $4)`, [from, to, await tx("transfer", amount), amount]); ok++; }
      catch (e) { expect((e as Error).message).toMatch(/Insufficient funds/); refused++; }
    }
    expect(ok).toBeGreaterThan(50);
    let total = 0; for (const a of accts) total += await balance(a);
    expect(total).toBe(6000);
    await expectLedgerConsistent(accts);
    expect(ok + refused).toBe(200);
  }, 120_000);
});

describe("immutability and constraints", () => {
  it("a ledger entry cannot be updated or deleted, by anyone", async () => {
    const a = await account(); await fund(a, 100);
    await expect(db.query(`UPDATE ledger_entries SET amount = 1 WHERE account_id = $1`, [a])).rejects.toThrow(/immutable/);
    await expect(db.query(`DELETE FROM ledger_entries WHERE account_id = $1`, [a])).rejects.toThrow(/immutable/);
    expect(await balance(a)).toBe(100);
  });

  it("a customer balance can never be negative; the operating account may (it is CHiUBA's own P&L)", async () => {
    const u = await account("user_main"); const op = await account("chiuba_operating");
    await expect(db.query(`UPDATE accounts SET balance = -1 WHERE id = $1`, [u])).rejects.toThrow(/accounts_customer_balance_nonnegative/);
    await db.query(`UPDATE accounts SET balance = -1 WHERE id = $1`, [op]);
    expect(await balance(op)).toBe(-1);
  });

  it("a ledger row must carry well-formed hashes", async () => {
    const a = await account(); const t = await tx("deposit", 1);
    await expect(db.query(
      `INSERT INTO ledger_entries (transaction_id, account_id, entry_type, amount, balance_before, balance_after, entry_hash, previous_hash)
       VALUES ($1, $2, 'credit', 1, 0, 1, 'not-a-hash', 'GENESIS')`, [t, a])).rejects.toThrow(/valid_entry_hash/);
  });
});

describe("platform fees and expenses (chiuba_operating)", () => {
  it("a fee moves the payer's money to the operating account, and reversing it moves it back", async () => {
    const payer = await account(); const op = await account("chiuba_operating"); await fund(payer, 1000);
    const t = await tx("fee", 100);
    await db.query(`SELECT * FROM process_platform_fee_charge($1, $2, $3, 100, 'fee')`, [payer, op, t]);
    expect([await balance(payer), await balance(op)]).toEqual([900, 100]);
    await db.query(`SELECT * FROM process_platform_fee_reversal($1, $2, $3, 100, 'fee reversed')`, [payer, op, await tx("fee_reversal", 100)]);
    expect([await balance(payer), await balance(op)]).toEqual([1000, 0]);
    await expectLedgerConsistent([payer, op]);
  });

  it("a fee the payer cannot afford is refused and writes nothing", async () => {
    const payer = await account(); const op = await account("chiuba_operating"); await fund(payer, 50);
    const t = await tx("fee", 100);
    await expect(db.query(`SELECT * FROM process_platform_fee_charge($1, $2, $3, 100)`, [payer, op, t])).rejects.toThrow(/Insufficient funds/);
    expect(await countEntries(t)).toBe(0);
    expect([await balance(payer), await balance(op)]).toEqual([50, 0]);
  });

  it("a platform expense (e.g. a refund or reward) may take the operating account negative while the recipient is credited", async () => {
    const op = await account("chiuba_operating"); const user = await account();
    await db.query(`SELECT * FROM process_platform_expense($1, $2, $3, 500, 'reward')`, [op, user, await tx("reward", 500)]);
    expect([await balance(op), await balance(user)]).toEqual([-500, 500]);
    await expectLedgerConsistent([op, user]);
  });
});

describe("group contribution split (member -> pool + Emergency Fund)", () => {
  it("debits the member once and credits pool and Emergency Fund exactly the split", async () => {
    const m = await account(); const pool = await account("group_pool"); const ef = await account("group_emergency_fund"); await fund(m, 1000);
    const t = await tx("contribution", 500);
    await db.query(`SELECT * FROM process_group_contribution_split($1, $2, $3, $4, 500, 485, 15, 'contribution')`, [m, pool, ef, t]);
    expect([await balance(m), await balance(pool), await balance(ef)]).toEqual([500, 485, 15]);
    expect((await entries(t))).toHaveLength(3);
    await expectLedgerConsistent([m, pool, ef]);
  });

  it("a split that does not add up to the total is refused and writes nothing", async () => {
    const m = await account(); const pool = await account("group_pool"); const ef = await account("group_emergency_fund"); await fund(m, 1000);
    const t = await tx("contribution", 500);
    await expect(db.query(`SELECT * FROM process_group_contribution_split($1, $2, $3, $4, 500, 480, 15)`, [m, pool, ef, t])).rejects.toThrow(/Split amounts must sum/);
    expect(await countEntries(t)).toBe(0);
    expect(await balance(m)).toBe(1000);
  });

  it("an unaffordable contribution is refused atomically", async () => {
    const m = await account(); const pool = await account("group_pool"); const ef = await account("group_emergency_fund"); await fund(m, 100);
    const t = await tx("contribution", 500);
    await expect(db.query(`SELECT * FROM process_group_contribution_split($1, $2, $3, $4, 500, 485, 15)`, [m, pool, ef, t])).rejects.toThrow(/Insufficient funds/);
    expect([await balance(m), await balance(pool), await balance(ef)]).toEqual([100, 0, 0]);
  });
});

async function debt(userId: string, original: number): Promise<string> {
  const id = (await db.query<{ id: string }>(
    `INSERT INTO group_emergency_fund_debts (group_id, cycle_number, member_id, user_id, group_cycle_contribution_id, disbursement_transaction_id, original_amount)
     VALUES (gen_random_uuid(), 1, gen_random_uuid(), $1, gen_random_uuid(), gen_random_uuid(), $2) RETURNING id`, [userId, original])).rows[0].id;
  return id;
}
const uuid = () => "00000000-0000-4000-8000-" + String(++seq).padStart(12, "0");

describe("group payout with Emergency Fund debt repayment", () => {
  async function setup(poolBalance: number) {
    const pool = await account("group_pool"); const rec = await account(); const ef = await account("group_emergency_fund");
    await fund(pool, poolBalance);
    return { pool, rec, ef };
  }

  it("a payout with no debt pays the recipient in full from the pool", async () => {
    const { pool, rec, ef } = await setup(1000);
    const t = await tx("payout", 1000);
    const r = await db.query<{ recipient_net_amount: string; total_deducted: string }>(`SELECT * FROM process_group_payout_with_debt_repayment($1, $2, $3, $4, 1000, ARRAY[]::uuid[], 'payout')`, [pool, rec, ef, t]);
    expect([Number(r.rows[0].recipient_net_amount), Number(r.rows[0].total_deducted)]).toEqual([1000, 0]);
    expect([await balance(pool), await balance(rec), await balance(ef)]).toEqual([0, 1000, 0]);
    await expectLedgerConsistent([pool, rec, ef]);
  });

  it("a debt smaller than the payout is deducted: recipient gets the rest, the Emergency Fund is repaid, the debt closes", async () => {
    const { pool, rec, ef } = await setup(1000); const d = await debt(uuid(), 300);
    const t = await tx("payout", 1000);
    await db.query(`SELECT * FROM process_group_payout_with_debt_repayment($1, $2, $3, $4, 1000, ARRAY[$5]::uuid[], 'payout')`, [pool, rec, ef, t, d]);
    expect([await balance(pool), await balance(rec), await balance(ef)]).toEqual([0, 700, 300]);
    const row = (await db.query<{ status: string; repaid_amount: string }>(`SELECT status, repaid_amount FROM group_emergency_fund_debts WHERE id = $1`, [d])).rows[0];
    expect([row.status, Number(row.repaid_amount)]).toEqual(["repaid", 300]);
    expect((await db.query(`SELECT 1 FROM group_emergency_fund_debt_repayments WHERE debt_id = $1 AND transaction_id = $2`, [d, t])).rows).toHaveLength(1);
    expect(await countEntries(t)).toBe(3); // pool debit, recipient credit, EF credit
    await expectLedgerConsistent([pool, rec, ef]);
  });

  it("a debt larger than the payout takes the whole payout: no recipient entry, debt partially repaid", async () => {
    const { pool, rec, ef } = await setup(500); const d = await debt(uuid(), 800);
    const t = await tx("payout", 500);
    await db.query(`SELECT * FROM process_group_payout_with_debt_repayment($1, $2, $3, $4, 500, ARRAY[$5]::uuid[], 'payout')`, [pool, rec, ef, t, d]);
    expect([await balance(pool), await balance(rec), await balance(ef)]).toEqual([0, 0, 500]);
    const row = (await db.query<{ status: string; repaid_amount: string; remaining_amount: string }>(`SELECT status, repaid_amount, remaining_amount FROM group_emergency_fund_debts WHERE id = $1`, [d])).rows[0];
    expect([row.status, Number(row.repaid_amount), Number(row.remaining_amount)]).toEqual(["partially_repaid", 500, 300]);
    expect(await countEntries(t)).toBe(2); // pool debit + EF credit only
    await expectLedgerConsistent([pool, rec, ef]);
  });

  it("two debts are repaid in the order given until the deduction is used up", async () => {
    const { pool, rec, ef } = await setup(1000); const u = uuid(); const d1 = await debt(u, 200); const d2 = await debt(u, 300);
    await db.query(`SELECT * FROM process_group_payout_with_debt_repayment($1, $2, $3, $4, 1000, ARRAY[$5, $6]::uuid[], 'payout')`, [pool, rec, ef, await tx("payout", 1000), d1, d2]);
    expect([await balance(rec), await balance(ef)]).toEqual([500, 500]);
    const st = (await db.query<{ id: string; status: string }>(`SELECT id, status FROM group_emergency_fund_debts WHERE id IN ($1, $2)`, [d1, d2])).rows;
    expect(st.every(r => r.status === "repaid")).toBe(true);
  });

  it("an underfunded pool refuses the payout and changes nothing", async () => {
    const { pool, rec, ef } = await setup(100); const d = await debt(uuid(), 50);
    const t = await tx("payout", 1000);
    await expect(db.query(`SELECT * FROM process_group_payout_with_debt_repayment($1, $2, $3, $4, 1000, ARRAY[$5]::uuid[], 'payout')`, [pool, rec, ef, t, d])).rejects.toThrow(/Insufficient funds/);
    expect(await countEntries(t)).toBe(0);
    expect([await balance(pool), await balance(rec), await balance(ef)]).toEqual([100, 0, 0]);
    expect(Number((await db.query<{ repaid_amount: string }>(`SELECT repaid_amount FROM group_emergency_fund_debts WHERE id = $1`, [d])).rows[0].repaid_amount)).toBe(0);
  });
});

describe("voluntary Emergency Fund debt repayment", () => {
  it("applies at most the remaining debt, moves member -> Emergency Fund, and closes the debt", async () => {
    const m = await account(); const ef = await account("group_emergency_fund"); await fund(m, 1000);
    const d = await debt(uuid(), 300);
    const r = await db.query<{ applied_amount: string; debt_status_after: string }>(`SELECT * FROM process_emergency_fund_debt_voluntary_repayment($1, $2, $3, $4, 500)`, [m, ef, await tx("emergency_fund_repayment", 500), d]);
    expect([Number(r.rows[0].applied_amount), r.rows[0].debt_status_after]).toEqual([300, "repaid"]);
    expect([await balance(m), await balance(ef)]).toEqual([700, 300]);
    await expectLedgerConsistent([m, ef]);
  });

  it("repaying an already-repaid debt is refused and moves nothing", async () => {
    const m = await account(); const ef = await account("group_emergency_fund"); await fund(m, 1000);
    const d = await debt(uuid(), 100);
    await db.query(`SELECT * FROM process_emergency_fund_debt_voluntary_repayment($1, $2, $3, $4, 100)`, [m, ef, await tx("emergency_fund_repayment", 100), d]);
    const t2 = await tx("emergency_fund_repayment", 100);
    await expect(db.query(`SELECT * FROM process_emergency_fund_debt_voluntary_repayment($1, $2, $3, $4, 100)`, [m, ef, t2, d])).rejects.toThrow(/already fully repaid/);
    expect(await countEntries(t2)).toBe(0);
    expect(await balance(m)).toBe(900);
  });

  it("a member who cannot afford the repayment is refused atomically", async () => {
    const m = await account(); const ef = await account("group_emergency_fund"); await fund(m, 20);
    const d = await debt(uuid(), 100); const t = await tx("emergency_fund_repayment", 100);
    await expect(db.query(`SELECT * FROM process_emergency_fund_debt_voluntary_repayment($1, $2, $3, $4, 100)`, [m, ef, t, d])).rejects.toThrow(/Insufficient funds/);
    expect(await countEntries(t)).toBe(0);
    expect(Number((await db.query<{ repaid_amount: string }>(`SELECT repaid_amount FROM group_emergency_fund_debts WHERE id = $1`, [d])).rows[0].repaid_amount)).toBe(0);
  });
});

// ── Known gaps in the database layer ────────────────────────────────────────────
// Each asserts the behaviour we WANT (the database refuses the bad input). Today it does not, so the
// assertion fails and it.fails reports green. The moment the gap is closed by a migration the assertion
// passes, vitest reports "expected to fail", and the test should be switched to a plain `it`.
// Closing them needs a migration (a financial-safety change not yet approved). See the Step 1 report.
async function refuses(fn: () => Promise<unknown>): Promise<boolean> {
  try { await fn(); return false; } catch { return true; }
}
// With LEDGER_GUARDS=1 these must PASS (the proposed migration closes them); without it they are expected failures.
const gap = GUARDED ? it : it.fails;
describe("KNOWN GAP (database layer, defence in depth; the routes currently prevent each of these)", () => {
  gap("KNOWN GAP: a fractional amount is refused (today the functions round each side separately and create money)", async () => {
    const a = await account(); const b = await account(); await fund(a, 1000);
    const t = await tx("transfer", 1);
    expect(await refuses(() => db.query(`SELECT * FROM process_wallet_transfer($1, $2, $3, $4::numeric)`, [a, b, t, "1.5"]))).toBe(true);
  });

  gap("KNOWN GAP: the same transaction cannot post the same entry type to the same account twice", async () => {
    const a = await account(); await fund(a, 1000);
    const t = await tx("withdrawal", 10);
    await db.query(`SELECT * FROM process_ledger_debit($1, $2, 10)`, [a, t]);
    expect(await refuses(() => db.query(`SELECT * FROM process_ledger_debit($1, $2, 10)`, [a, t]))).toBe(true);
  });

  gap("KNOWN GAP: a directly inserted ledger row whose balances do not follow from the account is refused", async () => {
    const a = await account(); const t = await tx("transfer", 777);
    expect(await refuses(() => db.query(
      `INSERT INTO ledger_entries (transaction_id, account_id, entry_type, amount, balance_before, balance_after, entry_hash, previous_hash)
       VALUES ($1, $2, 'debit', 777, 0, 777, repeat('a', 64), 'GENESIS')`, [t, a]))).toBe(true);
  });
});
