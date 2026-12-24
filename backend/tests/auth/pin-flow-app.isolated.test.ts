import { describe, it, expect } from "vitest";
import { establishServerPin, isPinGateError, pinChangedElsewhereMessage, type PinApi, type PinCallResult } from "../../../src/lib/pinFlow";
import { decideResume, type OnboardingStatus } from "../../../src/lib/onboardingDecision";

// The phone's side of the account PIN: the app's REAL decision functions driven by scripted server answers. SIMULATED: no phone, no network. The screens themselves
// (EnterPin, Login, CreatePin, ChangePin, ChangePhone) are not exercised here; they need the physical-device checklist.
const script = (answers: Record<string, PinCallResult[]>) => {
  const calls: { path: string; body: Record<string, unknown> }[] = [];
  const api: PinApi = async (path, body) => { calls.push({ path, body }); const next = answers[path]?.shift(); if (!next) throw new Error(`unscripted call ${path}`); return next; };
  return { api, calls };
};
const ok = (v = 1): PinCallResult => ({ ok: true, pinVersion: v });
const fail = (code: string, message = code): PinCallResult => ({ ok: false, code, message });

describe("proving the PIN to the server", () => {
  it("an enrolled account: one verify call, nothing else", async () => {
    const { api, calls } = script({ "/auth/pin/verify": [ok(3)] });
    expect(await establishServerPin("1234", { localVerified: false }, api)).toEqual({ kind: "verified", pinVersion: 3, enrolled: false });
    expect(calls.map(c => c.path)).toEqual(["/auth/pin/verify"]);
  });
  it("controlled legacy migration: no server PIN + a PIN this phone's own copy accepted -> enrolled once from the trusted phone", async () => {
    const { api, calls } = script({ "/auth/pin/verify": [fail("PIN_ENROLMENT_REQUIRED")], "/auth/pin/enroll": [ok(1)] });
    expect(await establishServerPin("1234", { localVerified: true }, api)).toEqual({ kind: "verified", pinVersion: 1, enrolled: true });
    expect(calls.map(c => c.path)).toEqual(["/auth/pin/verify", "/auth/pin/enroll"]);
  });
  it("NEVER enrols a typed PIN that no trusted copy accepted: the customer is sent to the secure reset instead", async () => {
    const { api, calls } = script({ "/auth/pin/verify": [fail("PIN_ENROLMENT_REQUIRED")] });
    const out = await establishServerPin("1234", { localVerified: false }, api);
    expect(out.kind).toBe("needs_reset"); expect(calls.map(c => c.path)).toEqual(["/auth/pin/verify"]);
  });
  it("two phones migrating at once: the loser re-verifies against the winner's PIN (and is refused if it differs)", async () => {
    const same = script({ "/auth/pin/verify": [fail("PIN_ENROLMENT_REQUIRED"), ok(1)], "/auth/pin/enroll": [fail("PIN_ALREADY_ENROLLED")] });
    expect((await establishServerPin("1234", { localVerified: true }, same.api)).kind).toBe("verified");
    const other = script({ "/auth/pin/verify": [fail("PIN_ENROLMENT_REQUIRED"), fail("PIN_INCORRECT", "That PIN isn't right.")], "/auth/pin/enroll": [fail("PIN_ALREADY_ENROLLED")] });
    expect((await establishServerPin("1234", { localVerified: true }, other.api)).kind).toBe("wrong");
  });
  it("a wrong PIN, a locked account and an unreachable server each map to their own outcome, and a wrong PIN never triggers enrolment", async () => {
    for (const [r, kind] of [[fail("PIN_INCORRECT"), "wrong"], [fail("PIN_LOCKED"), "locked"], [fail("NETWORK"), "error"], [fail("PIN_UNAVAILABLE"), "error"]] as const) {
      const { api, calls } = script({ "/auth/pin/verify": [r] });
      expect((await establishServerPin("0000", { localVerified: true }, api)).kind).toBe(kind); expect(calls).toHaveLength(1);
    }
  });
  it("the changed-elsewhere message is plain language and the PIN gate error is recognised only for the two PIN codes on a 403", () => {
    expect(pinChangedElsewhereMessage).toMatch(/changed on another phone/);
    expect(isPinGateError(403, "PIN_VERIFICATION_REQUIRED")).toBe(true); expect(isPinGateError(403, "PIN_ENROLMENT_REQUIRED")).toBe(true);
    expect(isPinGateError(409, "PIN_ENROLMENT_REQUIRED")).toBe(false);   // /auth/pin/verify answers 409 for this: must not loop into the PIN screen
    expect(isPinGateError(403, "DEVICE_SIGNATURE_REQUIRED")).toBe(false); expect(isPinGateError(undefined, undefined)).toBe(false);
  });
});

describe("where a signed-in customer lands (decideResume, real function)", () => {
  const status = (over: Partial<OnboardingStatus>): OnboardingStatus => ({ stage: "complete", phone: "+2348031230009", identityVerified: true, livenessVerified: true, pinSet: true, ...over });
  const session = { phone: "+2348031230009" };
  const decide = (s: OnboardingStatus | null, hasPin: boolean) => decideResume({ session, status: s, sessionRejected: false, local: { livenessFlag: true, hasPin } });
  it("new phone, account already has a server PIN -> ENTER the existing PIN (never asked to invent a different one)", () => {
    expect(decide(status({ pinEnrolled: true }), false)).toEqual({ kind: "step", route: "EnterPin", phone: "+2348031230009" });
  });
  it("new phone, legacy account with no server PIN and no PIN on this phone -> the secure reset path (needs a fresh phone code)", () => {
    expect(decide(status({ pinEnrolled: false }), false)).toEqual({ kind: "step", route: "CreatePin", phone: "+2348031230009" });
    expect(decide(status({}), false)).toEqual({ kind: "step", route: "CreatePin", phone: "+2348031230009" });         // an older server that does not say: treated as not enrolled
  });
  it("this phone already has the PIN -> the normal unlock screen (the server check happens when the PIN is typed)", () => {
    expect(decide(status({ pinEnrolled: true, pinVerifiedThisSession: false }), true)).toEqual({ kind: "ready" });
    expect(decide(status({ pinEnrolled: true, pinVerifiedThisSession: true }), true)).toEqual({ kind: "ready" });
  });
  it("onboarding steps still come first, whatever the PIN state", () => {
    expect(decide(status({ stage: "identity", pinEnrolled: true }), true)).toMatchObject({ route: "VerifyIdentity" });
    expect(decide(status({ stage: "liveness", pinEnrolled: true }), true)).toMatchObject({ route: "LivenessCheck" });
    expect(decide(status({ stage: "pin", pinEnrolled: false }), false)).toMatchObject({ route: "CreatePin" });
  });
  it("server unreachable: unchanged conservative behaviour", () => {
    expect(decide(null, true)).toEqual({ kind: "ready" });
  });
});
