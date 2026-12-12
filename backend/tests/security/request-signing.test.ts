import { describe, it, expect, vi, beforeAll, afterAll, afterEach } from "vitest";
import crypto from "crypto";
import express from "express";
import type { Server } from "http";
import type { AddressInfo } from "net";
import { v4 as uuidv4 } from "uuid";
import { supabase, createAuthClient } from "../../src/lib/supabase";
import { createTestUser } from "../helpers/testUser";
import { signedHeaders } from "../helpers/deviceSigning";
import { getUserAccount } from "../../src/lib/groupAccounts";
import { creditAccount } from "../../src/lib/ledger";
import { insertIdempotentTransaction } from "../../src/lib/idempotency";
import { issueDeviceChallenge, verifyDeviceProof, activateDevice } from "../../src/lib/deviceBinding";
import { requireBoundDevice } from "../../src/middleware/requireBoundDevice";
import { requireDeviceSignature } from "../../src/middleware/requireDeviceSignature";
import { signDeviceProof } from "../../../src/lib/deviceProof";
import { requiresDeviceSignature } from "../../../src/lib/requestSigningPolicy";
import walletRouter from "../../src/routes/wallet";
import utilitiesRouter from "../../src/routes/utilities";
import groupsRouter from "../../src/routes/groups";
import authRouter from "../../src/routes/auth";
import txAuthRouter from "../../src/routes/transactionAuth";
import { enrolTwoPins, authorisePayment, authHeader } from "../helpers/twoPin";

// Per-request device signing + replay protection, against real Supabase and the
// real routers. "A phone" is a P-256 key; requests are signed with the app's
// real signer (src/lib/deviceProof.ts) exactly as src/lib/deviceKey.ts does.
// The point: a stolen bearer token ALONE cannot move money for a bound user.

const PASSWORD = "TestPass123!";
function newKey(): string { return crypto.randomBytes(32).toString("hex"); }

async function bind(userId: string, key: string, allowReplacement: boolean, accessToken?: string) {
  const proof = signDeviceProof(key, issueDeviceChallenge().challenge, `test:${userId}`, { deviceType: "ios", osVersion: "17" });
  const v = verifyDeviceProof(proof, `test:${userId}`);
  if (!v.ok) throw new Error(v.reason);
  return activateDevice({ userId, proof, fingerprint: v.fingerprint, allowReplacement, accessToken: accessToken ?? null });
}

async function login(email: string): Promise<string> {
  const { data, error } = await createAuthClient().auth.signInWithPassword({ email, password: PASSWORD });
  if (error || !data.session) throw new Error(`login failed: ${error?.message}`);
  return data.session.access_token;
}

async function fund(userId: string, amount: number) {
  const account = await getUserAccount(userId);
  const tx = (await insertIdempotentTransaction({ transaction_type: "deposit", total_amount: amount, status: "success", metadata: {} })).transaction.transactionId;
  await creditAccount({ accountId: account!.id, transactionId: tx, amount, referenceType: "deposit" });
  return account!.id;
}

// A user bound to one phone, with a live session recorded against it, and a funded wallet.
async function boundUser(label: string) {
  const user = await createTestUser(`reqsign-${label}`);
  const accountId = await fund(user.userId, 100_000);
  const token = await login(user.email);
  const key = newKey();
  const bound = await bind(user.userId, key, false, token);
  expect(bound.outcome).toBe("bound_first");
  await enrolTwoPins(user.userId, token);   // Login PIN + Transaction PIN (separate), session unlocked: the PIN gate precedes the signature gate, so without this no request reaches it
  return { user, token, key, accountId };
}

let authBase = "";
async function approval(token: string, key: string, body: string): Promise<Record<string, string>> {
  // per-payment approval with the Transaction PIN (device-signed); the money route consumes it
  return authHeader(await authorisePayment(authBase, { token, key }, "withdraw", JSON.parse(body)));
}

async function withdrawalCount(userId: string): Promise<number> {
  const { count } = await supabase.from("transactions").select("id", { count: "exact", head: true }).eq("initiated_by", userId).eq("transaction_type", "withdrawal");
  return count ?? 0;
}
async function balance(accountId: string): Promise<number> {
  const { data } = await supabase.from("accounts").select("balance").eq("id", accountId).single();
  return Number(data!.balance);
}

const withdrawBody = (extra: Record<string, unknown> = {}) =>
  JSON.stringify({ bankCode: "058", bankAccountNumber: "0123456789", amount: 200, idempotencyKey: uuidv4(), ...extra });

describe("Per-request device signing", () => {
  let server: Server;
  let base = "";

  beforeAll(async () => {
    const app = express();
    // Same raw-body capture as index.ts: the signature covers the exact bytes.
    app.use(express.json({ verify: (req, _res, buf) => { (req as unknown as { rawBody?: Buffer }).rawBody = Buffer.from(buf); } }));
    app.use("/wallet", walletRouter);
    app.use("/utilities", utilitiesRouter);
    app.use("/groups", groupsRouter);
    app.use("/auth/tx-auth", txAuthRouter);
    app.use("/auth", authRouter);
    await new Promise<void>(resolve => { server = app.listen(0, () => resolve()); });
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`; authBase = base;
  });
  afterAll(async () => { await new Promise<void>(resolve => server.close(() => resolve())); });
  afterEach(() => { vi.restoreAllMocks(); });

  async function send(method: string, p: string, body: string | undefined, headers: Record<string, string>) {
    const res = await fetch(`${base}${p}`, { method, headers: { "Content-Type": "application/json", ...headers }, body });
    return { status: res.status, body: await res.json().catch(() => ({})) as { code?: string; error?: string; success?: boolean } };
  }

  it("a correctly signed request is accepted and executed once", async () => {
    const { user, token, key, accountId } = await boundUser("valid");
    const body = withdrawBody();
    const before = await balance(accountId);
    const res = await send("POST", "/wallet/withdraw", body, { Authorization: `Bearer ${token}`, ...signedHeaders(key, "POST", "/wallet/withdraw", body), ...(await approval(token, key, body)) });
    expect(res.status, JSON.stringify(res.body)).toBeLessThan(300);
    expect(await withdrawalCount(user.userId)).toBe(1);
    expect(await balance(accountId)).toBe(before - 200);
  });

  it("a stolen bearer token ALONE cannot move money: no signature → refused, nothing created, nothing debited", async () => {
    const { user, token, accountId } = await boundUser("stolen");
    const before = await balance(accountId);
    const res = await send("POST", "/wallet/withdraw", withdrawBody(), { Authorization: `Bearer ${token}` });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe("DEVICE_SIGNATURE_REQUIRED");
    expect(await withdrawalCount(user.userId)).toBe(0);
    expect(await balance(accountId)).toBe(before);
  });

  it("rejects: signed by a different key (an attacker's), a tampered signature, and a body edited after signing", async () => {
    const { user, token, key, accountId } = await boundUser("invalid");
    const before = await balance(accountId);
    const auth = { Authorization: `Bearer ${token}` };

    const body = withdrawBody();
    const attacker = await send("POST", "/wallet/withdraw", body, { ...auth, ...signedHeaders(newKey(), "POST", "/wallet/withdraw", body) });
    expect(attacker.body.code).toBe("DEVICE_SIGNATURE_INVALID");

    const good = signedHeaders(key, "POST", "/wallet/withdraw", body);
    const flipped = { ...good, "X-Device-Signature": good["X-Device-Signature"].slice(0, -1) + (good["X-Device-Signature"].endsWith("0") ? "1" : "0") };
    const tampered = await send("POST", "/wallet/withdraw", body, { ...auth, ...flipped });
    expect(tampered.body.code).toBe("DEVICE_SIGNATURE_INVALID");

    // Sign a ₦200 request, then send ₦90,000 with that signature.
    const edited = await send("POST", "/wallet/withdraw", withdrawBody({ amount: 90_000 }), { ...auth, ...signedHeaders(key, "POST", "/wallet/withdraw", body) });
    expect(edited.body.code).toBe("DEVICE_SIGNATURE_INVALID");

    expect(await withdrawalCount(user.userId)).toBe(0);
    expect(await balance(accountId)).toBe(before);
  });

  it("a signature is bound to its method + path: one made for /wallet/withdraw can't authorise /utilities/airtime", async () => {
    const { user, token, key } = await boundUser("path");
    const body = JSON.stringify({ phone: "08012345678", amount: 100, network: "MTN", idempotencyKey: uuidv4() });
    const res = await send("POST", "/utilities/airtime", body, { Authorization: `Bearer ${token}`, ...signedHeaders(key, "POST", "/wallet/withdraw", body) });
    expect(res.body.code).toBe("DEVICE_SIGNATURE_INVALID");
    const { count } = await supabase.from("transactions").select("id", { count: "exact", head: true }).eq("initiated_by", user.userId).eq("transaction_type", "airtime");
    expect(count).toBe(0);
  });

  it("replay: the exact same signed request twice → the first runs, the second is refused as a replay; concurrent copies run at most once", async () => {
    const { user, token, key, accountId } = await boundUser("replay");
    const before = await balance(accountId);
    const body = withdrawBody();
    const headers = { Authorization: `Bearer ${token}`, ...signedHeaders(key, "POST", "/wallet/withdraw", body), ...(await approval(token, key, body)) };

    const first = await send("POST", "/wallet/withdraw", body, headers);
    expect(first.status).toBeLessThan(300);
    const second = await send("POST", "/wallet/withdraw", body, headers);
    expect(second.status).toBe(403);
    expect(second.body.code).toBe("DEVICE_SIGNATURE_REPLAY");

    // Five identical copies fired at once: exactly one passes the nonce's primary key.
    const body2 = withdrawBody();
    const headers2 = { Authorization: `Bearer ${token}`, ...signedHeaders(key, "POST", "/wallet/withdraw", body2), ...(await approval(token, key, body2)) };
    const burst = await Promise.all(Array.from({ length: 5 }, () => send("POST", "/wallet/withdraw", body2, headers2)));
    expect(burst.filter(r => r.status < 300)).toHaveLength(1);
    expect(burst.filter(r => r.body.code === "DEVICE_SIGNATURE_REPLAY")).toHaveLength(4);

    expect(await withdrawalCount(user.userId)).toBe(2);
    expect(await balance(accountId)).toBe(before - 400);
  });

  it("expired and forged challenges are refused", async () => {
    const { user, token, key } = await boundUser("expired");
    const body = withdrawBody();
    const auth = { Authorization: `Bearer ${token}` };

    const expired = await send("POST", "/wallet/withdraw", body, { ...auth, ...signedHeaders(key, "POST", "/wallet/withdraw", body, { challenge: issueDeviceChallenge(Date.now() - 10 * 60_000).challenge }) });
    expect(expired.body.code).toBe("DEVICE_SIGNATURE_EXPIRED");

    const parts = issueDeviceChallenge().challenge.split(".");
    const forged = await send("POST", "/wallet/withdraw", body, { ...auth, ...signedHeaders(key, "POST", "/wallet/withdraw", body, { challenge: `${parts[0]}.${"a".repeat(32)}.${parts[2]}` }) });
    expect(forged.body.code).toBe("DEVICE_SIGNATURE_EXPIRED");

    expect(await withdrawalCount(user.userId)).toBe(0);
  });

  it("legitimate retries never double-execute: a NEW signature with the SAME idempotency key is an idempotent replay", async () => {
    const { user, token, key, accountId } = await boundUser("retry");
    const before = await balance(accountId);
    const idempotencyKey = uuidv4();
    const body = withdrawBody({ idempotencyKey });
    const auth = { Authorization: `Bearer ${token}` };

    const first = await send("POST", "/wallet/withdraw", body, { ...auth, ...signedHeaders(key, "POST", "/wallet/withdraw", body), ...(await approval(token, key, body)) });
    expect(first.status).toBeLessThan(300);
    // The app re-signs every attempt (fresh challenge) — the retry passes the signature check
    // and the existing idempotency layer answers it without executing again.
    const retry = await send("POST", "/wallet/withdraw", body, { ...auth, ...signedHeaders(key, "POST", "/wallet/withdraw", body), ...(await approval(token, key, body)) });
    expect(retry.status, JSON.stringify(retry.body)).toBeLessThan(300);
    expect(await withdrawalCount(user.userId)).toBe(1);
    expect(await balance(accountId)).toBe(before - 200);
  });

  it("revoked device: the old phone can't move money even with its key, and the old key can't sign for the new phone's session", async () => {
    const { user, token: tokenA, key: keyA, accountId } = await boundUser("revoked");
    const before = await balance(accountId);

    const tokenB = await login(user.email);
    const keyB = newKey();
    const replaced = await bind(user.userId, keyB, true, tokenB);
    expect(replaced.outcome).toBe("replaced");
    await enrolTwoPins(user.userId, tokenB);   // the new phone's session is unlocked with the Login PIN (the PIN gate sits before the signature gate)

    const bodyOld = withdrawBody();
    const old = await send("POST", "/wallet/withdraw", bodyOld, { Authorization: `Bearer ${tokenA}`, ...signedHeaders(keyA, "POST", "/wallet/withdraw", bodyOld) });
    expect(old.status).toBeGreaterThanOrEqual(401);                // revoked session / not the bound device

    const bodyCross = withdrawBody();
    const cross = await send("POST", "/wallet/withdraw", bodyCross, { Authorization: `Bearer ${tokenB}`, ...signedHeaders(keyA, "POST", "/wallet/withdraw", bodyCross) });
    expect(cross.body.code).toBe("DEVICE_SIGNATURE_INVALID");

    expect(await withdrawalCount(user.userId)).toBe(0);
    expect(await balance(accountId)).toBe(before);

    const bodyNew = withdrawBody();
    const ok = await send("POST", "/wallet/withdraw", bodyNew, { Authorization: `Bearer ${tokenB}`, ...signedHeaders(keyB, "POST", "/wallet/withdraw", bodyNew), ...(await approval(tokenB, keyB, bodyNew)) });
    expect(ok.status, JSON.stringify(ok.body)).toBeLessThan(300);
  });

  it("an account that never bound a device cannot move money under the current protocol (no per-payment approval is possible), and nothing is debited", async () => {
    // Before the Two-PIN protocol an unbound account could pass with a bearer token alone. Now every payment needs a per-payment approval, and an approval can only begin on a BOUND device,
    // so such an account is refused. Both PINs are enrolled here so the refusal tested is the approval gate, not a missing PIN.
    const user = await createTestUser("reqsign-legacy");
    const accountId = await fund(user.userId, 10_000);
    const token = await login(user.email);
    await enrolTwoPins(user.userId, token);
    const before = await balance(accountId);
    const begin = await send("POST", "/auth/tx-auth/begin", JSON.stringify({ purpose: "withdraw", details: JSON.parse(withdrawBody()), idempotencyKey: uuidv4() }), { Authorization: `Bearer ${token}` });
    expect(begin.status, JSON.stringify(begin.body)).toBeGreaterThanOrEqual(400);                 // no approval can begin without a bound device
    const res = await send("POST", "/wallet/withdraw", withdrawBody(), { Authorization: `Bearer ${token}` });
    expect(res.status, JSON.stringify(res.body)).toBeGreaterThanOrEqual(400);
    expect(await withdrawalCount(user.userId)).toBe(0);
    expect(await balance(accountId)).toBe(before);
  });

  it("fails CLOSED when the nonce store is unavailable (no execution, 503)", async () => {
    const { user, token, key } = await boundUser("failclosed");
    const original = supabase.from.bind(supabase);
    vi.spyOn(supabase, "from").mockImplementation(((table: string) =>
      table === "device_request_nonces"
        ? ({ insert: async () => ({ error: { code: "08006", message: "connection lost" } }) })
        : original(table)) as unknown as typeof supabase.from);
    const body = withdrawBody();
    const res = await send("POST", "/wallet/withdraw", body, { Authorization: `Bearer ${token}`, ...signedHeaders(key, "POST", "/wallet/withdraw", body) });
    expect(res.status).toBe(503);
    vi.restoreAllMocks();
    expect(await withdrawalCount(user.userId)).toBe(0);
  });

  it("device proofs (bind) are single-use too: replaying a captured bind proof is refused", async () => {
    const user = await createTestUser("reqsign-bindreplay");
    const token = await login(user.email);
    const key = newKey();
    const proof = signDeviceProof(key, issueDeviceChallenge().challenge, `bind:${user.userId}`, { deviceType: "ios", osVersion: "17" });
    const headers = { Authorization: `Bearer ${token}` };

    const first = await send("POST", "/auth/device/bind", JSON.stringify(proof), headers);
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    const replay = await send("POST", "/auth/device/bind", JSON.stringify(proof), headers);
    expect(replay.status).toBe(400);
    expect(replay.body.code).toBe("INVALID_DEVICE_PROOF");
  });
});

describe("Coverage: every device-gated route is signed, and the client's policy matches the server", () => {
  type Layer = { route?: { path: string; methods: Record<string, boolean>; stack: { handle: unknown }[] } };
  const routers: [string, unknown][] = [["/wallet", walletRouter], ["/utilities", utilitiesRouter], ["/groups", groupsRouter]];

  function gatedRoutes(): string[] {
    const out: string[] = [];
    for (const [prefix, router] of routers) {
      for (const layer of (router as { stack: Layer[] }).stack) {
        const route = layer.route;
        if (!route?.methods.post) continue;
        const handles = route.stack.map(s => s.handle);
        if (handles.includes(requireDeviceSignature)) {
          // Signature must come after the session/device check, never before.
          expect(handles.indexOf(requireBoundDevice), `${prefix}${route.path}`).toBeGreaterThanOrEqual(0);
          expect(handles.indexOf(requireBoundDevice)).toBeLessThan(handles.indexOf(requireDeviceSignature));
          out.push(`${prefix}${route.path}`);
        } else if (handles.includes(requireBoundDevice)) {
          out.push(`UNSIGNED:${prefix}${route.path}`);
        }
      }
    }
    return out.sort();
  }

  it("all device-gated POST routes also require the request signature (the nine money routes plus the FG-35/FG-40 sensitive group actions)", () => {
    expect(gatedRoutes()).toEqual([
      "/groups/:groupId/activate",
      "/groups/:groupId/dissolve",
      "/groups/:groupId/early-access/mark-paid",
      "/groups/:groupId/emergency-fund/repay",
      "/groups/:groupId/invitation-links",
      "/groups/:groupId/invite-link/regenerate",
      "/groups/:groupId/leave",
      "/groups/:groupId/renew",
      "/groups/:groupId/transfer-leadership",
      "/groups/contribute",
      "/groups/create",
      "/groups/invites/:memberId/accept",
      "/groups/join",
      "/groups/join-request",
      "/groups/join-requests/:memberId/approve",
      "/utilities/airtime",
      "/utilities/airtime/schedule",
      "/utilities/bill",
      "/utilities/data",
      "/wallet/deposit",
      "/wallet/transfer",
      "/wallet/withdraw",
    ]);
  });

  it("the app's signing policy covers exactly the routes the server gates (no drift)", () => {
    for (const route of gatedRoutes()) {
      const concrete = route.replace(":groupId", "abc123").replace(":memberId", "m1");
      expect(requiresDeviceSignature("POST", concrete), concrete).toBe(true);
      expect(requiresDeviceSignature("POST", `${concrete}?x=1`), concrete).toBe(true);
      expect(requiresDeviceSignature("GET", concrete), `GET ${concrete}`).toBe(false);
    }
    for (const unsigned of ["/wallet/balance", "/wallet/transactions", "/wallet/statement/download-request", "/groups/abc/invitation-links/revoke", "/groups/join-requests/m1/reject", "/utilities/recent-numbers"]) {   // (/utilities/airtime/schedule is now device-signed and moved to the gated list above)
      expect(requiresDeviceSignature("POST", unsigned), unsigned).toBe(false);
    }
  });
});
