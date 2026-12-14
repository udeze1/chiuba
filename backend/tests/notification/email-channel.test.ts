import { describe, it, expect, afterEach, vi } from "vitest";
import { supabase } from "../../src/lib/supabase";
import { generateNotification } from "../../src/lib/notificationDecisionEngine";
import { notificationProviders } from "../../src/lib/notificationProviders";
import { createTestUser, type TestUser } from "../helpers/testUser";
import { drainNotification } from "../helpers/drainQueue";

async function setPreference(userId: string, category: string, channel: string, enabled: boolean) {
  await supabase.from("notification_preferences").upsert(
    { user_id: userId, category, channel, enabled, updated_at: new Date().toISOString() },
    { onConflict: "user_id,category,channel" }
  );
}

// Covers: email wired into the Decision Engine (RL-01, SR-13 only — a
// narrow allowlist, not a tier-wide channel), real recipient resolution
// (users.email, replacing the old hardcoded "MOCK-TARGET"), and the
// escalateToNextRole hardening this required (email must never be
// misread as a tier's own ladder channel).
describe("Email channel (RL-01, SR-13 — supplementary, not tier-wide)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("RL-01 (welcome) generates a real email delivery targeting the user's real users.email, not a placeholder", async () => {
    const user = await createTestUser("email-rl01", { withPhone: true, withDeviceToken: true });
    // email defaults to disabled (CHANNEL_DEFAULT_ENABLED.email = false, an
    // opt-in channel) — explicit opt-in required, same as any real user
    // would need to do in Settings before this delivery is ever created.
    await setPreference(user.userId, "promotions", "email", true); // RL-01's preferenceCategory

    const spy = vi.spyOn(notificationProviders, "sendEmail");

    const result = await generateNotification({
      userId: user.userId,
      canonicalEventId: "RL-01",
      occurrenceKey: `email-rl01-${Date.now()}`,
      templateVariables: { first_name: "Test" },
    });
    expect(result.outcome).toBe("generated");
    if (result.outcome !== "generated") return;

    const { data: emailDelivery } = await supabase
      .from("notification_deliveries")
      .select("id, channel, channel_role, next_retry_at")
      .in("id", result.deliveryIds)
      .eq("channel", "email")
      .maybeSingle();
    expect(emailDelivery).not.toBeNull();
    expect(emailDelivery?.channel_role).toBe("secondary");
    // Never quiet-hours-deferred, unlike push/sms/whatsapp — see the real
    // reasoning in notificationDecisionEngine.ts's own comment.
    expect(emailDelivery?.next_retry_at).toBeNull();

    await drainNotification(result.notificationId);

    expect(spy).toHaveBeenCalledTimes(1);
    // The real fix under test: the target must be the test user's actual
    // email (already populated in users.email at registration), never the
    // old hardcoded "MOCK-TARGET" string.
    expect(spy.mock.calls[0][0].emailAddress).toBe(user.email);
    expect(spy.mock.calls[0][0].emailAddress).not.toBe("MOCK-TARGET");

    const { data: afterDispatch } = await supabase
      .from("notification_deliveries")
      .select("status, sent_at")
      .eq("id", emailDelivery!.id)
      .single();
    expect(afterDispatch.status).toBe("sent");
    expect(afterDispatch.sent_at).not.toBeNull();
  });

  it("SR-13 (PIN changed) generates a real email delivery alongside its normal push delivery, unaffected", async () => {
    const user = await createTestUser("email-sr13", { withPhone: true, withDeviceToken: true });
    await setPreference(user.userId, "security_alerts", "email", true); // SR-13's preferenceCategory

    const spy = vi.spyOn(notificationProviders, "sendEmail");

    const result = await generateNotification({
      userId: user.userId,
      canonicalEventId: "SR-13", // critical tier — push is still primary, unaffected by this change
      occurrenceKey: `email-sr13-${Date.now()}`,
      templateVariables: {},
    });
    expect(result.outcome).toBe("generated");
    if (result.outcome !== "generated") return;

    // Critical is a ladder tier — only the push/primary row is created up
    // front (result.deliveryIds), same as before this change. The email
    // row is created alongside it, independently, not part of the ladder.
    const pushDelivery = await supabase.from("notification_deliveries").select("channel, channel_role").in("id", result.deliveryIds).eq("channel", "push").maybeSingle();
    expect(pushDelivery.data?.channel_role).toBe("primary"); // push remains primary — unchanged

    const { data: allDeliveries } = await supabase
      .from("notification_deliveries")
      .select("channel, channel_role")
      .eq("notification_id", result.notificationId);
    const emailDelivery = allDeliveries?.find((d) => d.channel === "email");
    expect(emailDelivery).toBeDefined();
    expect(emailDelivery?.channel_role).toBe("secondary");

    await drainNotification(result.notificationId);
    expect(spy.mock.calls[0][0].emailAddress).toBe(user.email);

    // Push dispatched normally too — existing behavior genuinely untouched.
    const { data: pushAfter } = await supabase
      .from("notification_deliveries")
      .select("status")
      .in("id", result.deliveryIds)
      .eq("channel", "push")
      .maybeSingle();
    expect(pushAfter?.status).toBe("sent");
  });

  it("no other notification generates an email delivery, even with email preference explicitly enabled", async () => {
    const user = await createTestUser("email-none", { withPhone: true, withDeviceToken: true });
    // Explicitly opt in — proves the exclusion is by canonicalEventId
    // allowlist, not merely "nobody happens to have it enabled".
    await setPreference(user.userId, "transaction_alerts", "email", true);

    const result = await generateNotification({
      userId: user.userId,
      canonicalEventId: "MM-01", // high tier — not in EMAIL_ENABLED_EVENTS
      occurrenceKey: `email-none-${Date.now()}`,
      templateVariables: { amount: "500" },
    });
    expect(result.outcome).toBe("generated");
    if (result.outcome !== "generated") return;

    const { data: allDeliveries } = await supabase
      .from("notification_deliveries")
      .select("channel")
      .eq("notification_id", result.notificationId);
    expect((allDeliveries ?? []).map((d) => d.channel)).not.toContain("email");
  });

  it("respects the email preference toggle: RL-01 generates no email delivery when the user has explicitly disabled it", async () => {
    const user = await createTestUser("email-optout", { withPhone: true });
    await setPreference(user.userId, "promotions", "email", false); // RL-01's preferenceCategory

    const result = await generateNotification({
      userId: user.userId,
      canonicalEventId: "RL-01",
      occurrenceKey: `email-optout-${Date.now()}`,
      templateVariables: { first_name: "Test" },
    });
    expect(result.outcome).toBe("generated"); // in_app still guarantees delivery — never suppressed by this alone
    if (result.outcome !== "generated") return;

    const { data: allDeliveries } = await supabase
      .from("notification_deliveries")
      .select("channel")
      .eq("notification_id", result.notificationId);
    expect((allDeliveries ?? []).map((d) => d.channel)).not.toContain("email");
  });

  it("real bug regression: a failing email delivery exhausting its retry ladder never fabricates a phantom escalation to an unrelated channel (whatsapp)", { timeout: 120000 }, async () => {
    const user = await createTestUser("email-escalation-guard", { withPhone: true, withDeviceToken: true });
    await setPreference(user.userId, "security_alerts", "email", true);
    vi.spyOn(notificationProviders, "sendEmail").mockResolvedValue({
      success: false, providerReference: null, status: "failed", failedReason: "mock email failure (escalation-guard test)",
    });

    const result = await generateNotification({
      userId: user.userId,
      canonicalEventId: "SR-13", // critical — a real ladder tier, the exact case the bug required
      occurrenceKey: `email-escalation-guard-${Date.now()}`,
      templateVariables: {},
    });
    expect(result.outcome).toBe("generated");
    if (result.outcome !== "generated") return;

    // Critical's email retry ladder is 4 attempts (3 retries + initial,
    // same tier-based backoff every other critical channel uses). Drain it.
    for (let i = 0; i < 5; i++) {
      await drainNotification(result.notificationId);
      const { data: emailRow } = await supabase
        .from("notification_deliveries")
        .select("status, next_retry_at")
        .eq("notification_id", result.notificationId)
        .eq("channel", "email")
        .maybeSingle();
      if (emailRow?.status === "failed" && emailRow.next_retry_at) {
        await supabase.from("notification_deliveries").update({ next_retry_at: new Date(Date.now() - 1000).toISOString() })
          .eq("notification_id", result.notificationId).eq("channel", "email");
      } else if (emailRow?.status === "failed" && !emailRow.next_retry_at) {
        break; // terminally failed, ladder exhausted
      }
    }
    await drainNotification(result.notificationId); // one more pass in case the last retry needed picking up

    const { data: allDeliveries } = await supabase
      .from("notification_deliveries")
      .select("channel, channel_role, status")
      .eq("notification_id", result.notificationId);

    const email = allDeliveries?.find((d) => d.channel === "email");
    expect(email?.status).toBe("failed"); // exhausted, terminally — never escalated further, correctly

    // The real assertion: no whatsapp row was ever fabricated as a
    // consequence of the email channel's own exhausted ladder (the bug
    // this pass fixed in escalateToNextRole). Push's own real ladder is
    // separate and untouched — it dispatched successfully via mock and
    // never needed escalation itself.
    const whatsapp = allDeliveries?.find((d) => d.channel === "whatsapp");
    expect(whatsapp).toBeUndefined();
    const channelCounts = (allDeliveries ?? []).reduce<Record<string, number>>((acc, d) => {
      acc[d.channel] = (acc[d.channel] ?? 0) + 1;
      return acc;
    }, {});
    expect(channelCounts.push).toBe(1); // no duplicate/phantom push row either
  });
});
