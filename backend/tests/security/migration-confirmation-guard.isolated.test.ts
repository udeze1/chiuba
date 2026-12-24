import { describe, it, expect, vi, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";

// FG-35 / FG-40 (founder, 9 December 2026): sensitive account and group actions are refused by the SERVER unless the Login PIN was verified in the last 15 minutes, on the customer's bound phone, with a signed single-use request.
// REAL: the four guards, in the order the routes chain them, and the route table (read from source). SIMULATED: the session table, the bound-device table, the stored PIN proof, the signature check and the single-use challenge store.
// Not proven here: a real phone, the real database, or the app's PIN screen.
const h = vi.hoisted(() => ({
  bound: null as null | { device_id: string; public_key: string },
  session: null as null | { user_id: string; device_id: string; is_active: boolean },
  proof: null as null | { user_id: string; pin_verified_at: string | null; pin_version: number | null; device_id: string | null },
  pinVersion: 1 as number | null,
  validChallenges: new Set<string>(), used: new Set<string>(),
  sigGood: "sig-good", boundLookupThrows: false, proofLookupThrows: false,
}));
vi.mock("../../src/lib/supabase", () => ({
  supabase: { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: h.session, error: null }) }) }) }) },
}));
vi.mock("../../src/lib/deviceTracking", () => ({ decodeSupabaseSessionId: (t: string) => (t === "tok-s1" ? "s1" : null) }));
vi.mock("../../src/lib/deviceBinding", () => ({
  getBoundDevice: async () => { if (h.boundLookupThrows) throw new Error("lookup failed"); return h.bound; },
  isChallengeValid: (c: string) => h.validChallenges.has(c),
  consumeChallengeNonce: async (c: string) => { if (h.used.has(c)) return "replayed"; h.used.add(c); return "ok"; },
}));
vi.mock("../../src/lib/deviceRequestSigning", () => ({
  DEVICE_CHALLENGE_HEADER: "x-device-challenge", DEVICE_SIGNATURE_HEADER: "x-device-signature",
  verifyRequestSignature: (p: { signatureHex: string }) => p.signatureHex === h.sigGood,
}));
// Mirrors lib/pinService.ts: a proof counts only if it is this customer's, for the current PIN version, on the phone that is bound right now.
vi.mock("../../src/lib/pinService", () => ({
  peppersOrNull: () => ({}),
  sessionIdOf: (a?: string) => (a === "Bearer tok-s1" ? "s1" : null),
  getProof: async () => { if (h.proofLookupThrows) throw new Error("lookup failed"); return h.proof; },
  sessionPinState: async (userId: string) => {
    const p = h.proof; const mine = !!p && p.user_id === userId;
    const verified = mine && !!p!.pin_verified_at && p!.pin_version === h.pinVersion && (p!.device_id ?? null) === (h.bound?.device_id ?? null);
    return { enrolled: true, pinVersion: h.pinVersion, pinLength: 6, verifiedThisSession: verified, otpFresh: false };
  },
}));
import { sensitiveActionGuards, sensitiveActionGuardsWhen } from "../../src/middleware/sensitiveAction";

type Result = { reachedHandler: boolean; status: number; code?: string };
async function run(chain: ((...a: never[]) => unknown)[], over: { authorization?: string | null; challenge?: string | null; signature?: string | null; body?: Record<string, unknown> } = {}): Promise<Result> {
  const headers: Record<string, string> = {};
  const auth = over.authorization === undefined ? "Bearer tok-s1" : over.authorization; if (auth) headers.authorization = auth;
  const ch = over.challenge === undefined ? "c1" : over.challenge; if (ch) headers["x-device-challenge"] = ch;
  const sg = over.signature === undefined ? h.sigGood : over.signature; if (sg) headers["x-device-signature"] = sg;
  const req = { userId: "u1", method: "DELETE", originalUrl: "/x", body: over.body ?? {}, headers, header: (n: string) => headers[n.toLowerCase()] } as never;
  const out: Result = { reachedHandler: false, status: 200 };
  let finished = false;
  const res = { status: (n: number) => { out.status = n; finished = true; return { json: (b: { code?: string }) => { out.code = b.code; } }; } } as never;
  const step = async (i: number): Promise<void> => {
    if (finished) return;
    if (i >= chain.length) { out.reachedHandler = true; return; }
    let next: Promise<void> | null = null;
    await (chain[i] as (q: unknown, r: unknown, n: (e?: unknown) => void) => Promise<unknown>)(req, res, () => { next = step(i + 1); });
    for (let spin = 0; spin < 200 && !next && !finished; spin++) await new Promise(r => setImmediate(r));      // a wrapper may call next() after it returns (as Express allows)
    if (next) await next;
  };
  await step(0);
  return out;
}

// W33 (founder-approved): POST /groups/migration-confirmation/:checkpointId/confirm carries the shared sensitive-action guards BEFORE its handler (which would activate the membership).
// The four guards above are the REAL ones; the stand-in handler below stands for confirmOwnClaim. Not proven: a real phone, a real database, or the real handler end to end.
const stub = vi.fn();
const read = (p: string) => fs.readFileSync(path.resolve(__dirname, "../../..", p), "utf8");
const good = () => {
  h.bound = { device_id: "d1", public_key: "pk" }; h.session = { user_id: "u1", device_id: "d1", is_active: true };
  h.proof = { user_id: "u1", pin_verified_at: new Date(Date.now() - 60_000).toISOString(), pin_version: 1, device_id: "d1" };
  h.pinVersion = 1; h.validChallenges = new Set(["c1", "c2"]); h.used = new Set(); h.boundLookupThrows = false; h.proofLookupThrows = false; stub.mockReset();
};
beforeEach(good);
const handler = ((_q: unknown, _s: unknown, n: () => void) => { stub(); n(); }) as never;
const confirm = (over: Parameters<typeof run>[1] = {}) => run([...sensitiveActionGuards, handler] as never, over);

describe("POST /groups/migration-confirmation/:checkpointId/confirm: guards run before the handler", () => {
  const groups = read("backend/src/routes/groups.ts").replace(/\r\n/g, "\n");
  const lineOf = (p: string) => groups.split("\n").find(l => l.startsWith(`router.post("${p}",`)) as string;
  it("the registration carries the shared guards, and they are chained before the handler body (so before confirmOwnClaim can activate a membership)", () => {
    const l = lineOf("/migration-confirmation/:checkpointId/confirm");
    expect(l).toContain("...sensitiveActionGuards, async");
    const from = groups.indexOf(l); const body = groups.slice(from, from + 400);
    expect(body.indexOf("sensitiveActionGuards")).toBeLessThan(body.indexOf("confirmOwnClaim"));
  });
  it("the dispute route, invitation cancel and invite-link redeem are NOT changed", () => {
    for (const p of ["/migration-confirmation/:checkpointId/dispute", "/:groupId/invitations/:memberId/cancel", "/invite-links/redeem"]) expect(lineOf(p), p).not.toContain("sensitiveActionGuards");
  });
  it("the app signs this request (client signing policy matches the server)", async () => {
    const { requiresDeviceSignature } = await import("../../../src/lib/requestSigningPolicy");
    expect(requiresDeviceSignature("POST", "/groups/migration-confirmation/c1/confirm")).toBe(true);
    expect(requiresDeviceSignature("POST", "/groups/migration-confirmation/c1/dispute")).toBe(false);
  });
  it("VALID: bound phone, verified PIN, signed request: the handler runs", async () => { expect(await confirm()).toEqual({ reachedHandler: true, status: 200 }); expect(stub).toHaveBeenCalledTimes(1); });
  it("INVALID / missing PIN verification: refused, the handler never runs", async () => { h.proof!.pin_verified_at = null; expect((await confirm()).code).toBe("PIN_VERIFICATION_REQUIRED"); expect(stub).not.toHaveBeenCalled(); });
  it("a PIN verified for an old PIN version is refused", async () => { h.pinVersion = 2; expect((await confirm()).code).toBe("PIN_VERIFICATION_REQUIRED"); expect(stub).not.toHaveBeenCalled(); });
  it("UNBOUND device: no bound phone, or a session on another phone: refused", async () => {
    h.bound = null; expect((await confirm()).code).toBe("DEVICE_NOT_VERIFIED"); good();
    h.session!.device_id = "d2"; expect((await confirm()).code).toBe("DEVICE_NOT_VERIFIED"); expect(stub).not.toHaveBeenCalled();
  });
  it("STALE session: revoked, missing, or a PIN proof older than 15 minutes: refused", async () => {
    h.session!.is_active = false; expect((await confirm()).code).toBe("DEVICE_NOT_VERIFIED"); good();
    h.session = null; expect((await confirm()).code).toBe("DEVICE_NOT_VERIFIED"); good();
    h.proof!.pin_verified_at = new Date(Date.now() - 16 * 60_000).toISOString(); expect((await confirm()).code).toBe("PIN_VERIFICATION_REQUIRED"); expect(stub).not.toHaveBeenCalled();
  });
  it("an unsigned, forged or replayed request is refused", async () => {
    expect((await confirm({ challenge: null, signature: null })).code).toBe("DEVICE_SIGNATURE_REQUIRED");
    expect((await confirm({ signature: "forged" })).code).toBe("DEVICE_SIGNATURE_INVALID");
    expect((await confirm()).reachedHandler).toBe(true); expect((await confirm()).code).toBe("DEVICE_SIGNATURE_REPLAY"); expect(stub).toHaveBeenCalledTimes(1);
  });
  it("VERIFICATION-SERVICE FAILURE fails closed: a failed bound-device lookup and a failed PIN-proof lookup both stop the request", async () => {
    h.boundLookupThrows = true; expect((await confirm()).reachedHandler).toBe(false); good();
    h.proofLookupThrows = true; const r = await confirm(); expect([r.reachedHandler, r.status]).toEqual([false, 503]); expect(stub).not.toHaveBeenCalled();
  });
});
