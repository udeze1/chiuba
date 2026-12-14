import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import fs from "node:fs";
import path from "node:path";

// D8, ledger side: a transfer that arrived with kobo is staged in Suspense as its WHOLE-NAIRA part (the integer ledger
// cannot hold kobo), with the exact amount kept on the transaction. This proves, on the real ledger functions, that
// staging it and later releasing it to the customer conserves money, keeps every balance equal to its ledger and every
// hash chain intact, and that the kobo remainder is never silently credited or lost from the record.
// (The route-level behaviour is in webhook-inbound-credit.test.ts; the reconciliation job itself reads the live
// database and is not run here.)

const FIX = path.join(__dirname, "..", "fixtures", "ledger");
let db: PGlite; let seq = 0;
beforeAll(async () => {
  db = new PGlite({ extensions: { pgcrypto } });
  await db.exec(fs.readFileSync(path.join(FIX, "schema.sql"), "utf8"));
  await db.exec(fs.readFileSync(path.join(FIX, "live_rpcs.sql"), "utf8"));
  await db.exec(`CREATE TRIGGER trg_prevent_ledger_mutation BEFORE DELETE OR UPDATE ON ledger_entries FOR EACH ROW EXECUTE FUNCTION prevent_ledger_mutation();`);
}, 60_000);
afterAll(async () => { await db?.close(); });

const mk = async (type: string) => (await db.query<{ id: string }>(`INSERT INTO accounts (account_number, owner_type, account_type) VALUES ($1, 'user', $2::account_type) RETURNING id`, [`S${++seq}`, type])).rows[0].id;
const tx = async (type: string, amount: number, metadata: object = {}) => (await db.query<{ id: string }>(`INSERT INTO transactions (transaction_type, total_amount, metadata) VALUES ($1, $2, $3::jsonb) RETURNING id`, [type, amount, JSON.stringify(metadata)])).rows[0].id;
const bal = async (id: string) => Number((await db.query<{ balance: number }>(`SELECT balance FROM accounts WHERE id = $1`, [id])).rows[0].balance);

describe("a transfer of ₦1,000.50 staged in Suspense and later released", () => {
  it("stages ₦1,000 (whole naira) with the exact amount preserved; the customer is credited nothing until release", async () => {
    const suspense = await mk("suspense"), mirror = await mk("mfb_mirror"), customer = await mk("user_main");
    const staged = await tx("suspense_credit", 1000, { providerReference: "VFD-KOBO-1", exactAmount: "1000.50", fractional: true, ledgerAmount: 1000, unledgeredKobo: 50 });
    await db.query(`SELECT * FROM process_ledger_credit($1, $2, 1000, 'staged')`, [suspense, staged]);
    await db.query(`SELECT * FROM process_ledger_credit($1, $2, 1000, 'MFB mirror: deposit_received')`, [mirror, staged]);

    expect(await bal(customer)).toBe(0);
    expect(await bal(suspense)).toBe(1000);
    expect(await bal(mirror)).toBe(1000); // external cash the ledger knows about = what Suspense holds
    const meta = (await db.query<{ metadata: any }>(`SELECT metadata FROM transactions WHERE id = $1`, [staged])).rows[0].metadata;
    expect(meta).toMatchObject({ exactAmount: "1000.50", providerReference: "VFD-KOBO-1", unledgeredKobo: 50 });

    // eventual release: an operator moves the staged amount to the customer, exactly as the Suspense resolve does
    const release = await tx("transfer", 1000, { originalTransactionId: staged, reason: "suspense_resolve" });
    await db.query(`SELECT * FROM process_wallet_transfer($1, $2, $3, 1000, 'release')`, [suspense, customer, release]);
    expect(await bal(suspense)).toBe(0);
    expect(await bal(customer)).toBe(1000);
    expect((await bal(suspense)) + (await bal(customer))).toBe(await bal(mirror)); // conserved

    for (const id of [suspense, customer, mirror]) {
      const rows = (await db.query<{ entry_type: string; amount: number; previous_hash: string; entry_hash: string; balance_before: number; balance_after: number }>(
        `SELECT entry_type::text AS entry_type, amount, previous_hash, entry_hash, balance_before, balance_after FROM ledger_entries WHERE account_id = $1 ORDER BY created_at, id`, [id])).rows;
      const net = rows.reduce((n, r) => n + (r.entry_type === "credit" ? Number(r.amount) : -Number(r.amount)), 0);
      expect(await bal(id)).toBe(net);
      rows.forEach((r, i) => {
        expect(r.previous_hash).toBe(i === 0 ? "GENESIS" : rows[i - 1].entry_hash);
        if (i > 0) expect(Number(r.balance_before)).toBe(Number(rows[i - 1].balance_after));
      });
    }
  });

  it("the ledger functions themselves refuse a fractional amount only once the proposed guards are applied, which is why the webhook must never pass one", async () => {
    // Today (no guards) the function would round it; the webhook stops fractions before the ledger. See LEDGER_INTEGRITY_GUARDS_REVIEW.md.
    const a = await mk("suspense"); const t = await tx("suspense_credit", 1);
    const r = await db.query<{ balance_after: string }>(`SELECT * FROM process_ledger_credit($1, $2, 1000.5::numeric)`, [a, t]);
    expect(Number(r.rows[0].balance_after)).toBe(1000.5); // reports the unrounded figure while the stored bigint balance is rounded
    expect(await bal(a)).toBe(1001);                       // proves the silent rounding the webhook change avoids
  });
});
