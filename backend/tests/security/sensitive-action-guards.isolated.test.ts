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
import { requiresDeviceSignature } from "../../../src/lib/requestSigningPolicy";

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
const good = () => {
  h.bound = { device_id: "d1", public_key: "pk" }; h.session = { user_id: "u1", device_id: "d1", is_active: true };
  h.proof = { user_id: "u1", pin_verified_at: new Date(Date.now() - 60_000).toISOString(), pin_version: 1, device_id: "d1" };
  h.pinVersion = 1; h.validChallenges = new Set(["c1", "c2", "c3"]); h.used = new Set(); h.boundLookupThrows = false; h.proofLookupThrows = false;
};
beforeEach(good);
const REFUSED = (code: string, status = 403): Result => ({ reachedHandler: false, status, code });

describe("the guards are the existing mechanisms, in the existing order", () => {
  it("bound phone, PIN for this session, device signature, 15-minute age", () => expect(sensitiveActionGuards).toHaveLength(4));
  it("a verified customer on the bound phone, signed, with a recent PIN reaches the action", async () => expect(await run(sensitiveActionGuards)).toEqual({ reachedHandler: true, status: 200 }));
});

describe("refusals (the action is never reached)", () => {
  it("direct API call with a valid bearer token but no device signature", async () => expect(await run(sensitiveActionGuards, { challenge: null, signature: null })).toEqual(REFUSED("DEVICE_SIGNATURE_REQUIRED")));
  it("an unsigned request does not use up a challenge", async () => { await run(sensitiveActionGuards, { signature: null }); expect(h.used.size).toBe(0); });
  it("a signature that does not verify", async () => expect(await run(sensitiveActionGuards, { signature: "forged" })).toEqual(REFUSED("DEVICE_SIGNATURE_INVALID")));
  it("a forged signature does not use up a challenge", async () => { await run(sensitiveActionGuards, { signature: "forged" }); expect(h.used.size).toBe(0); });
  it("an unknown or expired challenge", async () => expect(await run(sensitiveActionGuards, { challenge: "old" })).toEqual(REFUSED("DEVICE_SIGNATURE_EXPIRED")));
  it("REPLAY: the same signed request twice is refused the second time", async () => {
    expect((await run(sensitiveActionGuards)).reachedHandler).toBe(true);
    expect(await run(sensitiveActionGuards)).toEqual(REFUSED("DEVICE_SIGNATURE_REPLAY"));
  });
  it("a copied request with the same challenge from the same session cannot be repeated by a thief", async () => {
    const first = await run(sensitiveActionGuards, { challenge: "c2" }); const copy = await run(sensitiveActionGuards, { challenge: "c2" });
    expect([first.reachedHandler, copy.reachedHandler]).toEqual([true, false]);
  });
  it("no bearer token", async () => expect((await run(sensitiveActionGuards, { authorization: null })).reachedHandler).toBe(false));
  it("EXPIRED verification: a PIN proven 16 minutes ago", async () => {
    h.proof!.pin_verified_at = new Date(Date.now() - 16 * 60_000).toISOString();
    expect(await run(sensitiveActionGuards)).toEqual(REFUSED("PIN_VERIFICATION_REQUIRED"));
  });
  it("exactly inside the window still passes; a day old is refused", async () => {
    h.proof!.pin_verified_at = new Date(Date.now() - 14 * 60_000).toISOString(); expect((await run(sensitiveActionGuards)).reachedHandler).toBe(true);
    h.used.clear(); h.proof!.pin_verified_at = new Date(Date.now() - 86_400_000).toISOString(); expect((await run(sensitiveActionGuards)).reachedHandler).toBe(false);
  });
  it("WRONG or never-entered PIN: the server has no verification for this session", async () => {
    h.proof!.pin_verified_at = null; expect(await run(sensitiveActionGuards)).toEqual(REFUSED("PIN_VERIFICATION_REQUIRED"));
  });
  it("no proof record at all", async () => { h.proof = null; expect(await run(sensitiveActionGuards)).toEqual(REFUSED("PIN_VERIFICATION_REQUIRED")); });
  it("the PIN was changed after the verification (old PIN version)", async () => { h.pinVersion = 2; expect(await run(sensitiveActionGuards)).toEqual(REFUSED("PIN_VERIFICATION_REQUIRED")); });
  it("a verification made for another customer's session", async () => { h.proof!.user_id = "u2"; expect(await run(sensitiveActionGuards)).toEqual(REFUSED("PIN_VERIFICATION_REQUIRED")); });
  it("the client cannot supply its own time or proof (body and headers are ignored)", async () => {
    h.proof!.pin_verified_at = new Date(Date.now() - 3600_000).toISOString();
    const r = await run(sensitiveActionGuards, { body: { pin_verified_at: new Date().toISOString(), pinVerifiedAt: Date.now(), verified: true } });
    expect(r).toEqual(REFUSED("PIN_VERIFICATION_REQUIRED"));
  });
  it("ANOTHER DEVICE: the session belongs to a phone that is not the bound one", async () => {
    h.session!.device_id = "d2"; expect(await run(sensitiveActionGuards)).toEqual(REFUSED("DEVICE_NOT_VERIFIED"));
  });
  it("the PIN proof was made on a phone that is no longer bound", async () => {
    h.proof!.device_id = "d0"; expect(await run(sensitiveActionGuards)).toEqual(REFUSED("PIN_VERIFICATION_REQUIRED"));
  });
  it("STALE session: revoked (inactive)", async () => { h.session!.is_active = false; expect(await run(sensitiveActionGuards)).toEqual(REFUSED("DEVICE_NOT_VERIFIED")); });
  it("STALE session: no session record", async () => { h.session = null; expect(await run(sensitiveActionGuards)).toEqual(REFUSED("DEVICE_NOT_VERIFIED")); });
  it("another customer's session", async () => { h.session!.user_id = "u2"; expect(await run(sensitiveActionGuards)).toEqual(REFUSED("DEVICE_NOT_VERIFIED")); });
  it("no bound phone at all", async () => { h.bound = null; expect(await run(sensitiveActionGuards)).toEqual(REFUSED("DEVICE_NOT_VERIFIED")); });
  it("a failed lookup blocks (fails closed)", async () => {
    h.boundLookupThrows = true; expect((await run(sensitiveActionGuards)).reachedHandler).toBe(false);
    good(); h.proofLookupThrows = true; const r = await run(sensitiveActionGuards); expect([r.reachedHandler, r.status]).toEqual([false, 503]);
  });
  it("parallel direct requests with an expired proof are all refused", async () => {
    h.proof!.pin_verified_at = new Date(Date.now() - 3600_000).toISOString();
    const all = await Promise.all(["c1", "c2", "c3"].map(c => run(sensitiveActionGuards, { challenge: c })));
    expect(all.every(r => !r.reachedHandler)).toBe(true);
  });
});

describe("biometrics: only turning them ON is protected; turning them OFF is the approved exclusion", () => {
  const guard = sensitiveActionGuardsWhen(req => (req.body as { enabled?: unknown } | undefined)?.enabled !== false);
  it("disabling passes with no PIN, no signature and no proof", async () => {
    h.proof = null;
    expect((await run([guard] as never, { body: { enabled: false }, challenge: null, signature: null })).reachedHandler).toBe(true);
  });
  it.each([[true], [undefined], ["false"], [null], [0]])("enabled=%s is protected", async (v) => {
    h.proof = null; expect(await run([guard] as never, { body: { enabled: v } })).toEqual(REFUSED("PIN_VERIFICATION_REQUIRED"));
  });
  it("enabling with a recent PIN on the bound phone, signed, passes", async () => expect((await run([guard] as never, { body: { enabled: true } })).reachedHandler).toBe(true));
});

const read = (p: string) => fs.readFileSync(path.resolve(__dirname, "../../..", p), "utf8");
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const PROTECTED_GROUP: [string, string, string][] = [   // [method, route, concrete request path the app sends]
  ["post", "/create", "/groups/create"], ["post", "/join", "/groups/join"], ["post", "/join-request", "/groups/join-request"],
  ["post", "/invites/:memberId/accept", "/groups/invites/m1/accept"], ["post", "/join-requests/:memberId/approve", "/groups/join-requests/m1/approve"],
  ["post", "/:groupId/leave", "/groups/g1/leave"], ["post", "/:groupId/activate", "/groups/g1/activate"], ["patch", "/:groupId", "/groups/g1"],
  ["post", "/:groupId/renew", "/groups/g1/renew"], ["post", "/:groupId/dissolve", "/groups/g1/dissolve"],
  ["post", "/:groupId/invite-link/regenerate", "/groups/g1/invite-link/regenerate"], ["post", "/:groupId/invitation-links", "/groups/g1/invitation-links"],
  ["post", "/:groupId/transfer-leadership", "/groups/g1/transfer-leadership"], ["post", "/:groupId/early-access/mark-paid", "/groups/g1/early-access/mark-paid"],
  ["post", "/migration-confirmation/:checkpointId/confirm", "/groups/migration-confirmation/c1/confirm"],      // W33 (founder-approved)
];
const PROTECTED_AUTH: [string, string, string][] = [["delete", "/account", "/auth/account"], ["delete", "/devices/:deviceId", "/auth/devices/d1"]];
const EXCLUDED_GROUP: [string, string][] = [   // approved exclusions, plus the routes this change deliberately does not touch
  ["post", "/join-requests/:memberId/reject"], ["post", "/invites/:memberId/decline"], ["post", "/:groupId/invitation-links/revoke"], ["post", "/:groupId/invitations/:memberId/cancel"],
];
const OTHER_GROUP = ["/contribute", "/:groupId/emergency-fund/repay"      /* already protected (money) */, "/payout", "/:groupId/request-early-payout"      /* informational only */,
  "/invite-links/redeem"      /* creates a PENDING invitation only; the explicit accept is protected */, "/migration-confirmation/:checkpointId/dispute"];

describe("SOURCE GUARDS: every protected action carries the guards, every exclusion does not, and no group action is left unclassified", () => {
  const groups = read("backend/src/routes/groups.ts"); const auth = read("backend/src/routes/auth.ts");
  const decl = (src: string, m: string, p: string) => src.split(/\r?\n/).filter(l => l.startsWith(`router.${m}("${p}",`));
  it.each(PROTECTED_GROUP)("group %s %s", (m, p) => { const l = decl(groups, m, p); expect(l).toHaveLength(1); expect(l[0]).toMatch(/\.\.\.sensitiveActionGuards, async/); });
  it.each(PROTECTED_AUTH)("account %s %s", (m, p) => { const l = decl(auth, m, p); expect(l).toHaveLength(1); expect(l[0]).toMatch(/authMiddleware, \.\.\.sensitiveActionGuards, async/); });
  it("biometric flag: only an enabling request is guarded", () => {
    const l = decl(auth, "patch", "/biometric"); expect(l).toHaveLength(1);
    expect(l[0]).toContain("sensitiveActionGuardsWhen(req => (req.body as { enabled?: unknown } | undefined)?.enabled !== false)");
  });
  it.each(EXCLUDED_GROUP)("excluded: group %s %s has no added guard", (m, p) => { const l = decl(groups, m, p); expect(l).toHaveLength(1); expect(l[0]).not.toContain("sensitiveActionGuards"); });
  it("excluded: ordinary profile edits, avatar changes and logout have no added guard", () => {
    for (const [m, p] of [["patch", "/profile"], ["patch", "/avatar"], ["delete", "/avatar"], ["post", "/logout"]]) { const l = decl(auth, m, p); expect(l).toHaveLength(1); expect(l[0]).not.toContain("sensitiveActionGuards"); }
  });
  it("every other mutating group route is a known, documented one (a new route must be classified here)", () => {
    const known = new Set([...PROTECTED_GROUP.map(x => x[1]), ...EXCLUDED_GROUP.map(x => x[1]), ...OTHER_GROUP]);
    const found = [...groups.matchAll(/^router\.(post|patch|put|delete)\("([^"]+)"/gm)].map(m => m[2]);
    expect(found.filter(p => !known.has(p))).toEqual([]);
  });
  it("the guards are chained AFTER the feature switches and limiters, and BEFORE the handler", () => {
    for (const p of ["/invites/:memberId/accept", "/:groupId/invitation-links"]) expect(decl(groups, "post", p)[0]).toMatch(/blockIfInvitationsDisabled, \.\.\.sensitiveActionGuards, async/);
    expect(decl(groups, "post", "/join")[0]).toMatch(/blockIfPublicJoiningDisabled, requireRecoveryContact, \.\.\.sensitiveActionGuards, async/);
    expect(decl(groups, "post", "/:groupId/early-access/mark-paid")[0]).toMatch(/earlyAccessLimiter, \.\.\.sensitiveActionGuards, async/);
  });
  it("contributions and Emergency Fund repayment keep their own (unchanged) money guards", () => {
    expect(decl(groups, "post", "/contribute")[0]).toMatch(/requireBoundDevice, requirePinVerified, requireDeviceSignature, requireRecentPin, async/);
    expect(decl(groups, "post", "/:groupId/emergency-fund/repay")[0]).toMatch(/requireBoundDevice, requirePinVerified, requireDeviceSignature, async/);
  });
  it("the Login PIN is used: no Transaction PIN authorisation is chained to these actions", () => {
    for (const [m, p] of PROTECTED_GROUP) expect(decl(groups, m, p)[0]).not.toContain("requireTransactionAuthorisation");
  });
  it("no second mechanism: the module only composes the four existing guards", () => {
    const s = read("backend/src/middleware/sensitiveAction.ts");
    for (const g of ["requireBoundDevice", "requirePinVerified", "requireDeviceSignature", "requireRecentPin"]) expect(s).toContain(`import { ${g} }`);
    expect(s).not.toMatch(/Date\.now|new Date|req\.body\.(pin|time)/);
  });
});

describe("the app signs exactly the protected requests", () => {
  it.each(PROTECTED_GROUP.map(([m, , c]) => [m, c]))("signs %s %s", (m, p) => { expect(requiresDeviceSignature(m, p)).toBe(true); expect(requiresDeviceSignature(m, `${p}?x=1`)).toBe(true); });
  it.each(PROTECTED_AUTH.map(([m, , c]) => [m, c]))("signs %s %s", (m, p) => expect(requiresDeviceSignature(m, p)).toBe(true));
  it("signs enabling biometrics", () => expect(requiresDeviceSignature("PATCH", "/auth/biometric")).toBe(true));
  it.each([["POST", "/groups/g1/invitation-links/revoke"], ["POST", "/groups/join-requests/m1/reject"], ["POST", "/groups/invites/m1/decline"], ["POST", "/groups/g1/invitations/m1/cancel"],
    ["GET", "/groups/g1"], ["GET", "/auth/account"], ["PATCH", "/auth/profile"], ["POST", "/auth/logout"], ["POST", "/groups/invite-links/redeem"]])("does not sign %s %s", (m, p) => expect(requiresDeviceSignature(m, p)).toBe(false));
  it("the delete-account screen proves the typed PIN to the server before it deletes", () => {
    const s = read("src/screens/account/DeleteAccountScreen.tsx");
    expect(s).toMatch(/proveAccountPin\(entered, true\)/);
    expect(s.indexOf("proveAccountPin(entered, true)")).toBeLessThan(s.indexOf("Alert.alert("));
  });
});
