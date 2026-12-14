import { describe, it, expect, beforeAll, afterAll } from "vitest";
import crypto from "crypto";
import express from "express";
import type { Server } from "http";
import type { AddressInfo } from "net";
import { v4 as uuidv4 } from "uuid";
import { supabase, createAuthClient } from "../../src/lib/supabase";
import { createTestUser } from "../helpers/testUser";
import { getUserAccount } from "../../src/lib/groupAccounts";
import { creditAccount } from "../../src/lib/ledger";
import { insertIdempotentTransaction } from "../../src/lib/idempotency";
import {
  issueDeviceChallenge, verifyDeviceProof, activateDevice, NEW_DEVICE_OUTFLOW_CAP, NewDeviceCapExceededError,
} from "../../src/lib/deviceBinding";
import { decodeSupabaseSessionId } from "../../src/lib/deviceTracking";
import { signDeviceProof } from "../../../src/lib/deviceProof";
import walletRouter from "../../src/routes/wallet";
import { signedHeaders } from "../helpers/deviceSigning";
import txAuthRouter from "../../src/routes/transactionAuth";
import { enrolTwoPins, authorisePayment, authHeader } from "../helpers/twoPin";

// The ₦20,000 new-device cap must hold under concurrency. enforceRules() only
// checks; the database trigger transactions_new_device_outflow_cap makes the
// check atomic with the pending-transaction insert (per-user advisory lock).
// These tests fire truly parallel inserts at real Supabase.

const PASSWORD = "TestPass123!";

function newPhoneKey(): string { return crypto.randomBytes(32).toString("hex"); }

async function activate(userId: string, key: string, opts: { allowReplacement: boolean; accessToken?: string }) {
  const { challenge } = issueDeviceChallenge();
  const proof = signDeviceProof(key, challenge, `test:${userId}`, { deviceType: "android", osVersion: "14" });
  const v = verifyDeviceProof(proof, `test:${userId}`);
  if (!v.ok) throw new Error(v.reason);
  return activateDevice({ userId, proof, fingerprint: v.fingerprint, allowReplacement: opts.allowReplacement, accessToken: opts.accessToken ?? null });
}

// A user whose bound device is a fresh REPLACEMENT (cap active), plus a live session on it.
async function restrictedUser(label: string) {
  const user = await createTestUser(`capatomic-${label}`);
  await activate(user.userId, newPhoneKey(), { allowReplacement: false });
  const { data } = await createAuthClient().auth.signInWithPassword({ email: user.email, password: PASSWORD });
  const accessToken = data.session!.access_token;
  expect(decodeSupabaseSessionId(accessToken)).toBeTruthy();
  const phoneKey = newPhoneKey();
  const replaced = await activate(user.userId, phoneKey, { allowReplacement: true, accessToken });
  expect(replaced.outcome).toBe("replaced");
  return { user, accessToken, phoneKey };
}

function txPayload(userId: string, type: string, amount: number, extra: Record<string, unknown> = {}) {
  return {
    id: uuidv4(),
    reference: `ZZT-CAP-${Date.now()}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`,
    transaction_type: type,
    status: "pending",
    total_amount: amount,
    currency: "NGN",
    initiated_by: userId,
    ...extra,
  };
}

async function externalTotal(userId: string): Promise<number> {
  const { data } = await supabase.from("transactions").select("total_amount").eq("initiated_by", userId)
    .in("transaction_type", ["withdrawal", "airtime", "data", "bill"]).in("status", ["pending", "success"]);
  return (data ?? []).reduce((s, t) => s + Number(t.total_amount), 0);
}

type Settled = PromiseSettledResult<{ isReplay: boolean }>;
const accepted = (r: Settled[]) => r.filter(x => x.status === "fulfilled" && !(x.value as { isReplay: boolean }).isReplay).length;
const rejectedByCap = (r: Settled[]) => r.filter(x => x.status === "rejected" && x.reason instanceof NewDeviceCapExceededError).length;
const otherFailures = (r: Settled[]) => r.filter(x => x.status === "rejected" && !(x.reason instanceof NewDeviceCapExceededError));

describe("New-device cap is atomic under concurrency (database trigger)", () => {
  it("8 parallel ₦8,000 withdrawals: exactly 2 are accepted, never more than the cap in total", async () => {
    const { user } = await restrictedUser("par8");
    const results = await Promise.allSettled(Array.from({ length: 8 }, () => insertIdempotentTransaction(txPayload(user.userId, "withdrawal", 8_000))));
    expect(otherFailures(results)).toHaveLength(0);
    expect(accepted(results)).toBe(2);
    expect(rejectedByCap(results)).toBe(6);
    expect(await externalTotal(user.userId)).toBe(16_000);
    expect(await externalTotal(user.userId)).toBeLessThanOrEqual(NEW_DEVICE_OUTFLOW_CAP);
  });

  it("boundary: 5 parallel ₦5,000 fill exactly ₦20,000 (4 accepted, 1 rejected); ₦1 more is refused; a released (failed) payment frees its share", async () => {
    const { user } = await restrictedUser("boundary");
    const results = await Promise.allSettled(Array.from({ length: 5 }, () => insertIdempotentTransaction(txPayload(user.userId, "airtime", 5_000))));
    expect(accepted(results)).toBe(4);
    expect(rejectedByCap(results)).toBe(1);
    expect(await externalTotal(user.userId)).toBe(NEW_DEVICE_OUTFLOW_CAP);

    await expect(insertIdempotentTransaction(txPayload(user.userId, "bill", 1))).rejects.toBeInstanceOf(NewDeviceCapExceededError);

    const first = results.find(r => r.status === "fulfilled") as PromiseFulfilledResult<{ transaction: { transactionId: string } }>;
    await supabase.from("transactions").update({ status: "failed" }).eq("id", first.value.transaction.transactionId);
    await expect(insertIdempotentTransaction(txPayload(user.userId, "bill", 5_000))).resolves.toMatchObject({ isReplay: false });
    expect(await externalTotal(user.userId)).toBe(NEW_DEVICE_OUTFLOW_CAP);
  });

  it("withdrawal, airtime, data and bill share ONE allowance", async () => {
    const { user } = await restrictedUser("mixed");
    const results = await Promise.allSettled(
      ["withdrawal", "airtime", "data", "bill"].map(type => insertIdempotentTransaction(txPayload(user.userId, type, 7_000))),
    );
    expect(accepted(results)).toBe(2);
    expect(rejectedByCap(results)).toBe(2);
    expect(await externalTotal(user.userId)).toBe(14_000);
  });

  it("group contributions are never counted or blocked, in parallel or otherwise; CHiUBA-to-CHiUBA transfers ARE capped and share the same budget (approved policy 2026-11-08)", async () => {
    const { user } = await restrictedUser("internal");
    // Contributions: NOT restricted (customers must be able to meet group commitments). Six in parallel, all accepted, none consuming the allowance.
    const contributions = await Promise.allSettled(Array.from({ length: 6 }, () => insertIdempotentTransaction(txPayload(user.userId, "contribution", 30_000))));
    expect(accepted(contributions)).toBe(6);
    // Transfers: capped and sharing the SAME budget. A single transfer above the cap is refused at the database, in parallel too.
    const transfers = await Promise.allSettled(Array.from({ length: 3 }, () => insertIdempotentTransaction(txPayload(user.userId, "transfer", 30_000))));
    expect(accepted(transfers)).toBe(0);
    // The contributions consumed none of the allowance: a full ₦20,000 external payment still fits (and then the shared budget is spent, so a ₦1 transfer is refused).
    await expect(insertIdempotentTransaction(txPayload(user.userId, "withdrawal", NEW_DEVICE_OUTFLOW_CAP))).resolves.toMatchObject({ isReplay: false });
    await expect(insertIdempotentTransaction(txPayload(user.userId, "transfer", 1))).rejects.toThrow();
  });

  it("duplicate requests and retries never double-count (same idempotency key)", async () => {
    const { user } = await restrictedUser("idem");
    const keyA = `cap-idem-A-${uuidv4()}`;
    const keyB = `cap-idem-B-${uuidv4()}`;

    // 5 identical concurrent requests for ₦15,000: one row; the rest are graceful replays — NOT cap errors.
    const dupes = await Promise.allSettled(Array.from({ length: 5 }, () => insertIdempotentTransaction(txPayload(user.userId, "withdrawal", 15_000, { idempotency_key: keyA }))));
    expect(otherFailures(dupes)).toHaveLength(0);
    expect(rejectedByCap(dupes)).toBe(0);
    expect(accepted(dupes)).toBe(1);
    expect(await externalTotal(user.userId)).toBe(15_000);

    // A different request uses the rest of the allowance.
    await expect(insertIdempotentTransaction(txPayload(user.userId, "withdrawal", 5_000, { idempotency_key: keyB }))).resolves.toMatchObject({ isReplay: false });
    expect(await externalTotal(user.userId)).toBe(NEW_DEVICE_OUTFLOW_CAP);

    // Allowance is now fully used. A RETRY of either key is still a replay, never "cap exceeded", never a second row.
    for (const key of [keyA, keyB]) {
      const retry = await insertIdempotentTransaction(txPayload(user.userId, "withdrawal", key === keyA ? 15_000 : 5_000, { idempotency_key: key }));
      expect(retry.isReplay).toBe(true);
    }
    expect(await externalTotal(user.userId)).toBe(NEW_DEVICE_OUTFLOW_CAP);

    // …while a genuinely new request is refused.
    await expect(insertIdempotentTransaction(txPayload(user.userId, "withdrawal", 1, { idempotency_key: `cap-idem-C-${uuidv4()}` }))).rejects.toBeInstanceOf(NewDeviceCapExceededError);
  });

  it("no cap without a replacement: first-binding users are untouched, even in parallel", async () => {
    const user = await createTestUser("capatomic-firstbind");
    await activate(user.userId, newPhoneKey(), { allowReplacement: false });
    const results = await Promise.allSettled(Array.from({ length: 10 }, () => insertIdempotentTransaction(txPayload(user.userId, "withdrawal", 8_000))));
    expect(accepted(results)).toBe(10);
  });

  it("the 24-hour window is honoured at the database: capped at 23h59m, uncapped after 24h01m", async () => {
    const { user } = await restrictedUser("window");
    const setActivated = (ms: number) => supabase.from("devices").update({ activated_at: new Date(Date.now() - ms).toISOString() }).eq("user_id", user.userId).eq("is_bound", true);

    await setActivated(23 * 3_600_000 + 59 * 60_000);
    await expect(insertIdempotentTransaction(txPayload(user.userId, "withdrawal", NEW_DEVICE_OUTFLOW_CAP + 1))).rejects.toBeInstanceOf(NewDeviceCapExceededError);

    await setActivated(24 * 3_600_000 + 60_000);
    await expect(insertIdempotentTransaction(txPayload(user.userId, "withdrawal", NEW_DEVICE_OUTFLOW_CAP + 1))).resolves.toMatchObject({ isReplay: false });
  });
});

describe("New-device cap through the real withdraw route (4 simultaneous requests)", () => {
  let server: Server;
  let base = "";
  beforeAll(async () => {
    const app = express();
    // Same raw-body capture as index.ts — request signatures cover the exact bytes.
    app.use(express.json({ verify: (req, _res, buf) => { (req as unknown as { rawBody?: Buffer }).rawBody = Buffer.from(buf); } }));
    app.use("/wallet", walletRouter);
    app.use("/auth/tx-auth", txAuthRouter);
    await new Promise<void>(resolve => { server = app.listen(0, () => resolve()); });
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => { await new Promise<void>(resolve => server.close(() => resolve())); });

  it("only ₦12,000 of 4 simultaneous ₦12,000 withdrawals goes through; the rest get a clear 403 and nothing else is created", async () => {
    const { user, accessToken, phoneKey } = await restrictedUser("route");
    const account = await getUserAccount(user.userId);
    const funding = (await insertIdempotentTransaction({ transaction_type: "deposit", total_amount: 100_000, status: "success", metadata: {} })).transaction.transactionId;
    await creditAccount({ accountId: account!.id, transactionId: funding, amount: 100_000, referenceType: "deposit" });

    // Both PINs are enrolled and the session unlocked; each of the four payments gets its OWN per-payment approval (Transaction PIN, device-signed) BEFORE the four requests are fired together.
    await enrolTwoPins(user.userId, accessToken);
    const prepared: Array<{ body: string; authId: string }> = [];
    for (let i = 0; i < 4; i++) {
      const payload = { bankCode: "058", bankAccountNumber: "0123456789", amount: 12_000, idempotencyKey: uuidv4() };
      prepared.push({ body: JSON.stringify(payload), authId: await authorisePayment(base, { token: accessToken, key: phoneKey }, "withdraw", payload) });
    }
    const attempts = await Promise.all(prepared.map(({ body, authId }) =>
      fetch(`${base}/wallet/withdraw`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${accessToken}`, ...signedHeaders(phoneKey, "POST", "/wallet/withdraw", body), ...authHeader(authId) },
        body,
      }).then(async r => ({ status: r.status, body: await r.json() as { code?: string; error?: string } }))
    ));

    const ok = attempts.filter(a => a.status < 300);
    const refused = attempts.filter(a => a.status === 403);
    expect(ok, JSON.stringify(attempts)).toHaveLength(1);
    expect(refused).toHaveLength(3);
    for (const r of refused) expect(r.body.code === "NEW_DEVICE_CAP_EXCEEDED" || /new device/i.test(r.body.error ?? "")).toBe(true);

    expect(await externalTotal(user.userId)).toBe(12_000);
    const { data: rows } = await supabase.from("transactions").select("status").eq("initiated_by", user.userId).eq("transaction_type", "withdrawal");
    expect(rows).toHaveLength(1);
  });
});
