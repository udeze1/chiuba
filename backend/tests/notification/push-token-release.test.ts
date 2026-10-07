import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from "vitest";
import express from "express";
import type { AddressInfo } from "net";
import type { Server } from "http";
import { supabase } from "../../src/lib/supabase";
import { generateNotification } from "../../src/lib/notificationDecisionEngine";
import notificationRoutes, { pushTokenReleaseRouter } from "../../src/routes/notifications";
import { notificationProviders } from "../../src/lib/notificationProviders";
import { createTestUser, type TestUser } from "../helpers/testUser";
import { drainUntilProcessed, DAYTIME_WAT } from "../helpers/drainQueue";

// R-4 — offline logout and the old push token.
//
// The phone is simulated by the calls the app makes. "Offline logout" is the
// absence of the authenticated DELETE: the old account's session is gone, so
// the app can only use the public, secret-based release later.

let server: Server;
let baseUrl: string;

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  // Public release route is mounted before the auth stub, exactly as in index.ts.
  app.use("/notifications/push-token/release", pushTokenReleaseRouter);
  app.use((req, _res, next) => { (req as unknown as { userId: string }).userId = String(req.headers["x-test-user"]); next(); });
  app.use("/notifications", notificationRoutes as unknown as express.RequestHandler);
  await new Promise<void>((resolve) => { server = app.listen(0, () => resolve()); });
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => { server?.close(); });
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

async function call(method: string, path: string, body?: unknown, userId?: string) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: { "content-type": "application/json", ...(userId ? { "x-test-user": userId } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, json: await res.json().catch(() => null) as Record<string, unknown> | null };
}

const newToken = (tag: string) => `ExponentPushToken[zz-${tag}-${Date.now()}${Math.floor(Math.random() * 1e6)}]`;
const register = async (u: TestUser, token: string, platform = "android") =>
  (await call("POST", "/notifications/push-token", { token, platform }, u.userId)).json?.releaseSecret as string;
const release = (token: string, releaseSecret: unknown) => call("POST", "/notifications/push-token/release", { token, releaseSecret });
async function row(token: string) {
  const { data } = await supabase.from("device_tokens").select("user_id, active, release_secret_hash").eq("token", token).maybeSingle();
  return data;
}

// Send a real notification through the real queue and report which device
// tokens the (mocked) provider was asked to push to for it.
async function pushedTokensFor(user: TestUser, tag: string): Promise<string[]> {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(DAYTIME_WAT);
  const spy = vi.spyOn(notificationProviders, "sendPush")
    .mockResolvedValue({ success: true, providerReference: "PUSH-MOCK-x", status: "sent", failedReason: null });
  const r = await generateNotification({ userId: user.userId, canonicalEventId: "MM-01", occurrenceKey: `release-${tag}-${Date.now()}`, templateVariables: { amount: "10" } });
  if (r.outcome !== "generated") throw new Error("not generated");
  await drainUntilProcessed(r.deliveryIds[0]);
  vi.useRealTimers();
  const sent = spy.mock.calls.map((c) => c[0])
    .filter((p) => (p.data as { notificationId?: string })?.notificationId === r.notificationId)
    .map((p) => p.deviceToken);
  spy.mockRestore();
  return sent;
}

describe("R-4 registration issues a release secret and never stores it in the clear", () => {
  it("returns a secret, stores only its hash, and rotates it on every registration", async () => {
    const u = await createTestUser("rel-reg");
    const token = newToken("reg");
    const s1 = await register(u, token);
    expect(typeof s1).toBe("string");
    expect(s1.length).toBeGreaterThanOrEqual(32);
    const r1 = await row(token);
    expect(r1?.release_secret_hash).toBeTruthy();
    expect(r1?.release_secret_hash).not.toBe(s1);
    expect(JSON.stringify(r1)).not.toContain(s1);

    const s2 = await register(u, token);
    expect(s2).not.toBe(s1);
    expect((await row(token))?.release_secret_hash).not.toBe(r1?.release_secret_hash);
  });
});

describe("R-4 offline logout: release without a session", () => {
  it("the correct secret deactivates the token; the old account then gets no push on that phone", async () => {
    const a = await createTestUser("rel-a");
    const token = newToken("phone");
    const secret = await register(a, token);

    // Before the release the phone would still receive A's notification.
    expect(await pushedTokensFor(a, "before")).toContain(token);

    // A logs out offline: no DELETE ever reaches the server. Later, the app
    // reconnects and finishes the job with the secret only — no session.
    const res = await release(token, secret);
    expect(res.status).toBe(200);
    expect((await row(token))?.active).toBe(false);

    expect(await pushedTokensFor(a, "after")).not.toContain(token);
  }, 240_000);

  it("a wrong, missing or malformed secret does nothing, and the response is indistinguishable from success", async () => {
    const u = await createTestUser("rel-wrong");
    const token = newToken("wrong");
    const secret = await register(u, token);

    for (const bad of [undefined, null, "", "nope", secret.slice(0, -1) + "0", 12345, {}]) {
      const r = await release(token, bad);
      expect(r.status).toBe(200);
      expect(r.json?.success).toBe(true);
    }
    expect((await row(token))?.active).toBe(true);

    // unknown token: same answer, nothing to probe
    const unknown = await release(newToken("ghost"), secret);
    expect(unknown.status).toBe(200);
    expect(unknown.json?.success).toBe(true);
    // missing token field entirely
    expect((await call("POST", "/notifications/push-token/release", { releaseSecret: secret })).status).toBe(200);
    expect((await row(token))?.active).toBe(true);
  });

  it("a secret is single-registration: after anyone registers the token again, the old secret is useless", async () => {
    const a = await createTestUser("rel-stale-a");
    const b = await createTestUser("rel-stale-b");
    const token = newToken("shared-phone");
    const staleSecret = await register(a, token);

    // A's logout was offline. B signs in on the same phone and registers the same token.
    await register(b, token);
    expect((await row(token))?.user_id).toBe(b.userId);

    // A's pending release finally arrives — it must NOT switch off B's registration.
    await release(token, staleSecret);
    const after = await row(token);
    expect(after?.active).toBe(true);
    expect(after?.user_id).toBe(b.userId);
  });
});

describe("R-4 account switching on one phone: no cross-account leakage", () => {
  it("offline logout of A, then B signs in on the same phone: A's notifications never reach the phone, B's do", async () => {
    const a = await createTestUser("switch-a");
    const b = await createTestUser("switch-b");
    const token = newToken("switch");

    await register(a, token);
    // A logs out offline (no DELETE). B signs in and registers — the token moves to B.
    await register(b, token);

    expect(await pushedTokensFor(a, "a-after-switch")).not.toContain(token); // A must not light up B's phone
    expect(await pushedTokensFor(b, "b-after-switch")).toContain(token);     // B receives normally
  }, 300_000);

  it("a user cannot deactivate another user's token through the authenticated route", async () => {
    const owner = await createTestUser("auth-owner");
    const intruder = await createTestUser("auth-intruder");
    const token = newToken("owned");
    await register(owner, token);

    await call("DELETE", "/notifications/push-token", { token }, intruder.userId);
    expect((await row(token))?.active).toBe(true);

    await call("DELETE", "/notifications/push-token", { token }, owner.userId);
    expect((await row(token))?.active).toBe(false);
  });

  it("reinstall: a fresh registration (new token, new secret) works, and the old token's secret is unaffected by it", async () => {
    const u = await createTestUser("reinstall");
    const oldToken = newToken("old-install");
    const oldSecret = await register(u, oldToken);
    const newInstallToken = newToken("new-install");
    await register(u, newInstallToken);

    // Releasing the old install's token leaves the new install alone.
    await release(oldToken, oldSecret);
    expect((await row(oldToken))?.active).toBe(false);
    expect((await row(newInstallToken))?.active).toBe(true);
  });
});

describe("R-4 legitimate multi-device use is not disrupted", () => {
  it("releasing one phone leaves the user's other devices receiving notifications", async () => {
    const u = await createTestUser("multi-release");
    const phone = newToken("phone");
    const tablet = newToken("tablet");
    const phoneSecret = await register(u, phone);
    await register(u, tablet, "ios");

    const before = await pushedTokensFor(u, "multi-before");
    expect(before).toEqual(expect.arrayContaining([phone, tablet]));

    await release(phone, phoneSecret); // the phone signed out; the tablet did not

    const after = await pushedTokensFor(u, "multi-after");
    expect(after).toContain(tablet);
    expect(after).not.toContain(phone);
  }, 300_000);
});
