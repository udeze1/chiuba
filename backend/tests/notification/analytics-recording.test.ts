import { describe, it, expect, afterEach, vi } from "vitest";
import { supabase } from "../../src/lib/supabase";
import { generateNotification } from "../../src/lib/notificationDecisionEngine";
import { drainNotification } from "../helpers/drainQueue";
import { createTestUser } from "../helpers/testUser";

// Covers: analytics recording. There's no separate notification_analytics
// table (confirmed via schema check) — the funnel data IS the delivery
// lifecycle on notification_deliveries itself (queued → sent → delivered →
// opened → clicked, Section 3), so "analytics recording" means: are the
// right fields populated at the right transitions. opened_at/clicked are
// client-driven (an open/click webhook) and genuinely not built yet — not
// tested here since nothing in this pass claims to set them.
//
// MM-01/MM-14 are push-primary and MM-03 is in_app-primary — none of the
// three are Critical tier, so none bypass quiet hours (only Critical does,
// see quiet-hours.test.ts). Push/sms/whatsapp are the "interruptive"
// channels quiet-hours deferral actually targets; in_app never is (it's
// passive — checking the app is never an interruption), which is why the
// in_app test below happened to be immune already. All three are pinned to
// a known daytime WAT instant regardless, for the same reason and using the
// same technique as quiet-hours.test.ts's own "does not defer during the
// day" case, so none of them depend on when the suite happens to run.
describe("Analytics recording (delivery lifecycle fields)", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("records sent_at and a 'sent' status on a successful dispatch", async () => {
    // createTestUser() derives its phone number from Date.now(), and
    // occurrenceKey feeds the dedup_key unique constraint — both need a
    // real, advancing clock for uniqueness across repeated runs, so both
    // run/are captured before time gets pinned below.
    const user = await createTestUser("analytics-success", { withPhone: true, withDeviceToken: true });
    const uniqueSuffix = Date.now();

    vi.useFakeTimers({ toFake: ["Date"] }); // real timers stay real, so Supabase network calls still resolve
    vi.setSystemTime(new Date("2026-07-10T10:00:00.000Z")); // 11:00 WAT — daytime
    const before = new Date(); // captured on the same fake timeline sent_at will use below

    const result = await generateNotification({
      userId: user.userId,
      canonicalEventId: "MM-01",
      occurrenceKey: `analytics-success-${uniqueSuffix}`,
      templateVariables: { amount: "25" },
    });
    expect(result.outcome).toBe("generated");
    if (result.outcome !== "generated") return;

    await drainNotification(result.notificationId);

    const { data: delivery } = await supabase
      .from("notification_deliveries")
      .select("status, sent_at, attempt_number")
      .eq("id", result.deliveryIds[0])
      .maybeSingle();

    expect(delivery?.status).toBe("sent");
    expect(delivery?.sent_at).not.toBeNull();
    expect(new Date(delivery!.sent_at!).getTime()).toBeGreaterThanOrEqual(before.getTime());
    expect(delivery?.attempt_number).toBe(1); // succeeded on the first attempt — never incremented
  });

  it("records delivered_at for in_app deliveries, which resolve instantly (no external send step)", async () => {
    const user = await createTestUser("analytics-inapp", { withPhone: true });
    const uniqueSuffix = Date.now();

    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-07-10T10:00:00.000Z"));

    const result = await generateNotification({
      userId: user.userId,
      canonicalEventId: "MM-03", // normal tier — in_app is the primary channel
      occurrenceKey: `analytics-inapp-${uniqueSuffix}`,
      templateVariables: { amount: "40", recipient_name: "Test" },
    });
    expect(result.outcome).toBe("generated");
    if (result.outcome !== "generated") return;

    await drainNotification(result.notificationId);

    const { data: deliveries } = await supabase
      .from("notification_deliveries")
      .select("channel, status, delivered_at")
      .in("id", result.deliveryIds);

    const inApp = deliveries?.find((d) => d.channel === "in_app");
    expect(inApp?.status).toBe("delivered");
    expect(inApp?.delivered_at).not.toBeNull();
  });

  it("records failed_reason and status on a failed attempt, preserving the reason for later analysis", async () => {
    const unreachable = await createTestUser("analytics-failure", { withPhone: false, withDeviceToken: false });
    const uniqueSuffix = Date.now();

    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-07-10T10:00:00.000Z"));

    const result = await generateNotification({
      userId: unreachable.userId,
      canonicalEventId: "MM-14", // normal tier: in_app + push — push has no target
      occurrenceKey: `analytics-failure-${uniqueSuffix}`,
      templateVariables: { balance: "500", amount: "1,000", date: "Friday" },
    });
    expect(result.outcome).toBe("generated");
    if (result.outcome !== "generated") return;

    await drainNotification(result.notificationId);

    const { data: deliveries } = await supabase
      .from("notification_deliveries")
      .select("channel, status, failed_reason")
      .in("id", result.deliveryIds);

    const push = deliveries?.find((d) => d.channel === "push");
    expect(push?.status).toBe("failed");
    expect(push?.failed_reason).toMatch(/no delivery target/);
  });
});
