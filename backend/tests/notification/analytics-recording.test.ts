import { describe, it, expect } from "vitest";
import { supabase } from "../../src/lib/supabase";
import { generateNotification } from "../../src/lib/notificationDecisionEngine";
import { processNotificationQueue } from "../../src/lib/notificationQueue";
import { createTestUser } from "../helpers/testUser";

// Covers: analytics recording. There's no separate notification_analytics
// table (confirmed via schema check) — the funnel data IS the delivery
// lifecycle on notification_deliveries itself (queued → sent → delivered →
// opened → clicked, Section 3), so "analytics recording" means: are the
// right fields populated at the right transitions. opened_at/clicked are
// client-driven (an open/click webhook) and genuinely not built yet — not
// tested here since nothing in this pass claims to set them.
describe("Analytics recording (delivery lifecycle fields)", () => {
  it("records sent_at and a 'sent' status on a successful dispatch", async () => {
    const user = await createTestUser("analytics-success", { withPhone: true, withDeviceToken: true });
    const before = new Date();

    const result = await generateNotification({
      userId: user.userId,
      canonicalEventId: "MM-01",
      occurrenceKey: `analytics-success-${Date.now()}`,
      templateVariables: { amount: "25" },
    });
    expect(result.outcome).toBe("generated");
    if (result.outcome !== "generated") return;

    await processNotificationQueue(50);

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

    const result = await generateNotification({
      userId: user.userId,
      canonicalEventId: "MM-03", // normal tier — in_app is the primary channel
      occurrenceKey: `analytics-inapp-${Date.now()}`,
      templateVariables: { amount: "40", recipient_name: "Test" },
    });
    expect(result.outcome).toBe("generated");
    if (result.outcome !== "generated") return;

    await processNotificationQueue(50);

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

    const result = await generateNotification({
      userId: unreachable.userId,
      canonicalEventId: "MM-14", // normal tier: in_app + push — push has no target
      occurrenceKey: `analytics-failure-${Date.now()}`,
      templateVariables: { balance: "500", amount: "1,000", date: "Friday" },
    });
    expect(result.outcome).toBe("generated");
    if (result.outcome !== "generated") return;

    await processNotificationQueue(50);

    const { data: deliveries } = await supabase
      .from("notification_deliveries")
      .select("channel, status, failed_reason")
      .in("id", result.deliveryIds);

    const push = deliveries?.find((d) => d.channel === "push");
    expect(push?.status).toBe("failed");
    expect(push?.failed_reason).toMatch(/no delivery target/);
  });
});
