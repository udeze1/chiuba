import { describe, it, expect, beforeAll, afterAll } from "vitest";
import express from "express";
import type { Server } from "http";
import type { AddressInfo } from "net";
import { v4 as uuidv4 } from "uuid";
import { supabase, createAuthClient } from "../../src/lib/supabase";
import { createTestUser } from "../helpers/testUser";
import { getUserAccount } from "../../src/lib/groupAccounts";
import { creditAccount } from "../../src/lib/ledger";
import { insertIdempotentTransaction } from "../../src/lib/idempotency";
import { enforceRules, ENFORCEMENT_RULES } from "../../src/lib/rules";
import walletRouter from "../../src/routes/wallet";
import txAuthRouter from "../../src/routes/transactionAuth";
import crypto from "crypto";
import { issueDeviceChallenge, verifyDeviceProof, activateDevice } from "../../src/lib/deviceBinding";
import { signDeviceProof } from "../../../src/lib/deviceProof";
import { signedHeaders } from "../helpers/deviceSigning";
import { enrolTwoPins, authorisePayment, authHeader } from "../helpers/twoPin";

// The CBN tier daily limit (Tier 1 = ₦50,000) must count successful external
// withdrawals. The stored transaction_type is "withdrawal"; getDailyOutflow()
// used to query "withdraw", which matched nothing, so withdrawals were never
// counted. Real Supabase, and the "real stored type" case drives the real
// POST /wallet/withdraw route so the type comes from production code, not from
// the test's own assumption.

const TIER1_DAILY = 50_000;

async function insertTx(userId: string, type: string, status: string, amount: number, createdAt?: string) {
  const { error } = await supabase.from("transactions").insert({
    id: uuidv4(),
    reference: `ZZT-DLW-${Date.now()}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`,
    transaction_type: type,
    status,
    total_amount: amount,
    currency: "NGN",
    initiated_by: userId,
    ...(createdAt ? { created_at: createdAt } : {}),
  });
  if (error) throw new Error(`insertTx failed: ${error.message}`);
}

async function withdrawAllowed(userId: string, amount: number) {
  return enforceRules(userId, "withdraw", { amount });
}

describe("Tier daily limit counts successful withdrawals", () => {
  let server: Server;
  let base = "";

  beforeAll(async () => {
    const app = express();
    // The device signature covers the EXACT request bytes, so the raw body is captured as index.ts does.
    app.use(express.json({ verify: (req, _res, buf) => { (req as unknown as { rawBody?: Buffer }).rawBody = Buffer.from(buf); } }));
    app.use("/wallet", walletRouter);
    app.use("/auth/tx-auth", txAuthRouter);
    await new Promise<void>(resolve => { server = app.listen(0, () => resolve()); });
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    await new Promise<void>(resolve => server.close(() => resolve()));
  });

  it("a REAL withdrawal through POST /wallet/withdraw is stored as 'withdrawal', counted exactly once, and the limit boundary holds", async () => {
    const user = await createTestUser("dlw-real");
    const account = await getUserAccount(user.userId);
    const funding = (await insertIdempotentTransaction({ transaction_type: "deposit", total_amount: 100_000, status: "success", metadata: {} })).transaction.transactionId;
    await creditAccount({ accountId: account!.id, transactionId: funding, amount: 100_000, referenceType: "deposit" });

    const { data: auth } = await createAuthClient().auth.signInWithPassword({ email: user.email, password: "TestPass123!" });
    // The customer's phone is bound, both PINs are enrolled (Login PIN for the session, Transaction PIN for payments), and this payment is authorised with its own per-payment approval.
    const token = auth.session!.access_token; const key = crypto.randomBytes(32).toString("hex");
    const proof = signDeviceProof(key, issueDeviceChallenge().challenge, `test:${user.userId}`, { deviceType: "ios", osVersion: "17" });
    const verified = verifyDeviceProof(proof, `test:${user.userId}`); if (!verified.ok) throw new Error(verified.reason);
    await activateDevice({ userId: user.userId, proof, fingerprint: verified.fingerprint, allowReplacement: false, accessToken: token });
    await enrolTwoPins(user.userId, token);
    const withdrawBody = { bankCode: "058", bankAccountNumber: "0123456789", amount: 30_000, idempotencyKey: uuidv4() };
    const text = JSON.stringify(withdrawBody);
    const authId = await authorisePayment(base, { token, key }, "withdraw", withdrawBody);
    const res = await fetch(`${base}/wallet/withdraw`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, ...signedHeaders(key, "POST", "/wallet/withdraw", text), ...authHeader(authId) },
      body: text,
    });
    const body = await res.json();
    expect(res.status, JSON.stringify(body)).toBeLessThan(300);

    const { data: rows } = await supabase.from("transactions").select("transaction_type, status, total_amount").eq("initiated_by", user.userId).eq("transaction_type", "withdrawal");
    expect(rows).toHaveLength(1);                       // one withdrawal row (fees/reversals are separate types)
    expect(rows![0]).toMatchObject({ transaction_type: "withdrawal", status: "success", total_amount: 30_000 });

    // ₦30,000 counted ONCE: exactly ₦20,000 more fits (boundary), ₦20,001 does not.
    expect((await withdrawAllowed(user.userId, 20_000)).allowed).toBe(true);
    const over = await withdrawAllowed(user.userId, 20_001);
    expect(over.allowed).toBe(false);
    expect(over.ruleId).toBe(ENFORCEMENT_RULES.CBN_TIER1_DAILY_LIMIT);
  });

  it("boundary: a ₦50,000 success leaves nothing; ₦49,999 leaves exactly ₦1", async () => {
    const full = await createTestUser("dlw-full");
    await insertTx(full.userId, "withdrawal", "success", TIER1_DAILY);
    expect((await withdrawAllowed(full.userId, 1)).allowed).toBe(false);

    const almost = await createTestUser("dlw-almost");
    await insertTx(almost.userId, "withdrawal", "success", TIER1_DAILY - 1);
    expect((await withdrawAllowed(almost.userId, 1)).allowed).toBe(true);
    expect((await withdrawAllowed(almost.userId, 2)).allowed).toBe(false);
  });

  it("withdrawals share the one daily pot with the other counted outflow types (not a separate allowance)", async () => {
    const user = await createTestUser("dlw-shared");
    await insertTx(user.userId, "transfer", "success", 20_000);
    await insertTx(user.userId, "withdrawal", "success", 29_999);
    expect((await withdrawAllowed(user.userId, 1)).allowed).toBe(true);
    expect((await withdrawAllowed(user.userId, 2)).allowed).toBe(false);
  });

  it("existing business rules preserved: only SUCCESS counts (pending/failed/reversed withdrawals do not)", async () => {
    const user = await createTestUser("dlw-status");
    await insertTx(user.userId, "withdrawal", "pending", 40_000);
    await insertTx(user.userId, "withdrawal", "failed", 40_000);
    await insertTx(user.userId, "withdrawal", "reversed", 40_000);
    expect((await withdrawAllowed(user.userId, TIER1_DAILY)).allowed).toBe(true);
  });

  it("unrelated transaction types never count (deposit, fee, reversal, refund, reward)", async () => {
    const user = await createTestUser("dlw-unrelated");
    for (const type of ["deposit", "fee", "reversal", "refund", "reward"]) {
      await insertTx(user.userId, type, "success", 40_000);
    }
    expect((await withdrawAllowed(user.userId, TIER1_DAILY)).allowed).toBe(true);
  });

  it("only today's withdrawals count (a successful one from two days ago does not)", async () => {
    const user = await createTestUser("dlw-yesterday");
    await insertTx(user.userId, "withdrawal", "success", 45_000, new Date(Date.now() - 48 * 3_600_000).toISOString());
    expect((await withdrawAllowed(user.userId, TIER1_DAILY)).allowed).toBe(true);
  });
});
