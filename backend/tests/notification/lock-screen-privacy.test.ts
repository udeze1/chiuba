import { describe, it, expect, afterEach, vi } from "vitest";
import { supabase } from "../../src/lib/supabase";
import { generateNotification } from "../../src/lib/notificationDecisionEngine";
import { sendViaChannel } from "../../src/lib/notificationQueue";
import { notificationProviders } from "../../src/lib/notificationProviders";
import { NOTIFICATION_TEMPLATES } from "../../src/lib/notificationTemplates";
import {
  LOCK_SCREEN_COPY, GENERIC_LOCK_SCREEN_COPY, containsAmount, lockScreenSafeCopy,
} from "../../src/lib/lockScreenPrivacy";
import { createTestUser } from "../helpers/testUser";
import { drainUntilProcessed, DAYTIME_WAT } from "../helpers/drainQueue";

afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

describe("R-1 lock-screen privacy — copy rules", () => {
  const withAmount = Object.entries(NOTIFICATION_TEMPLATES).filter(([, t]) => t.copy.includes("₦"));

  it("detects naira amounts in every common form and leaves ordinary text alone", () => {
    for (const s of ["₦50,000", "sent you ₦500.", "N5000", "NGN 2,500", "50,000 naira", "₦ 100"]) expect(containsAmount(s)).toBe(true);
    for (const s of ["Chibueze sent you a transfer.", "Your 2nd contribution is due 5 Nov", "Ngozi paid in", "3 days to go"]) expect(containsAmount(s)).toBe(false);
  });

  it("every template that contains an amount has a hand-written amount-free lock-screen version", () => {
    expect(withAmount.length).toBeGreaterThan(40);
    for (const [id] of withAmount) expect(LOCK_SCREEN_COPY[id], `${id} has no lock-screen copy`).toBeTruthy();
  });

  it("each lock-screen version has no amount and only uses variables its template defines", () => {
    for (const [id, copy] of Object.entries(LOCK_SCREEN_COPY)) {
      expect(containsAmount(copy), `${id} still shows an amount`).toBe(false);
      const template = NOTIFICATION_TEMPLATES[id];
      expect(template, `${id} is not a real template`).toBeTruthy();
      const used = [...copy.matchAll(/\{(\w+)\}/g)].map((m) => m[1]);
      for (const v of used) expect(template.variables, `${id} uses {${v}}`).toContain(v);
      // Money variables must never reach the lock screen.
      for (const v of used) expect(/amount|balance|shortfall|total|net/.test(v), `${id} uses money variable {${v}}`).toBe(false);
    }
  });

  it("keeps the person's name and context but hides the amount (the product example)", () => {
    const full = NOTIFICATION_TEMPLATES["MM-04"].copy.replace("{sender_name}", "Chibueze").replace("{amount}", "50,000");
    expect(full).toMatch(/Chibueze.*₦50,000/);
    const safe = lockScreenSafeCopy("MM-04", { sender_name: "Chibueze", amount: "50,000" }, full);
    expect(safe).toBe("Chibueze just sent you a transfer. It’s already in your wallet.");
    expect(safe).toContain("Chibueze");
    expect(containsAmount(safe)).toBe(false);
  });

  it("falls back to generic copy if an amount sneaks in via a variable or an unknown template", () => {
    expect(lockScreenSafeCopy("MM-03", { recipient_name: "Ada ₦5,000" }, "x")).toBe(GENERIC_LOCK_SCREEN_COPY);
    expect(lockScreenSafeCopy("ZZ-99", {}, "You received ₦20,000 today")).toBe(GENERIC_LOCK_SCREEN_COPY);
    expect(lockScreenSafeCopy("ZZ-99", {}, "Welcome back")).toBe("Welcome back");
  });
});

describe("R-1 lock-screen privacy — what actually leaves the app", () => {
  it("the last-line safety net blocks an amount on every outbound channel", async () => {
    const push = vi.spyOn(notificationProviders, "sendPush");
    const sms = vi.spyOn(notificationProviders, "sendSMS");
    const email = vi.spyOn(notificationProviders, "sendEmail");
    await sendViaChannel("push", "ExponentPushToken[zz-x]", "You received ₦50,000", "n1");
    await sendViaChannel("sms", "+2348000000000", "You received ₦50,000", "n1");
    await sendViaChannel("email", "a@b.test", "You received ₦50,000", "n1");
    expect(push.mock.calls[0][0].body).toBe(GENERIC_LOCK_SCREEN_COPY);
    expect(sms.mock.calls[0][0].message).toBe(GENERIC_LOCK_SCREEN_COPY);
    expect(email.mock.calls[0][0].body).toBe(GENERIC_LOCK_SCREEN_COPY);
  });

  it("end to end: the push body has the name but no amount, the push data carries only the id, and the in-app copy keeps the amount", async () => {
    const user = await createTestUser("lockscreen", { withDeviceToken: true });
    const tag = `${Date.now()}`;
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(DAYTIME_WAT);
    const spy = vi.spyOn(notificationProviders, "sendPush")
      .mockResolvedValue({ success: true, providerReference: "PUSH-MOCK-1", status: "sent", failedReason: null });

    const r = await generateNotification({
      userId: user.userId, canonicalEventId: "MM-04", occurrenceKey: `lockscreen-${tag}`,
      templateVariables: { sender_name: "Chibueze", amount: "50,000" },
    });
    expect(r.outcome).toBe("generated");
    if (r.outcome !== "generated") return;
    await drainUntilProcessed(r.deliveryIds[0]);

    const mine = spy.mock.calls.map((c) => c[0]).filter((p) => (p.data as { notificationId?: string })?.notificationId === r.notificationId);
    expect(mine).toHaveLength(1);
    expect(mine[0].body).toContain("Chibueze");
    expect(containsAmount(mine[0].body)).toBe(false);
    expect(mine[0].title).toBe("CHiUBA");
    expect(Object.keys(mine[0].data ?? {})).toEqual(["notificationId"]); // nothing else is shipped to the device

    const { data: stored } = await supabase.from("notifications").select("rendered_copy").eq("id", r.notificationId).maybeSingle();
    expect(stored?.rendered_copy).toMatch(/₦50,000/); // the authenticated in-app inbox still shows the real amount
  }, 120_000);
});
