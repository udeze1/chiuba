import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import fs from "node:fs";
import path from "node:path";

// Tests for the PROPOSED ledger-integrity migration (supabase/proposed/20261026000000_ledger_integrity_guards.sql).
// It is not applied to any real database. Each test boots a fresh in-process Postgres with the live money
// tables and the live function definitions, applies the migration, and checks what it does and does not change.
// The same file proves the rollback restores the original functions exactly.

const FIX = path.join(__dirname, "..", "fixtures", "ledger");
const PROPOSED_DIR = path.join(__dirname, "..", "..", "..", "supabase", "proposed");
// R-01 (Day 107): SQL text is matched and mutated as MULTI-LINE text; a Windows checkout may hold CRLF, so line endings are normalised to LF when read (the files themselves are untouched).
const UP = fs.readFileSync(path.join(PROPOSED_DIR, "20261026000000_ledger_integrity_guards.sql"), "utf8").replace(/\r\n/g, "\n");
const DOWN = fs.readFileSync(path.join(PROPOSED_DIR, "20261026000000_ledger_integrity_guards.down.sql"), "utf8").replace(/\r\n/g, "\n");

const FUNCS = [
  "process_emergency_fund_debt_voluntary_repayment", "process_group_contribution_split", "process_group_payout_with_debt_repayment",
  "process_ledger_credit", "process_ledger_debit", "process_platform_expense", "process_platform_fee_charge",
  "process_platform_fee_reversal", "process_wallet_transfer",
];

async function boot(): Promise<PGlite> {
  const db = new PGlite({ extensions: { pgcrypto } });
  const lf = (f: string) => fs.readFileSync(path.join(FIX, f), "utf8").split("\r\n").join("\n");
  await db.exec(lf("schema.sql"));
  await db.exec(lf("live_rpcs.sql"));
  await db.exec(`CREATE TRIGGER trg_prevent_ledger_mutation BEFORE DELETE OR UPDATE ON ledger_entries FOR EACH ROW EXECUTE FUNCTION prevent_ledger_mutation();`);
  await db.exec(lf("schema_extra.sql"));
  return db;
}
const fingerprints = async (db: PGlite) => Object.fromEntries((await db.query<{ proname: string; fp: string }>(
  `SELECT p.proname, md5(pg_get_functiondef(p.oid)) AS fp FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = ANY($1) ORDER BY 1`, [FUNCS])).rows.map(r => [r.proname, r.fp]));

/** The migration pins the fingerprints of the LIVE functions (checked against the real catalog separately).
 *  PGlite may print a definition slightly differently from the live server, so for the test database only,
 *  swap in this database's own fingerprints; the mismatch behaviour is tested explicitly below. */
async function upFor(db: PGlite): Promise<string> {
  const fp = await fingerprints(db);
  return UP.replace(/\('(process_\w+)', '[0-9a-f]{32}'\)/g, (_m, name: string) => `('${name}', '${fp[name]}')`);
}

let seq = 0;
async function setup(db: PGlite) {
  const mk = async (type: string) => (await db.query<{ id: string }>(`INSERT INTO accounts (account_number, owner_type, account_type) VALUES ($1, 'user', $2::account_type) RETURNING id`, [`G${++seq}-${Math.random().toString(36).slice(2, 7)}`, type])).rows[0].id;
  const tx = async (type = "transfer", amount = 1) => (await db.query<{ id: string }>(`INSERT INTO transactions (transaction_type, total_amount) VALUES ($1, $2) RETURNING id`, [type, amount])).rows[0].id;
  const bal = async (id: string) => Number((await db.query<{ balance: number }>(`SELECT balance FROM accounts WHERE id = $1`, [id])).rows[0].balance);
  const count = async (txId: string) => Number((await db.query<{ n: number }>(`SELECT count(*) AS n FROM ledger_entries WHERE transaction_id = $1`, [txId])).rows[0].n);
  const fund = async (a: string, n: number) => { await db.query(`SELECT * FROM process_ledger_credit($1, $2, $3)`, [a, await tx("deposit", n), n]); };
  const refuses = async (fn: () => Promise<unknown>, re?: RegExp) => { try { await fn(); return false; } catch (e) { return re ? re.test((e as Error).message) : true; } };
  return { mk, tx, bal, count, fund, refuses };
}

describe("migration safety", () => {
  let db: PGlite;
  beforeAll(async () => { db = await boot(); }, 60_000);
  afterAll(async () => { await db.close(); });

  it("refuses to run (and changes nothing) if a money function differs from the version it was written against", async () => {
    const before = await fingerprints(db);
    // The file as written pins the LIVE fingerprints; in this database at least one differs OR all match. Force a
    // guaranteed mismatch by altering one function, then apply the file with this database's other fingerprints.
    const tampered = UP.replace(/\('process_ledger_debit', '[0-9a-f]{32}'\)/, `('process_ledger_debit', '00000000000000000000000000000000')`);
    const withOwn = tampered.replace(/\('(process_\w+)', '[0-9a-f]{32}'\)/g, (m, name: string) => name === "process_ledger_debit" ? m : `('${name}', '${before[name]}')`);
    await expect(db.exec(withOwn)).rejects.toThrow(/not the version this migration was written against/);
    expect(await fingerprints(db)).toEqual(before); // nothing was replaced
    const trg = await db.query(`SELECT 1 FROM pg_trigger WHERE tgname = 'trg_enforce_ledger_entry_integrity'`);
    expect(trg.rows).toHaveLength(0);
    const helper = await db.query(`SELECT 1 FROM pg_proc WHERE proname = 'assert_whole_naira'`);
    expect(helper.rows).toHaveLength(0);
  });
});

describe("after the migration is applied", () => {
  let db: PGlite; let t: Awaited<ReturnType<typeof setup>>; let before: Record<string, string>;
  beforeAll(async () => {
    db = await boot();
    before = await fingerprints(db);
    await db.exec(await upFor(db));
    t = await setup(db);
  }, 60_000);
  afterAll(async () => { await db.close(); });

  it("all 9 functions changed, by exactly one validation each (their fingerprints differ from before)", async () => {
    const after = await fingerprints(db);
    for (const f of FUNCS) expect(after[f], f).not.toBe(before[f]);
  });

  it("whole-naira movements still work through every function (smoke test of the unchanged behaviour)", async () => {
    const a = await t.mk("user_main"), b = await t.mk("user_main"); await t.fund(a, 1000);
    await db.query(`SELECT * FROM process_wallet_transfer($1, $2, $3, 250)`, [a, b, await t.tx("transfer", 250)]);
    expect([await t.bal(a), await t.bal(b)]).toEqual([750, 250]);
  });

  describe("fractional, zero, negative and null amounts are refused by every function, and nothing moves", () => {
    const bad = ["1.5", "0.5", "100.01", "0", "-5"];
    for (const amt of bad) {
      it(`amount ${amt}`, async () => {
        const a = await t.mk("user_main"), b = await t.mk("user_main"), op = await t.mk("chiuba_operating");
        const pool = await t.mk("group_pool"), ef = await t.mk("group_emergency_fund");
        await t.fund(a, 1000); await t.fund(pool, 1000);
        const x = await t.tx("transfer", 1);
        const calls: Array<[string, () => Promise<unknown>]> = [
          ["credit", () => db.query(`SELECT * FROM process_ledger_credit($1, $2, $3::numeric)`, [a, x, amt])],
          ["debit", () => db.query(`SELECT * FROM process_ledger_debit($1, $2, $3::numeric)`, [a, x, amt])],
          ["transfer", () => db.query(`SELECT * FROM process_wallet_transfer($1, $2, $3, $4::numeric)`, [a, b, x, amt])],
          ["fee charge", () => db.query(`SELECT * FROM process_platform_fee_charge($1, $2, $3, $4::numeric)`, [a, op, x, amt])],
          ["fee reversal", () => db.query(`SELECT * FROM process_platform_fee_reversal($1, $2, $3, $4::numeric)`, [a, op, x, amt])],
          ["expense", () => db.query(`SELECT * FROM process_platform_expense($1, $2, $3, $4::numeric)`, [op, a, x, amt])],
          ["payout", () => db.query(`SELECT * FROM process_group_payout_with_debt_repayment($1, $2, $3, $4, $5::numeric, ARRAY[]::uuid[])`, [pool, b, ef, x, amt])],
          ["split total", () => db.query(`SELECT * FROM process_group_contribution_split($1, $2, $3, $4, $5::numeric, 0, 0)`, [a, pool, ef, x, amt])],
        ];
        for (const [name, call] of calls) expect(await t.refuses(call, /whole number of naira|must be positive|Split amounts/), `${name} ${amt}`).toBe(true);
        expect(await t.count(x)).toBe(0);
        expect(await t.bal(a)).toBe(1000);
      });
    }

    it("a fractional or zero split part is refused with a clear message (a contribution of at least the NGN 500 minimum always has a positive Emergency Fund share)", async () => {
      const m = await t.mk("user_main"), pool = await t.mk("group_pool"), ef = await t.mk("group_emergency_fund"); await t.fund(m, 1000);
      expect(await t.refuses(async () => db.query(`SELECT * FROM process_group_contribution_split($1, $2, $3, $4, 100, 97.5::numeric, 2.5::numeric)`, [m, pool, ef, await t.tx("contribution", 100)]), /whole number/)).toBe(true);
      expect(await t.refuses(async () => db.query(`SELECT * FROM process_group_contribution_split($1, $2, $3, $4, 10, 10, 0)`, [m, pool, ef, await t.tx("contribution", 10)]), /emergency fund amount must be a positive whole number/)).toBe(true);
      const okTx = await t.tx("contribution", 500);
      await db.query(`SELECT * FROM process_group_contribution_split($1, $2, $3, $4, 500, 485, 15)`, [m, pool, ef, okTx]);
      expect([await t.bal(pool), await t.bal(ef)]).toEqual([485, 15]);
    });

    it("a null amount is refused", async () => {
      const a = await t.mk("user_main");
      expect(await t.refuses(async () => db.query(`SELECT * FROM process_ledger_credit($1, $2, NULL::numeric)`, [a, await t.tx("deposit", 1)]))).toBe(true);
    });

    it("the voluntary repayment function refuses a fractional amount", async () => {
      const m = await t.mk("user_main"), ef = await t.mk("group_emergency_fund"); await t.fund(m, 500);
      const d = (await db.query<{ id: string }>(`INSERT INTO group_emergency_fund_debts (group_id, cycle_number, member_id, user_id, group_cycle_contribution_id, disbursement_transaction_id, original_amount)
        VALUES (gen_random_uuid(), 1, gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), 100) RETURNING id`)).rows[0].id;
      expect(await t.refuses(async () => db.query(`SELECT * FROM process_emergency_fund_debt_voluntary_repayment($1, $2, $3, $4, 10.5::numeric)`, [m, ef, await t.tx("emergency_fund_repayment", 10), d]), /whole number/)).toBe(true);
    });
  });

  describe("ledger entry integrity trigger", () => {
    it("rejects a directly inserted entry whose arithmetic does not hold", async () => {
      const a = await t.mk("user_main"); const x = await t.tx("transfer", 777);
      expect(await t.refuses(() => db.query(`INSERT INTO ledger_entries (transaction_id, account_id, entry_type, amount, balance_before, balance_after, entry_hash, previous_hash)
        VALUES ($1, $2, 'debit', 777, 0, 777, repeat('a', 64), 'GENESIS')`, [x, a]), /does not add up/)).toBe(true);
    });

    it("rejects a directly inserted entry that does not start from the account's balance", async () => {
      const a = await t.mk("user_main"); await t.fund(a, 500); const x = await t.tx("deposit", 100);
      expect(await t.refuses(() => db.query(`INSERT INTO ledger_entries (transaction_id, account_id, entry_type, amount, balance_before, balance_after, entry_hash, previous_hash)
        VALUES ($1, $2, 'credit', 100, 0, 100, repeat('b', 64), 'GENESIS')`, [x, a]), /account balance is 500/)).toBe(true);
    });

    it("KNOWN LIMIT: a directly inserted entry that is internally consistent and starts from the real balance is accepted (but then the account balance and ledger disagree, which reconciliation reports)", async () => {
      const a = await t.mk("user_main"); await t.fund(a, 500); const x = await t.tx("deposit", 100);
      await db.query(`INSERT INTO ledger_entries (transaction_id, account_id, entry_type, amount, balance_before, balance_after, entry_hash, previous_hash)
        VALUES ($1, $2, 'credit', 100, 500, 600, repeat('c', 64), 'GENESIS')`, [x, a]);
      expect(await t.bal(a)).toBe(500); // the account was not updated
    });
  });

  describe("duplicate posting", () => {
    it("the same transaction cannot post the same entry type to the same account twice", async () => {
      const a = await t.mk("user_main"); await t.fund(a, 1000); const x = await t.tx("withdrawal", 10);
      await db.query(`SELECT * FROM process_ledger_debit($1, $2, 10)`, [a, x]);
      expect(await t.refuses(() => db.query(`SELECT * FROM process_ledger_debit($1, $2, 10)`, [a, x]), /ledger_entries_no_duplicate_posting/)).toBe(true);
      expect(await t.bal(a)).toBe(990);
      expect(await t.count(x)).toBe(1);
    });

    it("a debit and a later credit for the same transaction on one account are still allowed (withdrawal then its reversal)", async () => {
      const a = await t.mk("user_main"); await t.fund(a, 1000); const x = await t.tx("withdrawal", 10);
      await db.query(`SELECT * FROM process_ledger_debit($1, $2, 10)`, [a, x]);
      await db.query(`SELECT * FROM process_ledger_credit($1, $2, 10)`, [a, x]);
      expect(await t.bal(a)).toBe(1000);
    });

    it("a transfer (a debit on one account, a credit on another, one transaction) is unaffected", async () => {
      const a = await t.mk("user_main"), b = await t.mk("user_main"); await t.fund(a, 100);
      await db.query(`SELECT * FROM process_wallet_transfer($1, $2, $3, 40)`, [a, b, await t.tx("transfer", 40)]);
      expect([await t.bal(a), await t.bal(b)]).toEqual([60, 40]);
    });
  });

  describe("payment references (optional section 4b)", () => {
    const ref = async (tx: string, provider: string | null, reference: string | null) =>
      db.query(`INSERT INTO payment_references (transaction_id, provider, provider_reference, status) VALUES ($1, $2, $3, 'success')`, [tx, provider, reference]);

    it("a second payment reference for the same provider reference is refused; other providers and null references are not", async () => {
      const a = await t.tx("deposit", 1), b = await t.tx("deposit", 1), c = await t.tx("deposit", 1);
      await ref(a, "vfd", "REF-1");
      expect(await t.refuses(() => ref(b, "vfd", "REF-1"), /payment_references_provider_reference_key/)).toBe(true);
      await ref(b, "other", "REF-1");
      await ref(c, "vfd", null); await ref(c, "vfd", null);
    });
  });

  it("applying the migration again is refused (the functions are no longer the version it was written for), changing nothing", async () => {
    const mid = await fingerprints(db);
    await expect(db.exec(UP)).rejects.toThrow(/not the version this migration was written against/);
    expect(await fingerprints(db)).toEqual(mid);
  });

  it("the step-1 constraint recorder is a no-op when the constraints already exist", async () => {
    const part1 = UP.slice(UP.indexOf("-- 1. D5"), UP.indexOf("-- 2. D4a"));
    const names = async () => (await db.query<{ conname: string }>(`SELECT conname FROM pg_constraint WHERE connamespace = 'public'::regnamespace ORDER BY 1`)).rows.map(r => r.conname);
    const n0 = await names();
    await db.exec(part1);
    await db.exec(part1);
    expect(await names()).toEqual(n0);
  });
});

describe("rollback", () => {
  it("restores the 9 original function bodies exactly, and removes the trigger, indexes and helper", async () => {
    const db = await boot();
    const before = await fingerprints(db);
    await db.exec(await upFor(db));
    expect(await fingerprints(db)).not.toEqual(before);
    await db.exec(DOWN);
    expect(await fingerprints(db)).toEqual(before);
    for (const q of [
      `SELECT 1 FROM pg_trigger WHERE tgname = 'trg_enforce_ledger_entry_integrity'`,
      `SELECT 1 FROM pg_proc WHERE proname IN ('assert_whole_naira', 'enforce_ledger_entry_integrity')`,
      `SELECT 1 FROM pg_indexes WHERE indexname IN ('ledger_entries_no_duplicate_posting', 'payment_references_provider_reference_key')`,
    ]) expect((await db.query(q)).rows, q).toHaveLength(0);
    // and the original (pre-migration) behaviour is back, including the gap the migration closed
    const a = (await db.query<{ id: string }>(`INSERT INTO accounts (account_number, owner_type, account_type) VALUES ('RB1', 'user', 'user_main') RETURNING id`)).rows[0].id;
    const x = (await db.query<{ id: string }>(`INSERT INTO transactions (transaction_type, total_amount) VALUES ('deposit', 2) RETURNING id`)).rows[0].id;
    await db.query(`SELECT * FROM process_ledger_credit($1, $2, 1.5::numeric)`, [a, x]);
    await db.close();
  }, 60_000);

  it("leaves data written while the guards were active untouched", async () => {
    const db = await boot();
    await db.exec(await upFor(db));
    const t = await setup(db);
    const a = await t.mk("user_main"); await t.fund(a, 300);
    await db.exec(DOWN);
    expect(await t.bal(a)).toBe(300);
    expect(Number((await db.query<{ n: number }>(`SELECT count(*) AS n FROM ledger_entries WHERE account_id = $1`, [a])).rows[0].n)).toBe(1);
    await db.close();
  }, 60_000);
});

describe("fund segregation (step 3b)", () => {
  let db: PGlite; let t: Awaited<ReturnType<typeof setup>>;
  beforeAll(async () => { db = await boot(); await db.exec(await upFor(db)); t = await setup(db); }, 60_000);
  afterAll(async () => { await db.close(); });

  const wallet = async (n = 1000) => { const a = await t.mk("user_main"); if (n) await t.fund(a, n); return a; };
  const SEG = /Fund segregation/;

  it("every legitimate flow still works: fee, fee reversal, reward, refund (operating and Suspense), contribution, Emergency Fund cover, payout, debt repayment", async () => {
    const op = await t.mk("chiuba_operating"); const u = await wallet(); const pool = await t.mk("group_pool"); const ef = await t.mk("group_emergency_fund"); const susp = await t.mk("suspense");
    await db.query(`SELECT * FROM process_platform_fee_charge($1, $2, $3, 100)`, [u, op, await t.tx("fee", 100)]);
    await db.query(`SELECT * FROM process_platform_fee_reversal($1, $2, $3, 100)`, [u, op, await t.tx("fee_reversal", 100)]);
    await db.query(`SELECT * FROM process_platform_expense($1, $2, $3, 50)`, [op, u, await t.tx("reward", 50)]);
    await db.query(`SELECT * FROM process_platform_expense($1, $2, $3, 50)`, [op, u, await t.tx("refund", 50)]);
    await t.fund(susp, 200);
    await db.query(`SELECT * FROM process_ledger_debit($1, $2, 200)`, [susp, await t.tx("refund", 200)]);
    await db.query(`SELECT * FROM process_group_contribution_split($1, $2, $3, $4, 500, 485, 15)`, [u, pool, ef, await t.tx("contribution", 500)]);
    await db.query(`SELECT * FROM process_wallet_transfer($1, $2, $3, 10)`, [ef, pool, await t.tx("emergency_fund_disbursement", 10)]);
    await db.query(`SELECT * FROM process_group_payout_with_debt_repayment($1, $2, $3, $4, 480, ARRAY[]::uuid[])`, [pool, u, ef, await t.tx("payout", 480)]);
    const debt = (await db.query<{ id: string }>(`INSERT INTO group_emergency_fund_debts (group_id, cycle_number, member_id, user_id, group_cycle_contribution_id, disbursement_transaction_id, original_amount) VALUES (gen_random_uuid(), 1, gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), 100) RETURNING id`)).rows[0].id;
    await db.query(`SELECT * FROM process_emergency_fund_debt_voluntary_repayment($1, $2, $3, $4, 100)`, [u, ef, await t.tx("emergency_fund_repayment", 100), debt]);
  });

  it("a platform fee cannot be credited to a customer wallet; nothing is written", async () => {
    const payer = await wallet(); const stranger = await wallet(1); const tx = await t.tx("fee", 100); const before = await t.bal(payer);
    expect(await t.refuses(() => db.query(`SELECT * FROM process_platform_fee_charge($1, $2, $3, 100)`, [payer, stranger, tx]), SEG)).toBe(true);
    expect([await t.count(tx), await t.bal(payer)]).toEqual([0, before]);
  });

  it("a company expense cannot be paid out of a group pool or an Emergency Fund", async () => {
    const pool = await t.mk("group_pool"); const ef = await t.mk("group_emergency_fund"); const user = await wallet(1);
    await db.query(`SELECT * FROM process_ledger_credit($1, $2, 1000)`, [pool, await t.tx("deposit", 1000)]);
    await db.query(`SELECT * FROM process_ledger_credit($1, $2, 1000)`, [ef, await t.tx("deposit", 1000)]);
    for (const [src, type] of [[pool, "reward"], [ef, "refund"]] as const) {
      const tx = await t.tx(type, 400);
      expect(await t.refuses(() => db.query(`SELECT * FROM process_platform_expense($1, $2, $3, 400)`, [src, user, tx]), SEG)).toBe(true);
      expect(await t.count(tx)).toBe(0);
      expect(await t.bal(src)).toBe(1000);
    }
  });

  it("a payout cannot draw from an ordinary wallet standing in for the pool, or pay into a company account", async () => {
    const notPool = await wallet(1000); const rec = await wallet(1); const ef = await t.mk("group_emergency_fund"); const pool = await t.mk("group_pool");
    await db.query(`SELECT * FROM process_ledger_credit($1, $2, 1000)`, [pool, await t.tx("deposit", 1000)]);
    const t1 = await t.tx("payout", 500);
    expect(await t.refuses(() => db.query(`SELECT * FROM process_group_payout_with_debt_repayment($1, $2, $3, $4, 500, ARRAY[]::uuid[])`, [notPool, rec, ef, t1]), SEG)).toBe(true);
    expect([await t.count(t1), await t.bal(notPool)]).toEqual([0, 1000]);
    const op = await t.mk("chiuba_operating"); const t2 = await t.tx("payout", 500);
    expect(await t.refuses(() => db.query(`SELECT * FROM process_group_payout_with_debt_repayment($1, $2, $3, $4, 500, ARRAY[]::uuid[])`, [pool, op, ef, t2]), SEG)).toBe(true);
    expect([await t.count(t2), await t.bal(pool)]).toEqual([0, 1000]);
  });

  it("a contribution cannot be paid into a wallet or the company account", async () => {
    const m = await wallet(); const w2 = await wallet(1); const ef = await t.mk("group_emergency_fund"); const op = await t.mk("chiuba_operating");
    for (const pool of [w2, op]) {
      const tx = await t.tx("contribution", 500);
      expect(await t.refuses(() => db.query(`SELECT * FROM process_group_contribution_split($1, $2, $3, $4, 500, 485, 15)`, [m, pool, ef, tx]), SEG)).toBe(true);
      expect(await t.count(tx)).toBe(0);
    }
  });

  it("Emergency Fund cover moves only Emergency Fund -> pool", async () => {
    const ef = await t.mk("group_emergency_fund"); const pool = await t.mk("group_pool"); const u = await wallet(1000);
    await db.query(`SELECT * FROM process_ledger_credit($1, $2, 500)`, [ef, await t.tx("deposit", 500)]);
    const x1 = await t.tx("emergency_fund_disbursement", 100); const x2 = await t.tx("emergency_fund_disbursement", 100);
    expect(await t.refuses(() => db.query(`SELECT * FROM process_wallet_transfer($1, $2, $3, 100)`, [ef, u, x1]), SEG)).toBe(true);
    expect(await t.refuses(() => db.query(`SELECT * FROM process_wallet_transfer($1, $2, $3, 100)`, [u, pool, x2]), SEG)).toBe(true);
    expect(await t.bal(ef)).toBe(500);
  });

  it("transaction types whose sides legitimately vary (deposit, transfer) are not constrained", async () => {
    const a = await wallet(1000); const b = await wallet(0); const susp = await t.mk("suspense");
    await db.query(`SELECT * FROM process_wallet_transfer($1, $2, $3, 100)`, [a, b, await t.tx("transfer", 100)]);
    await db.query(`SELECT * FROM process_ledger_credit($1, $2, 300)`, [susp, await t.tx("deposit", 300)]);
    await db.query(`SELECT * FROM process_wallet_transfer($1, $2, $3, 300)`, [susp, b, await t.tx("transfer", 300)]);
    expect(await t.bal(b)).toBe(400);
  });

  it("the rollback removes the trigger and its function", async () => {
    await db.exec(DOWN);
    expect((await db.query(`SELECT 1 FROM pg_trigger WHERE tgname = 'trg_enforce_ledger_fund_segregation'`)).rows).toHaveLength(0);
    expect((await db.query(`SELECT 1 FROM pg_proc WHERE proname = 'enforce_ledger_fund_segregation'`)).rows).toHaveLength(0);
  });
});
