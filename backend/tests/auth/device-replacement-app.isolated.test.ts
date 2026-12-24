import { describe, it, expect } from "vitest";
import { isDeviceReplacementPending, replacementMessageFor, decideResume, readyDestination, gateWhenDeviceCheckSkipped, type OnboardingStatus } from "../../../src/lib/onboardingDecision";
import { outcomeOfReplacement } from "../../../src/lib/pinFlow";

// G1 Option B, the phone's side (the PURE logic only: the screens and the network calls are NOT exercised here and need a real phone). The server switch is OFF today, so none of this activates in the product.
const status = (extra: Partial<OnboardingStatus> = {}): OnboardingStatus => ({ stage: "complete", phone: "+2348012345678", identityVerified: true, livenessVerified: true, pinSet: true, pinEnrolled: true, pinVerifiedThisSession: false, ...extra });

describe("the pending state comes from the SERVER's answer only", () => {
  it("absent (older server, or the switch off) or false is not pending; only an explicit true is", () => {
    expect(isDeviceReplacementPending(null)).toBe(false); expect(isDeviceReplacementPending(status())).toBe(false);
    expect(isDeviceReplacementPending(status({ deviceReplacementPending: false }))).toBe(false); expect(isDeviceReplacementPending(status({ deviceReplacementPending: true, deviceReplacementPath: "pin" }))).toBe(true);
  });
  it("an app kill and restart re-derives it from the server: the same server answer gives the same state, nothing is stored on the phone", () => {
    const s = status({ deviceReplacementPending: true, deviceReplacementPath: "pin" }); expect(isDeviceReplacementPending(s)).toBe(true); expect(isDeviceReplacementPending(JSON.parse(JSON.stringify(s)))).toBe(true);
  });
  it("the ordinary resume decision is unchanged by the new fields", () => {
    expect(decideResume({ session: { phone: "+2348012345678" }, status: status(), sessionRejected: false, local: { livenessFlag: true, hasPin: true } })).toEqual(decideResume({ session: { phone: "+2348012345678" }, status: status({ deviceReplacementPending: false }), sessionRejected: false, local: { livenessFlag: true, hasPin: true } }));
  });
});

describe("what a phone that cannot use the PIN path is told (nothing is claimed to be working)", () => {
  it("the PIN path has no message; the other two say nothing has changed and point to support", () => {
    expect(replacementMessageFor("pin")).toBeNull(); expect(replacementMessageFor(undefined)).toBeNull();
    for (const p of ["recovery", "unavailable"] as const) { const m = replacementMessageFor(p)!; expect(m).toMatch(/Nothing has changed/); expect(m).toMatch(/contact Chiuba support/); expect(m).not.toMatch(/recover(ed|y is)/i); }
  });
});

describe("the answer of the replacement call is mapped to the same outcomes as an ordinary PIN proof", () => {
  it("success carries the restricted-window time; wrong, locked, PIN changed, expired code and unavailable map to distinct outcomes", () => {
    expect(outcomeOfReplacement({ ok: true, pinVersion: 3, newDeviceRestrictedUntil: "2026-12-10T00:00:00Z" })).toMatchObject({ kind: "verified", pinVersion: 3, newDeviceRestrictedUntil: "2026-12-10T00:00:00Z" });
    expect(outcomeOfReplacement({ ok: false, code: "PIN_INCORRECT", message: "That PIN isn't right." }).kind).toBe("wrong");
    expect(outcomeOfReplacement({ ok: false, code: "PIN_LOCKED", message: "Too many incorrect attempts." }).kind).toBe("locked");
    expect(outcomeOfReplacement({ ok: false, code: "PIN_CHANGED", message: "Your PIN was changed." }).kind).toBe("wrong");
    expect(outcomeOfReplacement({ ok: false, code: "FRESH_OTP_REQUIRED", message: "x" }).kind).toBe("needs_reset");
    expect(outcomeOfReplacement({ ok: false, code: "DEVICE_REPLACEMENT_UNAVAILABLE", message: "Unavailable" }).kind).toBe("error");
  });
});

// ── G1 app launch handling (batch of 9 December 2026): the server-derived pending state is checked BEFORE any ordinary unlock; no answer is never an entry ──────────────────────────────────────────────────────────
const S = { phone: "+2348012345678" };
const resume = (status: OnboardingStatus | null, hasPin: boolean, livenessFlag = true) => decideResume({ session: S, status, sessionRejected: false, local: { livenessFlag, hasPin } });
describe("launch / relaunch: a replacement-pending session reaches the PIN screen, never the ordinary unlock", () => {
  it("pending with a LOCAL PIN copy on the phone (a reinstall that kept it): the PIN screen, not 'ready' (the unlock loop is gone)", () => {
    expect(resume(status({ deviceReplacementPending: true, deviceReplacementPath: "pin" }), true)).toEqual({ kind: "step", route: "EnterPin", phone: S.phone });
  });
  it("pending with NO local PIN: the PIN screen as before", () => { expect(resume(status({ deviceReplacementPending: true, deviceReplacementPath: "pin" }), false)).toEqual({ kind: "step", route: "EnterPin", phone: S.phone }); });
  it("pending takes priority over every other decision, including a stage that would otherwise send the customer to an earlier step's screen or a verified PIN", () => {
    for (const stage of ["identity", "liveness", "pin", "complete"] as const) expect(resume(status({ stage, deviceReplacementPending: true, pinVerifiedThisSession: true }), true).kind).toBe("step");
    expect(resume(status({ stage: "complete", deviceReplacementPending: true, pinVerifiedThisSession: true }), true)).toMatchObject({ route: "EnterPin" });
  });
  it("the three paths (pin, recovery, unavailable) all land on the PIN screen, which shows the right message and no PIN box for the last two", () => {
    for (const path of ["pin", "recovery", "unavailable"] as const) expect(resume(status({ deviceReplacementPending: true, deviceReplacementPath: path }), true)).toMatchObject({ route: "EnterPin" });
    expect(replacementMessageFor("recovery")).toBeTruthy(); expect(replacementMessageFor("unavailable")).toBeTruthy(); expect(replacementMessageFor("pin")).toBeNull();
  });
  it("a NORMAL returning customer (not pending, local PIN) is unchanged: 'ready'; a normal new phone (no local PIN, account has a PIN) is unchanged: the PIN screen", () => {
    expect(resume(status(), true)).toEqual({ kind: "ready" }); expect(resume(status({ deviceReplacementPending: false }), true)).toEqual({ kind: "ready" });
    expect(resume(status(), false)).toEqual({ kind: "step", route: "EnterPin", phone: S.phone });
  });
  it("an EXPIRED code leaves the server answering 'not pending' (it is derived from a fresh code): the app falls back to its ordinary decisions, and the server still refuses everything bound-phone-only", () => {
    expect(resume(status({ deviceReplacementPending: false, pinVerifiedThisSession: false }), true)).toEqual({ kind: "ready" });
  });
  it("an existing device (the account's own bound phone) is never 'pending': the flag is absent or false, so nothing changes for it", () => {
    expect(isDeviceReplacementPending(status())).toBe(false); expect(resume(status(), true)).toEqual({ kind: "ready" });
  });
  it("the client cannot make itself pending or not pending: only the explicit server answer true counts (a string or a number does not)", () => {
    expect(isDeviceReplacementPending(status({ deviceReplacementPending: "true" as unknown as boolean }))).toBe(false); expect(resume(status({ deviceReplacementPending: 1 as unknown as boolean }), true)).toEqual({ kind: "ready" });
  });
  it("a rejected session (401) is still signed out, whatever the flag", () => { expect(decideResume({ session: S, status: null, sessionRejected: true, local: { livenessFlag: true, hasPin: true } })).toEqual({ kind: "signed_out" }); });
});

describe("a status lookup FAILURE never routes into the ordinary screens by itself", () => {
  it("after a phone code: no answer goes to the PIN screen (which checks again), never to the app; a verified answer still reaches the app; an unverified one goes to the PIN screen", () => {
    expect(readyDestination(null)).toBe("EnterPin"); expect(readyDestination(status({ pinVerifiedThisSession: true }))).toBe("MainTabs");
    expect(readyDestination(status({ pinVerifiedThisSession: false }))).toBe("EnterPin"); expect(readyDestination(status({ pinEnrolled: false, pinVerifiedThisSession: true }))).toBe("EnterPin");
  });
  it("on the unlock screen when the device check could not be completed: no answer = retry (an understandable message, nothing entered); pending = the PIN screen; a clean answer continues", () => {
    expect(gateWhenDeviceCheckSkipped(null)).toBe("retry"); expect(gateWhenDeviceCheckSkipped(status({ deviceReplacementPending: true }))).toBe("enter_pin");
    expect(gateWhenDeviceCheckSkipped(status())).toBe("continue"); expect(gateWhenDeviceCheckSkipped(status({ deviceReplacementPending: false }))).toBe("continue");
  });
  it("the launch decision itself is unchanged when the server cannot be reached (the unlock screen now holds the gate), so the existing offline resume behaviour is preserved", () => {
    expect(resume(null, true)).toEqual({ kind: "ready" }); expect(resume(null, false)).toEqual({ kind: "step", route: "CreatePin", phone: S.phone }); expect(resume(null, true, false)).toEqual({ kind: "step", route: "VerifyIdentity", phone: S.phone });
  });
});
