import { describe, it, expect, beforeAll } from "vitest";
import { supabase } from "../../src/lib/supabase";
import { generateNotification } from "../../src/lib/notificationDecisionEngine";
import { createTestUser, type TestUser } from "../helpers/testUser";

// Covers: suppressions — the "Should We Generate?" gate's true-suppression
// paths (Section 8): explicit caller-asserted redundancy, and the LOW-tier
// daily frequency cap. Uses a dedicated fresh user so this test's own
// notification volume can't be polluted by (or pollute) other test files'
// counts within the same day.
describe("Should-We-Generate suppressions", () => {
  let user: TestUser;

  beforeAll(async () => {
    user = await createTestUser("suppress", { withPhone: true });
  });

  it("suppresses a caller-asserted redundant notification before it's ever rendered", async () => {
    const result = await generateNotification({
      userId: user.userId,
      canonicalEventId: "MM-03",
      occurrenceKey: `redundant-${Date.now()}`,
      templateVariables: { amount: "100", recipient_name: "Someone" },
      isRedundant: true,
    });

    expect(result.outcome).toBe("suppressed");
    if (result.outcome !== "suppressed") return;
    expect(result.reason).toBe("redundant_no_new_information");
  });

  it("drops the 5th+ LOW-tier notification in a day as frequency_cap_reached, keeping the first 4", async () => {
    const outcomes: string[] = [];
    for (let i = 0; i < 5; i++) {
      const result = await generateNotification({
        userId: user.userId,
        canonicalEventId: "MM-17", // low tier, no template variables needed
        occurrenceKey: `freqcap-${Date.now()}-${i}`,
        templateVariables: {},
      });
      outcomes.push(result.outcome);
    }

    expect(outcomes.slice(0, 4)).toEqual(["generated", "generated", "generated", "generated"]);
    expect(outcomes[4]).toBe("suppressed");

    const { data: suppression } = await supabase
      .from("notification_suppressions")
      .select("reason")
      .eq("user_id", user.userId)
      .eq("reason", "frequency_cap_reached")
      .limit(1)
      .maybeSingle();
    expect(suppression).not.toBeNull();
  });
});
