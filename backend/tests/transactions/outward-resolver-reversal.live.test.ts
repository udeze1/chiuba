import { describe, it, expect, vi, afterEach, beforeAll, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import os from "node:os";
import path from "node:path";

// DAY 81: the outward-payment RESOLVER'S reversal (lib/outwardPayments.ts reverseFailed) against the REAL resolver and real PostgreSQL (the disposable database opfund_verify_v; refused anywhere else).
// The suspected gaps (Day 80 source reading): the resolver inserts its own pending reversal row, calls creditAccount directly and never uses the shared atomic reversal function, so (1) a reversal already posted through ANOTHER key family is
// invisible to it (double credit), (2) it credits an account taken from metadata without validating the owner, (3) it does not require a customer debit, (4) it takes no lock on the original. This suite asserts the SAFE behaviour and was run
// first against the unchanged resolver (gaps reproduced) and then against the corrected one. E5 (20261126120000) is installed for the run when the disposable database does not have it (as Chiuba-dev does), and removed again afterwards.
// Fixtures are real rows on the DISPOSABLE database only (API-driven tests cannot roll back); Chiuba-dev is never touched.
const LOCAL = /^http:\/\/127\.0\.0\.1/.test(process.env.SUPABASE_URL ?? "") && process.env.TWOPIN_LIVE === "1";
const d = describe.skipIf(!LOCAL);
process.env.VFD_MOCK_MODE = "true"; process.env.OTP_MOCK_MODE = "true"; process.env.NODE_ENV = "test";

import { createTestUser } from "../helpers/testUser";
import { creditAccount, debitAccount } from "../../src/lib/ledger";
import { getUserAccount } from "../../src/lib/groupAccounts";
import { resolveOutwardPayment } from "../../src/lib/outwardPayments";
import { insertIdempotentTransaction } from "../../src/lib/idempotency";
import { testDb } from "../helpers/targetDb";

const PSQL = path.join(os.homedir(), "chiuba-tools", "pgsql", "bin", "psql.exe");
const ARGS = (q: string) => ["-h", "127.0.0.1", "-p", "5432", "-U", "postgres", "-d", testDb(), "-At", "-v", "ON_ERROR_STOP=1", "-v", "VERBOSITY=verbose", "-c", q];
const sql = (q: string): string => execFileSync(PSQL, ARGS(q), { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).replace(/\r/g, "").trim();
const code = (q: string): string => { try { sql(q); return "OK"; } catch (e) { const m = /ERROR:\s+([0-9A-Z]{5}):/.exec(String((e as { stderr?: unknown }).stderr ?? e)); return m ? m[1] : "ERR"; } };
const runPsql = (q: string) => new Promise<{ code: number | null; out: string }>((resolve) => { const c = spawn(PSQL, ARGS(q), { stdio: ["ignore", "pipe", "pipe"] }); let out = ""; c.stdout.on("data", (x) => (out += x)); c.stderr.on("data", (x) => (out += x)); c.on("close", (cd) => resolve({ code: cd, out })); });
const E5_UP = path.resolve(__dirname, "../../../supabase/proposed/20261126120000_atomic_reversal_original_validation.sql");
const E5_DOWN = path.resolve(__dirname, "../../../supabase/proposed/20261126120000_atomic_reversal_original_validation.down.sql");
const psqlFile = (f: string) => execFileSync(PSQL, ["-h", "127.0.0.1", "-p", "5432", "-U", "postgres", "-d", testDb(), "-q", "-v", "ON_ERROR_STOP=1", "-f", f], { encoding: "utf8" });
const hasE5 = () => Number(sql("select count(*) from pg_proc where proname='_atomic_validate_original' and pronamespace='public'::regnamespace")) === 1;
let e5Here = false;
beforeAll(() => { if (LOCAL && !hasE5() && !process.env.E5_SKIP_INSTALL) { psqlFile(E5_UP); e5Here = true; } });
afterAll(() => { if (e5Here) psqlFile(E5_DOWN); });
afterEach(() => { vi.restoreAllMocks(); vi.spyOn(console, "error").mockImplementation(() => undefined); });

const AMOUNT = 1000;
type W = { user: string; acct: string; tx: string; start: number };
const bal = (a: string) => Number(sql(`select balance from accounts where id='${a}'`));
const status = (id: string) => sql(`select status from transactions where id='${id}'`);
const credits = (orig: string) => Number(sql(`select count(*) from ledger_entries where reference_id='${orig}' and reference_type='reversal' and entry_type='credit'`));
const revRows = (orig: string) => Number(sql(`select count(*) from transactions where transaction_type='reversal' and metadata->>'originalTransactionId'='${orig}'`));
const revSuccessNoEntries = (orig: string) => Number(sql(`select count(*) from transactions t where transaction_type='reversal' and status='success' and metadata->>'originalTransactionId'='${orig}' and not exists (select 1 from ledger_entries l where l.transaction_id=t.id)`));
const clearClaim = (tx: string) => sql(`update transactions set metadata = metadata - 'resolutionClaimedAt' where id='${tx}'`);

/** a customer with money and an outward original in the state the resolver acts on: pending, provider outcome UNKNOWN, optionally with its REAL ledger debit */
async function original(o: { type?: string; debited?: boolean; status?: string; accountMeta?: string; outcome?: string } = {}): Promise<W> {
  const u = await createTestUser(`rv-${randomUUID().slice(0, 6)}`); const acct = (await getUserAccount(u.userId))!;
  const fund = (await insertIdempotentTransaction({ transaction_type: "deposit", total_amount: 10_000, status: "success", metadata: {} })).transaction.transactionId;
  await creditAccount({ accountId: acct.id, transactionId: fund, amount: 10_000, referenceType: "deposit" });
  const tx = randomUUID(); const type = o.type ?? "withdrawal"; const debited = o.debited ?? true;
  const meta = { account_id: o.accountMeta ?? acct.id, narration: "resolver test", ...(o.outcome === "none" ? {} : { providerOutcome: "unknown", providerOutcomeUnknownSince: new Date().toISOString(), providerReference: `PR-${tx.slice(0, 8)}` }) };
  sql(`insert into transactions (id, reference, transaction_type, status, total_amount, currency, initiated_by, metadata) values ('${tx}', 'RV-${tx.slice(0, 8)}', '${type}', 'pending', ${AMOUNT}, 'NGN', '${u.userId}', '${JSON.stringify(meta)}'::jsonb)`);
  if (debited) await debitAccount({ accountId: acct.id, transactionId: tx, amount: AMOUNT, description: "outward payment", referenceType: type === "withdrawal" ? "withdrawal" : "transaction" });
  if (o.status && o.status !== "pending") sql(`update transactions set status='${o.status}' where id='${tx}'`);
  return { user: u.userId, acct: acct.id, tx, start: bal(acct.id) };
}
const resolve = (w: W, verdict: "failed" | "success" = "failed") => resolveOutwardPayment({ transactionId: w.tx, verdict, source: "ops", actorId: null });
const reverseViaAtomic = (w: W, key: string) => `select outcome from public.post_reversal_credit('${w.acct}'::uuid, '${w.user}'::uuid, ${AMOUNT}, '${key}', '${w.tx}'::uuid, 'other path', jsonb_build_object('originalTransactionId', '${w.tx}'))`;
async function injected<T>(table: string, when: string, event: "insert" | "update", run: () => Promise<T>): Promise<T> {
  const n = `zz_inject_${randomUUID().slice(0, 8)}`;
  sql(`create function public.${n}() returns trigger language plpgsql as $f$ begin raise exception 'injected failure (${n})' using errcode = 'P0001'; end $f$; create trigger ${n} before ${event} on public.${table} for each row when (${when}) execute function public.${n}();`);
  try { return await run(); } finally { sql(`drop trigger if exists ${n} on public.${table}; drop function if exists public.${n}();`); }
}

d("resolver reversal: normal behaviour is preserved", () => {
  it.each(["withdrawal", "airtime", "data", "bill"])("a confirmed failure of a debited %s is reversed exactly once: one credit, one successful reversal row WITH its ledger entry, original reversed; later resolvers do nothing", async (type) => {
    const w = await original({ type }); const start = bal(w.acct);
    expect(await resolve(w)).toEqual({ result: "reversed" });
    expect(bal(w.acct)).toBe(start + AMOUNT); expect(credits(w.tx)).toBe(1); expect(revRows(w.tx)).toBe(1); expect(revSuccessNoEntries(w.tx)).toBe(0); expect(status(w.tx)).toBe("reversed");
    expect(sql(`select status from transactions where metadata->>'originalTransactionId'='${w.tx}' and transaction_type='reversal'`)).toBe("success");
    expect(await resolve(w)).toMatchObject({ result: "already_resolved" }); expect(bal(w.acct)).toBe(start + AMOUNT); expect(credits(w.tx)).toBe(1);
  });
});

d("resolver reversal: the gaps the atomic function closes", () => {
  it("DUPLICATE ACROSS KEY FAMILIES: a reversal already posted through the recovery key is found: the customer is credited ONCE and the original is closed", async () => {
    const w = await original(); const start = bal(w.acct);
    expect(code(reverseViaAtomic(w, `recovery-reversal-${w.tx}`))).toBe("OK"); expect(bal(w.acct)).toBe(start + AMOUNT);
    const r = await resolve(w);
    expect(r).toEqual({ result: "reversed" }); expect(bal(w.acct)).toBe(start + AMOUNT); expect(credits(w.tx)).toBe(1); expect(status(w.tx)).toBe("reversed");
  });
  it("NO CUSTOMER DEBIT: an unknown-outcome original that was never debited gets NO credit from nothing and is not marked reversed", async () => {
    const w = await original({ debited: false }); const start = bal(w.acct);
    await resolve(w).catch(() => undefined);
    expect(bal(w.acct)).toBe(start); expect(credits(w.tx)).toBe(0); expect(status(w.tx)).toBe("pending"); expect(revSuccessNoEntries(w.tx)).toBe(0);
  });
  it("WRONG ACCOUNT: a metadata account_id that belongs to ANOTHER customer is never credited", async () => {
    const other = await createTestUser(`rv-o-${randomUUID().slice(0, 6)}`); const otherAcct = (await getUserAccount(other.userId))!; const otherStart = bal(otherAcct.id);
    const w = await original({ accountMeta: otherAcct.id }); const start = bal(w.acct);
    await resolve(w).catch(() => undefined);
    expect(bal(otherAcct.id)).toBe(otherStart); expect(bal(w.acct)).toBe(start); expect(credits(w.tx)).toBe(0); expect(status(w.tx)).toBe("pending");
  });
  it("a refused reversal is recorded on the original (code CG042) and is NOT marked reversed: it stays pending and unknown; the manual-review hold flag is NOT set (that flag would make the held-withdrawal release route treat a debited payment as a hold)", async () => {
    const w = await original({ debited: false });
    await resolve(w).catch(() => undefined);
    expect(sql(`select coalesce(metadata->'reversalRefused'->>'code','') || '|' || (metadata->>'providerOutcome') || '|' || coalesce(metadata->>'requiresManualReview','unset') from transactions where id='${w.tx}'`)).toBe("CG042|unknown|unset");
  });
  it("GUARDS THAT ALREADY HELD: a non-outward type, a successful original and a held withdrawal (no unknown outcome) get no credit", async () => {
    const t = await original({ type: "transfer" }); const s = await original({ status: "success" }); const h = await original({ debited: false, outcome: "none" });
    const before = [bal(t.acct), bal(s.acct), bal(h.acct)];
    expect(await resolve(t)).toMatchObject({ result: "not_applicable" }); expect(await resolve(s)).toMatchObject({ result: "already_resolved" }); expect(await resolve(h)).toMatchObject({ result: "not_applicable" });
    expect([bal(t.acct), bal(s.acct), bal(h.acct)]).toEqual(before); expect(credits(t.tx) + credits(s.tx) + credits(h.tx)).toBe(0);
  });
});

d("resolver reversal: retries, partial completion, duplicate runs and races", () => {
  it("RETRY AFTER A FAILURE BEFORE THE LEDGER POSTING: nothing was credited, the original is still pending; the retry reverses exactly once", async () => {
    const w = await original(); const start = bal(w.acct);
    await injected("ledger_entries", `NEW.account_id = '${w.acct}'::uuid AND NEW.entry_type = 'credit'`, "insert", async () => { await expect(resolve(w)).rejects.toBeDefined(); });
    expect(bal(w.acct)).toBe(start); expect(credits(w.tx)).toBe(0); expect(status(w.tx)).toBe("pending"); expect(revSuccessNoEntries(w.tx)).toBe(0);
    clearClaim(w.tx);
    expect(await resolve(w)).toEqual({ result: "reversed" }); expect(bal(w.acct)).toBe(start + AMOUNT); expect(credits(w.tx)).toBe(1); expect(status(w.tx)).toBe("reversed");
  });
  it("RETRY AFTER A FAILURE AFTER THE LEDGER POSTING (the original cannot be closed): the credit stands, a retry posts NO second credit and closes the original", async () => {
    const w = await original(); const start = bal(w.acct);
    await injected("transactions", `NEW.id = '${w.tx}'::uuid AND NEW.status = 'reversed'`, "update", async () => { await expect(resolve(w)).rejects.toBeDefined(); });
    expect(bal(w.acct)).toBe(start + AMOUNT); expect(credits(w.tx)).toBe(1); expect(status(w.tx)).toBe("pending"); expect(revSuccessNoEntries(w.tx)).toBe(0);
    clearClaim(w.tx);
    expect(await resolve(w)).toEqual({ result: "reversed" }); expect(bal(w.acct)).toBe(start + AMOUNT); expect(credits(w.tx)).toBe(1); expect(status(w.tx)).toBe("reversed");
  });
  it("LEGACY HALF-DONE ROWS written by the old resolver complete once: (a) a pending reversal row with no ledger entry, (b) a pending reversal row WITH its credit", async () => {
    const a = await original(); const startA = bal(a.acct);
    sql(`insert into transactions (id, reference, transaction_type, status, total_amount, currency, initiated_by, idempotency_key, metadata) values (gen_random_uuid(), 'REV-LEG-A-${a.tx.slice(0, 6)}', 'reversal', 'pending', ${AMOUNT}, 'NGN', '${a.user}', 'outward-reversal-${a.tx}', jsonb_build_object('originalTransactionId','${a.tx}','reason','provider_failure_confirmed','resolvedBy','poller'))`);
    expect(await resolve(a)).toEqual({ result: "reversed" }); expect(bal(a.acct)).toBe(startA + AMOUNT); expect(credits(a.tx)).toBe(1); expect(revRows(a.tx)).toBe(1); expect(status(a.tx)).toBe("reversed");
    const b = await original(); const startB = bal(b.acct); const rid = randomUUID();
    sql(`insert into transactions (id, reference, transaction_type, status, total_amount, currency, initiated_by, idempotency_key, metadata) values ('${rid}', 'REV-LEG-B-${b.tx.slice(0, 6)}', 'reversal', 'pending', ${AMOUNT}, 'NGN', '${b.user}', 'outward-reversal-${b.tx}', jsonb_build_object('originalTransactionId','${b.tx}','reason','provider_failure_confirmed','resolvedBy','poller'))`);
    sql(`select 1 from process_ledger_credit('${b.acct}'::uuid, '${rid}'::uuid, ${AMOUNT}, 'legacy credit', '${b.tx}'::uuid, 'reversal')`);
    expect(await resolve(b)).toEqual({ result: "reversed" }); expect(bal(b.acct)).toBe(startB + AMOUNT); expect(credits(b.tx)).toBe(1); expect(revRows(b.tx)).toBe(1); expect(revSuccessNoEntries(b.tx)).toBe(0); expect(status(b.tx)).toBe("reversed");
  });
  it("DUPLICATE SCHEDULER EXECUTION: two resolvers at the same moment: exactly one reverses, the other is busy or already resolved; one credit", async () => {
    const w = await original(); const start = bal(w.acct);
    const rs = await Promise.all([resolve(w).catch((e) => ({ result: "error", detail: String(e) })), resolve(w).catch((e) => ({ result: "error", detail: String(e) }))]);
    expect(rs.filter((r) => r.result === "reversed")).toHaveLength(1); expect(rs.some((r) => r.result === "error")).toBe(false);
    expect(bal(w.acct)).toBe(start + AMOUNT); expect(credits(w.tx)).toBe(1); expect(status(w.tx)).toBe("reversed");
  });
  it("RACE WITH THE SHARED REVERSAL FUNCTION: the resolver and a recovery-key reversal at the same moment (three originals): the customer is credited exactly once each time", async () => {
    for (let i = 0; i < 3; i++) {
      const w = await original(); const start = bal(w.acct);
      const [a, b] = await Promise.all([resolve(w).then(() => "ok", () => "refused"), runPsql(reverseViaAtomic(w, `recovery-reversal-${w.tx}`))]);
      expect(bal(w.acct), `round ${i}: ${a} / ${b.out.slice(0, 120)}`).toBe(start + AMOUNT); expect(credits(w.tx)).toBe(1); expect(sql(`select count(*) from transactions where metadata->>'originalTransactionId'='${w.tx}' and transaction_type='reversal' and status='success' and exists (select 1 from ledger_entries l where l.transaction_id=transactions.id)`)).toBe("1");
    }
  });
});
