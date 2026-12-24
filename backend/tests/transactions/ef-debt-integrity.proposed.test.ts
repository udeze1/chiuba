import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import fs from "node:fs";
import path from "node:path";

// Tests for the PROPOSED Emergency Fund debt integrity migration (supabase/proposed/20261028000000_ef_debt_integrity.sql).
// It is not applied to any real database. Each suite boots an in-process Postgres with the live money tables and the LIVE
// repayment functions, applies the migration, and checks what it does and does not do, including the rollback.

const FIX = path.join(__dirname, "..", "fixtures", "ledger");
const PROPOSED_DIR = path.join(__dirname, "..", "..", "..", "supabase", "proposed");
const UP = fs.readFileSync(path.join(PROPOSED_DIR, "20261028000000_ef_debt_integrity.sql"), "utf8");
const DOWN = fs.readFileSync(path.join(PROPOSED_DIR, "20261028000000_ef_debt_integrity.down.sql"), "utf8");
const MONEY_FUNCS = [
  "process_emergency_fund_debt_voluntary_repayment", "process_group_contribution_split", "process_group_payout_with_debt_repayment",
  "process_ledger_credit", "process_ledger_debit", "process_platform_expense", "process_platform_fee_charge",
  "process_platform_fee_reversal", "process_wallet_transfer",
];

async function boot(): Promise<PGlite> {
  const db = new PGlite({ extensions: { pgcrypto } });
  await db.exec(fs.readFileSync(path.join(FIX, "schema.sql"), "utf8"));
  await db.exec(fs.readFileSync(path.join(FIX, "live_rpcs.sql"), "utf8"));
  await db.exec(`CREATE TRIGGER trg_prevent_ledger_mutation BEFORE DELETE OR UPDATE ON ledger_entries FOR EACH ROW EXECUTE FUNCTION prevent_ledger_mutation();`);
  await db.exec(fs.readFileSync(path.join(FIX, "schema_extra.sql"), "utf8"));
  return db;
}
const fingerprints = async (db: PGlite) => Object.fromEntries((await db.query<{ proname: string; fp: string }>(
  `SELECT p.proname, md5(pg_get_functiondef(p.oid)) AS fp FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = ANY($1) ORDER BY 1`, [MONEY_FUNCS])).rows.map(r => [r.proname, r.fp]));

let seq = 0;
async function world(db: PGlite) {
  const uuid = async () => (await db.query<{ u: string }>(`SELECT gen_random_uuid() AS u`)).rows[0].u;
  const gid = await uuid(), otherGid = await uuid();
  const acct = async (type: string, owner: string | null, ownerType = "group") => (await db.query<{ id: string }>(
    `INSERT INTO accounts (account_number, owner_id, owner_type, account_type) VALUES ($1, $2, $3::account_owner_type, $4::account_type) RETURNING id`,
    [`T${++seq}-${Math.random().toString(36).slice(2, 7)}`, owner, ownerType, type])).rows[0].id;
  const ef = await acct("group_emergency_fund", gid), pool = await acct("group_pool", gid);
  const otherEf = await acct("group_emergency_fund", otherGid), otherPool = await acct("group_pool", otherGid);
  const user = await uuid();
  const wallet = await acct("user_main", user, "user");
  const tx = async (type: string, amount: number, status = "pending", meta: Record<string, unknown> = {}) => (await db.query<{ id: string }>(
    `INSERT INTO transactions (transaction_type, total_amount, status, metadata) VALUES ($1, $2, $3::transaction_status, $4::jsonb) RETURNING id`, [type, amount, status, JSON.stringify(meta)])).rows[0].id;
  const credit = async (a: string, n: number) => { await db.query(`SELECT * FROM process_ledger_credit($1, $2, $3)`, [a, await tx("deposit", n, "success"), n]); };
  await credit(ef, 20_000); await credit(otherEf, 20_000); await credit(wallet, 5_000); await credit(pool, 5_000);
  const bal = async (id: string) => Number((await db.query<{ balance: number }>(`SELECT balance FROM accounts WHERE id = $1`, [id])).rows[0].balance);
  const count = async (sql: string, p: unknown[] = []) => Number((await db.query<{ n: number }>(`SELECT count(*) AS n FROM (${sql}) q`, p)).rows[0].n);
  /** A shortfall cover for the group: the transaction row, optionally the real ledger transfer, and the final status. */
  const disburse = async (o: { amount?: number; status?: string; ledger?: boolean; type?: string; from?: string; to?: string; ledgerAmount?: number } = {}) => {
    const { amount = 600, status = "success", ledger = true, type = "emergency_fund_disbursement", from = ef, to = pool, ledgerAmount = amount } = o;
    const id = await tx(type, amount, "pending", { group_id: gid, cycle: 1, reason: "payout_shortfall_cover" });
    if (ledger) await db.query(`SELECT * FROM process_wallet_transfer($1, $2, $3, $4)`, [from, to, id, ledgerAmount]);
    await db.query(`UPDATE transactions SET status = $2::transaction_status WHERE id = $1`, [id, status]);
    return id;
  };
  const debt = async (disbursementId: string, o: { cycle?: number; group?: string; amount?: number } = {}) => (await db.query<{ id: string }>(
    `INSERT INTO group_emergency_fund_debts (group_id, cycle_number, member_id, user_id, group_cycle_contribution_id, disbursement_transaction_id, original_amount)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`, [o.group ?? gid, o.cycle ?? 1, await uuid(), user, await uuid(), disbursementId, o.amount ?? 600])).rows[0].id;
  const refuses = async (fn: () => Promise<unknown>, re?: RegExp) => { try { await fn(); return false; } catch (e) { return re ? re.test((e as Error).message) : true; } };
  return { uuid, gid, otherGid, ef, pool, otherEf, otherPool, user, wallet, tx, bal, count, disburse, debt, refuses };
}

describe("the proof function and debt creation", () => {
  let db: PGlite; let w: Awaited<ReturnType<typeof world>>;
  beforeAll(async () => { db = await boot(); w = await world(db); await db.exec(UP); }, 60_000);
  afterAll(async () => { await db.close(); });
  const backed = async (id: string, group = w.gid) => (await db.query<{ b: boolean }>(`SELECT ef_disbursement_is_backed($1, $2) AS b`, [id, group])).rows[0].b;
  const NEEDS = /needs a successful, ledger-backed disbursement/;

  it("a successful disbursement with its ledger pair is proven, and a debt can be created for it", async () => {
    const d = await w.disburse();
    expect(await backed(d)).toBe(true);
    await expect(w.debt(d)).resolves.toBeTruthy();
  });

  it("every way a disbursement can fail to be real is refused, and no debt row is left behind", async () => {
    const before = await w.count(`SELECT 1 FROM group_emergency_fund_debts`);
    const cases: Record<string, () => Promise<string>> = {
      "failed transfer (status failed, no ledger)": () => w.disburse({ status: "failed", ledger: false }),
      "failed status although the ledger moved": () => w.disburse({ status: "failed" }),
      "still pending (in flight or crashed)": () => w.disburse({ status: "pending", ledger: false }),
      "pending although the ledger moved": () => w.disburse({ status: "pending" }),
      "status success but NO ledger entries (the live fixtures)": () => w.disburse({ ledger: false }),
      "ledger pair for a smaller amount than the transaction": () => w.disburse({ amount: 600, ledgerAmount: 300 }),
      "ledger moved between ANOTHER group's accounts": () => w.disburse({ from: w.otherEf, to: w.otherPool }),
      "money moved the wrong way (pool to fund)": () => w.disburse({ from: w.pool, to: w.ef }),
      "not an Emergency Fund disbursement (a plain transfer)": () => w.disburse({ type: "transfer" }),
      "reversed": () => w.disburse({ status: "reversed" }),
    };
    for (const [name, make] of Object.entries(cases)) {
      const id = await make();
      expect(await backed(id), name).toBe(false);
      expect(await w.refuses(() => w.debt(id), NEEDS), name).toBe(true);
    }
    expect(await backed(await w.uuid())).toBe(false);                                            // a transaction that does not exist
    expect(await w.refuses(async () => w.debt(await w.uuid()), NEEDS)).toBe(true);
    expect(await w.count(`SELECT 1 FROM group_emergency_fund_debts`)).toBe(before);
  });

  it("a duplicate request (second insert for the same contribution) is still refused by the table's own unique key, not silently doubled", async () => {
    const d = await w.disburse();
    const contribution = await w.uuid();
    const ins = () => db.query(`INSERT INTO group_emergency_fund_debts (group_id, cycle_number, member_id, user_id, group_cycle_contribution_id, disbursement_transaction_id, original_amount) VALUES ($1, 9, $2, $3, $4, $5, 600)`, [w.gid, w.user, w.user, contribution, d]);
    await ins();
    expect(await w.refuses(ins, /duplicate key/)).toBe(true);
  });

  it("the application's refresh (INSERT ... ON CONFLICT DO UPDATE) works toward a proven disbursement and is refused toward an unproven one", async () => {
    const first = await w.disburse(), second = await w.disburse({ amount: 700 }), bad = await w.disburse({ ledger: false });
    const contribution = await w.uuid(), member = await w.uuid();
    const upsert = (disb: string, amount: number) => db.query(
      `INSERT INTO group_emergency_fund_debts (group_id, cycle_number, member_id, user_id, group_cycle_contribution_id, disbursement_transaction_id, original_amount)
       VALUES ($1, 2, $2, $3, $4, $5, $6)
       ON CONFLICT (group_cycle_contribution_id) DO UPDATE SET disbursement_transaction_id = EXCLUDED.disbursement_transaction_id, original_amount = EXCLUDED.original_amount`,
      [w.gid, member, w.user, contribution, disb, amount]);
    await upsert(first, 600);
    await upsert(second, 700);                                          // proven: allowed
    expect((await db.query<{ d: string; a: number }>(`SELECT disbursement_transaction_id AS d, original_amount AS a FROM group_emergency_fund_debts WHERE group_cycle_contribution_id = $1`, [contribution])).rows[0]).toMatchObject({ d: second, a: "700" });
    expect(await w.refuses(() => upsert(bad, 800), NEEDS)).toBe(true);  // unproven: refused, row unchanged
    expect((await db.query<{ d: string }>(`SELECT disbursement_transaction_id AS d FROM group_emergency_fund_debts WHERE group_cycle_contribution_id = $1`, [contribution])).rows[0].d).toBe(second);
  });
});

describe("modification and deletion", () => {
  let db: PGlite; let w: Awaited<ReturnType<typeof world>>; let debtId: string;
  beforeAll(async () => { db = await boot(); w = await world(db); await db.exec(UP); debtId = await w.debt(await w.disburse()); }, 60_000);
  afterAll(async () => { await db.close(); });

  it("a debt can never be deleted, whatever its state", async () => {
    expect(await w.refuses(() => db.query(`DELETE FROM group_emergency_fund_debts WHERE id = $1`, [debtId]), /append-only/)).toBe(true);
    expect(await w.refuses(() => db.query(`DELETE FROM group_emergency_fund_debts`), /append-only/)).toBe(true);     // not even a broad delete
    expect(await w.refuses(() => db.query(`TRUNCATE group_emergency_fund_debts CASCADE`), /append-only/)).toBe(true);   // TRUNCATE skips row triggers: it has its own guard
  });

  it("who owes what never changes: group, cycle, member, user and contribution are fixed", async () => {
    for (const col of ["group_id", "member_id", "user_id", "group_cycle_contribution_id"]) {
      expect(await w.refuses(() => db.query(`UPDATE group_emergency_fund_debts SET ${col} = gen_random_uuid() WHERE id = $1`, [debtId]), /cannot change/), col).toBe(true);
    }
    expect(await w.refuses(() => db.query(`UPDATE group_emergency_fund_debts SET cycle_number = cycle_number + 1 WHERE id = $1`, [debtId]), /cannot change/)).toBe(true);
  });

  it("the ordinary updates the application and the repayment functions make still work", async () => {
    await db.query(`UPDATE group_emergency_fund_debts SET last_reminder_sent_at = now() WHERE id = $1`, [debtId]);
    await db.query(`UPDATE group_emergency_fund_debts SET reconciliation_note = '{"x":1}'::jsonb WHERE id = $1`, [debtId]);
    expect(await w.count(`SELECT 1 FROM group_emergency_fund_debts WHERE id = '${debtId}' AND last_reminder_sent_at IS NOT NULL`)).toBe(1);
  });
});

describe("repayment of a proven debt, through the LIVE functions", () => {
  let db: PGlite; let w: Awaited<ReturnType<typeof world>>;
  beforeAll(async () => { db = await boot(); w = await world(db); await db.exec(UP); }, 60_000);
  afterAll(async () => { await db.close(); });

  it("voluntary repayment applies, moves the money, logs the repayment and finishes the debt", async () => {
    const d = await w.debt(await w.disburse(), { amount: 600 });
    const efBefore = await w.bal(w.ef), walletBefore = await w.bal(w.wallet);
    const t = await w.tx("emergency_fund_repayment", 600, "pending");
    const r = (await db.query<{ applied_amount: number; debt_status_after: string }>(`SELECT * FROM process_emergency_fund_debt_voluntary_repayment($1, $2, $3, $4, 600)`, [w.wallet, w.ef, t, d])).rows[0];
    expect(r.debt_status_after).toBe("repaid");
    expect(await w.bal(w.ef)).toBe(efBefore + 600);
    expect(await w.bal(w.wallet)).toBe(walletBefore - 600);
    expect(await w.count(`SELECT 1 FROM group_emergency_fund_debt_repayments WHERE debt_id = '${d}'`)).toBe(1);
  });

  it("a payout with deduction repays a proven debt and pays the rest", async () => {
    const d = await w.debt(await w.disburse(), { amount: 600, cycle: 2 });
    const t = await w.tx("payout", 2_000, "pending");
    const walletBefore = await w.bal(w.wallet);
    await db.query(`SELECT * FROM process_group_payout_with_debt_repayment($1, $2, $3, $4, 2000, $5::uuid[])`, [w.pool, w.wallet, w.ef, t, [d]]);
    expect(await w.bal(w.wallet)).toBe(walletBefore + 2_000 - 600);
    expect((await db.query<{ s: string }>(`SELECT status AS s FROM group_emergency_fund_debts WHERE id = $1`, [d])).rows[0].s).toBe("repaid");
  });
});

describe("existing unproven debts (created before the migration)", () => {
  let db: PGlite; let w: Awaited<ReturnType<typeof world>>; let legacy: string; let legacyDisb: string; let legacyBefore: unknown;
  beforeAll(async () => {
    db = await boot(); w = await world(db);
    legacyDisb = await w.disburse({ ledger: false });                // success, no ledger: exactly the live fixtures
    legacy = await w.debt(legacyDisb, { amount: 30 });
    legacyBefore = (await db.query(`SELECT * FROM group_emergency_fund_debts WHERE id = $1`, [legacy])).rows[0];
    await db.exec(UP);
  }, 60_000);
  afterAll(async () => { await db.close(); });

  it("applying the migration changes no existing debt (no delete, no update, no void) and says how many are unproven", async () => {
    expect((await db.query(`SELECT * FROM group_emergency_fund_debts WHERE id = $1`, [legacy])).rows[0]).toEqual(legacyBefore);
    expect(await w.count(`SELECT 1 FROM group_emergency_fund_debts`)).toBe(1);
  });

  it("but it can no longer be repaid: the voluntary function refuses and NOTHING is posted", async () => {
    const t = await w.tx("emergency_fund_repayment", 30, "pending");
    const before = { ef: await w.bal(w.ef), wallet: await w.bal(w.wallet), entries: await w.count(`SELECT 1 FROM ledger_entries`), repayments: await w.count(`SELECT 1 FROM group_emergency_fund_debt_repayments`) };
    expect(await w.refuses(() => db.query(`SELECT * FROM process_emergency_fund_debt_voluntary_repayment($1, $2, $3, $4, 30)`, [w.wallet, w.ef, t, legacy]), /not payable/)).toBe(true);
    expect({ ef: await w.bal(w.ef), wallet: await w.bal(w.wallet), entries: await w.count(`SELECT 1 FROM ledger_entries`), repayments: await w.count(`SELECT 1 FROM group_emergency_fund_debt_repayments`) }).toEqual(before);
  });

  it("a payout that includes it is refused as a whole and atomically (which is why the application must not pass unproven debts)", async () => {
    const t = await w.tx("payout", 1_000, "pending");
    const before = { pool: await w.bal(w.pool), wallet: await w.bal(w.wallet), entries: await w.count(`SELECT 1 FROM ledger_entries`) };
    expect(await w.refuses(() => db.query(`SELECT * FROM process_group_payout_with_debt_repayment($1, $2, $3, $4, 1000, $5::uuid[])`, [w.pool, w.wallet, w.ef, t, [legacy]]), /not payable/)).toBe(true);
    expect({ pool: await w.bal(w.pool), wallet: await w.bal(w.wallet), entries: await w.count(`SELECT 1 FROM ledger_entries`) }).toEqual(before);
    // the same payout WITHOUT the unproven debt is unaffected
    await db.query(`SELECT * FROM process_group_payout_with_debt_repayment($1, $2, $3, $4, 1000, $5::uuid[])`, [w.pool, w.wallet, w.ef, t, []]);
    expect(await w.bal(w.wallet)).toBe(before.wallet + 1_000);
  });

  it("it cannot be deleted either, and its harmless updates (reminder stamp) still work", async () => {
    expect(await w.refuses(() => db.query(`DELETE FROM group_emergency_fund_debts WHERE id = $1`, [legacy]), /append-only/)).toBe(true);
    await db.query(`UPDATE group_emergency_fund_debts SET last_reminder_sent_at = now() WHERE id = $1`, [legacy]);
  });
});

describe("the migration itself", () => {
  it("is idempotent, edits no money function, and the rollback removes exactly what it added", async () => {
    const db = await boot();
    try {
      const w = await world(db);
      const funcsBefore = await fingerprints(db);
      await db.exec(UP); await db.exec(UP);                                            // twice: no error, no duplicate trigger
      expect(await w.count(`SELECT 1 FROM pg_trigger WHERE tgname IN ('trg_ef_debt_integrity', 'trg_ef_debt_no_truncate')`)).toBe(2);
      expect(await fingerprints(db)).toEqual(funcsBefore);                              // not one money function was touched
      const d = await w.debt(await w.disburse());
      await db.exec(DOWN);
      expect(await w.count(`SELECT 1 FROM pg_trigger WHERE tgname IN ('trg_ef_debt_integrity', 'trg_ef_debt_no_truncate')`)).toBe(0);
      expect(await w.count(`SELECT 1 FROM pg_proc WHERE proname IN ('enforce_ef_debt_integrity','ef_disbursement_is_backed')`)).toBe(0);
      expect(await fingerprints(db)).toEqual(funcsBefore);
      expect((await db.query(`SELECT 1 FROM group_emergency_fund_debts WHERE id = $1`, [d])).rows).toHaveLength(1);   // data untouched by up and down
      await db.query(`DELETE FROM group_emergency_fund_debts WHERE id = $1`, [d]);                                      // back to the old behaviour
    } finally { await db.close(); }
  }, 60_000);

  it("states in its own text that it changes no data and edits no function", () => {
    expect(UP).toMatch(/does not delete, update or void any existing debt/);
    expect(UP).toMatch(/does not edit any function/);
    // no statement that changes data or table structure (a trigger DEFINITION may mention TRUNCATE; a TRUNCATE statement may not)
    expect(UP).not.toMatch(/\bDELETE\s+FROM\b|^\s*UPDATE\s|^\s*INSERT\s+INTO|ALTER\s+TABLE|DROP\s+TABLE|^\s*TRUNCATE\b/im);
  });
});
