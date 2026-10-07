import { describe, it, expect } from "vitest";
import { normalizeNigerianMobile as serverNormalize } from "../../src/lib/phoneNumber";
// The app's own pure modules — no React Native imports, so they run in node.
import { normalizeNigerianMobile as appNormalize, cleanPhoneInput } from "../../../src/lib/phoneNumber";
import { pickContactWith, numbersFromContact, type ContactsModule } from "../../../src/lib/contactNumbers";
import { describePurchaseOutcome } from "../../../src/lib/purchaseOutcome";

// Pure behaviour behind the Airtime/Data screens: phone rules (client and
// server must agree), the contact picker's permission/number branches, and
// what the screens do with a 2xx answer. Needs no database and no phone.

describe("Nigerian mobile number rules — the app and the server agree", () => {
  const accepted: [string, string][] = [
    ["08012345678", "08012345678"],
    ["+2348012345678", "08012345678"],
    ["2348012345678", "08012345678"],
    ["0803 123 4567", "08031234567"],
    ["(0803)-123-4567", "08031234567"],
    ["07012345678", "07012345678"],
    ["09012345678", "09012345678"],
    ["09112345678", "09112345678"],
  ];
  for (const [input, expected] of accepted) {
    it(`accepts "${input}" as ${expected}`, () => {
      expect(serverNormalize(input)).toBe(expected);
      expect(appNormalize(input)).toBe(expected);
    });
  }

  const rejected = ["", "0801234567", "080123456789", "08812345678", "06012345678", "0801234567a", "+2348012345", "+44 7911 123456", "abc", "00000000000", "08212345678"];
  for (const input of rejected) {
    it(`rejects "${input}"`, () => {
      expect(serverNormalize(input)).toBeNull();
      expect(appNormalize(input)).toBeNull();
    });
  }

  it("rejects non-strings", () => {
    expect(serverNormalize(undefined)).toBeNull();
    expect(serverNormalize(8012345678)).toBeNull();
    expect(serverNormalize({})).toBeNull();
    expect(appNormalize(null)).toBeNull();
  });

  it("cleanPhoneInput keeps digits and one leading plus", () => {
    expect(cleanPhoneInput("0803 123-4567")).toBe("08031234567");
    expect(cleanPhoneInput(" +234 803 123 4567")).toBe("+2348031234567");
    expect(cleanPhoneInput("08a0b3")).toBe("0803");
  });
});

describe("contact picking — permission states, numbers and fallbacks", () => {
  const contact = (phones: { number: string; label?: string }[], name = "Ada Obi") => ({ name, phoneNumbers: phones });
  const fake = (over: Partial<ContactsModule> & { picked?: ReturnType<typeof contact> | null }): ContactsModule & { calls: string[] } => {
    const calls: string[] = [];
    return {
      calls,
      getPermissionsAsync: async () => { calls.push("get"); return { granted: true }; },
      requestPermissionsAsync: async () => { calls.push("request"); return { granted: true }; },
      presentContactPickerAsync: async () => { calls.push("pick"); return over.picked === undefined ? contact([{ number: "0803 123 4567" }]) : over.picked; },
      ...over,
    } as ContactsModule & { calls: string[] };
  };

  it("Android, permission already granted: opens the picker and normalises the number", async () => {
    const m = fake({});
    const r = await pickContactWith(m, "android");
    expect(r).toEqual({ kind: "picked", name: "Ada Obi", numbers: [{ label: "mobile", number: "08031234567", display: "08031234567" }] });
    expect(m.calls).toEqual(["get", "pick"]);
  });

  it("Android, not yet granted: asks once, then opens the picker", async () => {
    const m = fake({ getPermissionsAsync: async () => ({ granted: false, canAskAgain: true }) });
    const r = await pickContactWith(m, "android");
    expect(r.kind).toBe("picked");
    expect(m.calls).toEqual(["request", "pick"]);
  });

  it("Android, permission refused when asked: denied (can ask again), picker never opens", async () => {
    const m = fake({ getPermissionsAsync: async () => ({ granted: false, canAskAgain: true }), requestPermissionsAsync: async () => ({ granted: false, canAskAgain: true }) });
    expect(await pickContactWith(m, "android")).toEqual({ kind: "denied", canAskAgain: true });
    expect(m.calls).not.toContain("pick");
  });

  it("Android, previously denied with 'don't ask again': no prompt is attempted, the Settings hint is returned", async () => {
    const m = fake({ getPermissionsAsync: async () => ({ granted: false, canAskAgain: false }) });
    expect(await pickContactWith(m, "android")).toEqual({ kind: "denied", canAskAgain: false });
    expect(m.calls).toEqual([]);
  });

  it("Android, refused with 'don't ask again' on the prompt itself: denied, cannot ask again", async () => {
    const m = fake({ getPermissionsAsync: async () => ({ granted: false, canAskAgain: true }), requestPermissionsAsync: async () => ({ granted: false, canAskAgain: false }) });
    expect(await pickContactWith(m, "android")).toEqual({ kind: "denied", canAskAgain: false });
  });

  it("permission changed later in Settings: the next tap re-reads the permission and now works", async () => {
    let granted = false;
    const m = fake({ getPermissionsAsync: async () => ({ granted, canAskAgain: false }) });
    expect((await pickContactWith(m, "android")).kind).toBe("denied");
    granted = true; // customer turned it on in Settings
    expect((await pickContactWith(m, "android")).kind).toBe("picked");
  });

  it("iOS: the system picker needs no permission, so none is requested", async () => {
    const m = fake({ getPermissionsAsync: async () => ({ granted: false, canAskAgain: false }) });
    expect((await pickContactWith(m, "ios")).kind).toBe("picked");
    expect(m.calls).toEqual(["pick"]);
  });

  it("customer backs out of the picker: cancelled, nothing changes", async () => {
    expect(await pickContactWith(fake({ picked: null }), "android")).toEqual({ kind: "cancelled" });
  });

  it("a contact with several numbers returns every distinct mobile number, formatted, for the customer to choose", async () => {
    const r = await pickContactWith(fake({ picked: contact([
      { number: "+234 803 123 4567", label: "mobile" },
      { number: "0803 123 4567", label: "home" },        // same number, different spelling → once
      { number: "0902-345-6789", label: "work" },
      { number: "01 234 5678", label: "landline" },       // not a mobile number → dropped
    ]) }), "android");
    expect(r.kind).toBe("picked");
    if (r.kind === "picked") expect(r.numbers.map((n) => n.number)).toEqual(["08031234567", "09023456789"]);
  });

  it("a contact with no usable number: no_number (manual entry stays available)", async () => {
    expect(await pickContactWith(fake({ picked: contact([{ number: "01 234 5678" }], "Landline Co") }), "android")).toEqual({ kind: "no_number", name: "Landline Co" });
    expect(await pickContactWith(fake({ picked: { name: "Nobody", phoneNumbers: [] } }), "android")).toEqual({ kind: "no_number", name: "Nobody" });
    expect(numbersFromContact({})).toEqual([]);
  });

  it("a native failure never throws into the screen: unavailable", async () => {
    const m = fake({ presentContactPickerAsync: async () => { throw new Error("native module missing"); } });
    expect(await pickContactWith(m, "android")).toEqual({ kind: "unavailable" });
  });
});

describe("what a purchase answer means — the success screen is only for real successes", () => {
  it("a fresh 201 purchase is a success", () => {
    expect(describePurchaseOutcome({ success: true })).toEqual({ kind: "success" });
  });
  it("an idempotent replay of a SUCCESSFUL purchase is a success", () => {
    expect(describePurchaseOutcome({ success: true, status: "success", idempotentReplay: true }).kind).toBe("success");
  });
  it("a purchase held for manual review (202) is pending, never success, and says no money left the wallet", () => {
    const o = describePurchaseOutcome({ success: true, requiresManualReview: true, message: "x" });
    expect(o.kind).toBe("pending");
    if (o.kind === "pending") expect(o.message).toMatch(/No money has left your wallet/);
  });
  it("a replay of a still-processing purchase (202) is pending", () => {
    expect(describePurchaseOutcome({ success: true, status: "pending", idempotentReplay: true }).kind).toBe("pending");
    expect(describePurchaseOutcome({ success: true, status: "processing" }).kind).toBe("pending");
  });
  it("a replay of a purchase that failed (success:false) is failed", () => {
    expect(describePurchaseOutcome({ success: false, status: "failed", requiresRetry: true, idempotentReplay: true }).kind).toBe("failed");
  });
  it("a replay of a reversed purchase is failed and says the money was returned", () => {
    const o = describePurchaseOutcome({ success: true, status: "reversed", idempotentReplay: true });
    expect(o.kind).toBe("failed");
    if (o.kind === "failed") expect(o.message).toMatch(/returned to your wallet/);
  });
  it("an empty answer is never treated as success", () => {
    expect(describePurchaseOutcome(null).kind).toBe("failed");
    expect(describePurchaseOutcome(undefined).kind).toBe("failed");
  });
});
