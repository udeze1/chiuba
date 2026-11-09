import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

// When the app is closed or reloaded in the middle of onboarding, App.tsx reopens straight on the screen where the customer stopped and passes the saved phone number through
// AppNavigator's initialPhoneNumber. A screen that reads route.params.phoneNumber crashes ("Cannot read property 'phoneNumber' of undefined") unless the navigator hands it that
// parameter. LivenessCheck had no initialParams (found on the iPhone, 2026-11-07). This guard keeps EVERY resumable screen covered, and keeps the launch decision on the
// server-backed path (decideResume) rather than on a local flag.
const ROOT = path.join(__dirname, "..", "..", "..");
const read = (...p: string[]) => fs.readFileSync(path.join(ROOT, ...p), "utf8");
const nav = read("src", "navigation", "AppNavigator.tsx"); const app = read("App.tsx"); const auth = read("src", "context", "AuthProvider.tsx");
const RESUMABLE = ["VerifyIdentity", "LivenessCheck", "CreatePin"];

describe("resuming onboarding after a restart", () => {
  it("App.tsx can reopen on each outstanding step", () => { for (const s of RESUMABLE) expect(app, s).toContain(`"${s}"`); });
  for (const screen of RESUMABLE) {
    it(`${screen} receives the saved phone number when it is the first screen shown`, () => {
      const i = nav.indexOf(`name="${screen}"`); expect(i).toBeGreaterThan(-1);
      expect(nav.slice(i, nav.indexOf("/>", i))).toMatch(/initialParams=\{initialPhoneNumber \? \{ phoneNumber: initialPhoneNumber \} : undefined\}/);
    });
    it(`${screen} screen reads its phone number from route params (so it needs them)`, () => { expect(read("src", "screens", "onboarding", `${screen === "VerifyIdentity" ? "VerifyIdentity" : screen}Screen.tsx`)).toMatch(/route\.params/); });
  }
  it("the pending phone offered to the navigator covers all three resumable steps", () => { expect(app).toMatch(/pendingIdentityPhone \?\? pendingLivenessPhone \?\? pendingPinPhone/); });
  it("launch decisions come from the server-backed decideResume, not from a local flag alone", () => {
    expect(auth).toContain("decideResume"); expect(auth).toContain("fetchOnboardingStatus");
    expect(auth).not.toMatch(/if \(!livenessDone\)/);                 // the old local-flag-only branch is gone
  });
  it("every onboarding screen that finishes a step asks the server what is next instead of assuming", () => {
    for (const s of ["VerifyNumberScreen", "VerifyIdentityScreen"]) expect(read("src", "screens", "onboarding", `${s}.tsx`), s).toContain("nextScreenAfter");
    for (const s of ["LivenessCheckScreen", "CreatePinScreen"]) expect(read("src", "screens", "onboarding", `${s}.tsx`), s).toContain("isOrderError");
  });
  it("the PIN screens no longer derive or send a server password from the PIN", () => {
    expect(read("src", "screens", "onboarding", "CreatePinScreen.tsx")).not.toContain("derivePassword");
    expect(read("src", "screens", "account", "ChangePinScreen.tsx")).not.toContain("derivePassword");
  });
});
