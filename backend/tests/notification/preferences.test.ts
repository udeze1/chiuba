import { describe, it, expect, beforeAll } from "vitest";
import { supabase } from "../../src/lib/supabase";
import { generateNotification } from "../../src/lib/notificationDecisionEngine";
import { createTestUser, type TestUser } from "../helpers/testUser";

async function setPreference(userId: string, category: string, channel: string, enabled: boolean) {
  await supabase.from("notification_preferences").upsert(
    { user_id: userId, category, channel, enabled, updated_at: new Date().toISOString() },
    { onConflict: "user_id,category,channel" }
  );
}

// Covers: notification preferences (Preference Gate, Section 8) — both the
// "suppress entirely" case and the "skip one disabled channel, still send
// on the other" case, including the ladder-tier edge case where the
// PRIMARY channel specifically is the one disabled.
describe("Preference Gate", () => {
  let user: TestUser;

  beforeAll(async () => {
    user = await createTestUser("prefs", { withPhone: true });
  });

  it("suppresses generation when every channel the tier would use is disabled", async () => {
    await setPreference(user.userId, "transaction_alerts", "push", false);
    await setPreference(user.userId, "transaction_alerts", "sms", false);

    const result = await generateNotification({
      userId: user.userId,
      canonicalEventId: "MM-01", // high tier: push (primary) + sms (secondary)
      occurrenceKey: `prefs-suppress-${Date.now()}`,
      templateVariables: { amount: "500" },
    });

    expect(result.outcome).toBe("suppressed");
    if (result.outcome !== "suppressed") return;
    expect(result.reason).toBe("preference_disabled");

    const { data: suppression } = await supabase
      .from("notification_suppressions")
      .select("reason")
      .eq("user_id", user.userId)
      .eq("event_type", "MM-01")
      .eq("reason", "preference_disabled")
      .limit(1)
      .maybeSingle();
    expect(suppression).not.toBeNull();

    // Re-enable for the rest of the suite.
    await setPreference(user.userId, "transaction_alerts", "push", true);
    await setPreference(user.userId, "transaction_alerts", "sms", true);
  });

  it("still generates when only the secondary channel is enabled, and starts on that channel", async () => {
    await setPreference(user.userId, "transaction_alerts", "push", false); // primary disabled
    await setPreference(user.userId, "transaction_alerts", "sms", true);   // secondary enabled

    const result = await generateNotification({
      userId: user.userId,
      canonicalEventId: "MM-01",
      occurrenceKey: `prefs-primary-disabled-${Date.now()}`,
      templateVariables: { amount: "750" },
    });

    expect(result.outcome).toBe("generated");
    if (result.outcome !== "generated") return;
    expect(result.deliveryIds.length).toBe(1); // ladder tier — only one role starts immediately

    const { data: delivery } = await supabase
      .from("notification_deliveries")
      .select("channel, channel_role")
      .eq("id", result.deliveryIds[0])
      .maybeSingle();

    // Primary (push) was disabled, so the ladder should have started on the
    // next enabled role (sms/secondary) instead of creating nothing.
    expect(delivery?.channel).toBe("sms");
    expect(delivery?.channel_role).toBe("secondary");

    await setPreference(user.userId, "transaction_alerts", "push", true);
  });

  it("respects per-channel preference for mirror tiers too, skipping only the disabled channel", async () => {
    await setPreference(user.userId, "low_balance", "push", false);

    const result = await generateNotification({
      userId: user.userId,
      canonicalEventId: "MM-17", // low tier, mirrors in_app + push
      occurrenceKey: `prefs-mirror-${Date.now()}`,
      templateVariables: {},
    });

    expect(result.outcome).toBe("generated");
    if (result.outcome !== "generated") return;

    const { data: deliveries } = await supabase
      .from("notification_deliveries")
      .select("channel")
      .in("id", result.deliveryIds);

    const channels = (deliveries ?? []).map((d) => d.channel).sort();
    expect(channels).toEqual(["in_app"]); // push skipped, in_app (always-on) kept

    await setPreference(user.userId, "low_balance", "push", true);
  });
});
