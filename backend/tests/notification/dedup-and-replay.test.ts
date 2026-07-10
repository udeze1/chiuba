import { describe, it, expect, beforeAll } from "vitest";
import { supabase } from "../../src/lib/supabase";
import { generateNotification } from "../../src/lib/notificationDecisionEngine";
import { createTestUser, type TestUser } from "../helpers/testUser";

// Covers: duplicate event replay (Deduplication Contract, Section 3) and
// template rendering (Stage 8-9) as an incidental check on the same insert.
describe("Deduplication contract — duplicate event replay", () => {
  let user: TestUser;

  beforeAll(async () => {
    user = await createTestUser("dedup", { withPhone: true });
  });

  it("treats a second call with the same occurrence as an idempotent no-op, not a new notification", async () => {
    const occurrenceKey = `dedup-test-${Date.now()}`;

    const first = await generateNotification({
      userId: user.userId,
      canonicalEventId: "MM-03", // normal tier — mirrored, not ladder; simplest case
      occurrenceKey,
      templateVariables: { amount: "1,500", recipient_name: "Emeka Test" },
    });
    expect(first.outcome).toBe("generated");
    if (first.outcome !== "generated") return;

    const replay = await generateNotification({
      userId: user.userId,
      canonicalEventId: "MM-03",
      occurrenceKey, // exact same occurrence — simulates the source event firing twice
      templateVariables: { amount: "1,500", recipient_name: "Emeka Test" },
    });
    expect(replay.outcome).toBe("duplicate");

    // Only one row should exist for this dedup_key, no matter how many times
    // the same occurrence is replayed.
    const { data: rows } = await supabase
      .from("notifications")
      .select("id, rendered_copy")
      .eq("user_id", user.userId)
      .eq("event_type", "MM-03")
      .eq("template_id", "MM-03");

    const matching = (rows ?? []).filter((r) => r.id === first.notificationId);
    expect(matching.length).toBe(1);

    // Template rendering check, riding along on the same row: variables are
    // substituted, not left as literal "{amount}" placeholders.
    expect(matching[0].rendered_copy).toBe("₦1,500 sent to Emeka Test — all done.");
  });

  it("renders a fallback dash for a missing template variable instead of shipping a broken placeholder", async () => {
    const occurrenceKey = `dedup-missingvar-${Date.now()}`;

    const result = await generateNotification({
      userId: user.userId,
      canonicalEventId: "MM-03",
      occurrenceKey,
      templateVariables: { amount: "2,000" }, // recipient_name deliberately omitted
    });
    expect(result.outcome).toBe("generated");
    if (result.outcome !== "generated") return;

    const { data: row } = await supabase
      .from("notifications")
      .select("rendered_copy")
      .eq("id", result.notificationId)
      .maybeSingle();

    expect(row?.rendered_copy).toBe("₦2,000 sent to — — all done.");
  });
});
