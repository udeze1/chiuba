import { describe, it, expect, beforeAll, afterEach, vi } from "vitest";
import { supabase } from "../../src/lib/supabase";
import { generateNotification } from "../../src/lib/notificationDecisionEngine";
import { createTestUser, type TestUser } from "../helpers/testUser";

// Covers: quiet hours (Section 8 tier table; Section 11's documented gap —
// "only the global 9pm–7am WAT default exists", no per-user window). System
// clock is faked so this doesn't depend on when the suite happens to run.
describe("Quiet hours", () => {
  let user: TestUser;

  beforeAll(async () => {
    user = await createTestUser("quiet", { withPhone: true });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("defers a High-tier notification's interruptive channel until 7am WAT when generated at 10pm WAT", async () => {
    // 2026-07-10T21:00:00Z = 22:00 WAT (UTC+1) — squarely in the 9pm-7am window.
    vi.useFakeTimers({ toFake: ["Date"] }); // real timers stay real, so Supabase network calls still resolve
    vi.setSystemTime(new Date("2026-07-10T21:00:00.000Z"));

    const result = await generateNotification({
      userId: user.userId,
      canonicalEventId: "MM-01", // high tier — does not bypass quiet hours
      occurrenceKey: `quiet-high-${Date.now()}`,
      templateVariables: { amount: "300" },
    });

    expect(result.outcome).toBe("generated");
    if (result.outcome !== "generated") return;

    const { data: notification } = await supabase
      .from("notifications")
      .select("quiet_hours_deferred")
      .eq("id", result.notificationId)
      .maybeSingle();
    expect(notification?.quiet_hours_deferred).toBe(true);

    const { data: delivery } = await supabase
      .from("notification_deliveries")
      .select("next_retry_at")
      .eq("id", result.deliveryIds[0])
      .maybeSingle();

    // Evening WAT → deferred to the *next* day's 7am WAT = 06:00 UTC the next
    // day. Compared as an instant, not a string — Postgres round-trips
    // timestamptz as "+00:00", not the "Z" suffix Date.toISOString() uses.
    expect(new Date(delivery!.next_retry_at!).getTime()).toBe(new Date("2026-07-11T06:00:00.000Z").getTime());
  });

  it("does not defer a Critical-tier notification even during quiet hours", async () => {
    vi.useFakeTimers({ toFake: ["Date"] }); // real timers stay real, so Supabase network calls still resolve
    vi.setSystemTime(new Date("2026-07-10T21:00:00.000Z")); // same 22:00 WAT instant

    const result = await generateNotification({
      userId: user.userId,
      canonicalEventId: "MM-08", // critical tier — bypassQuietHours: true
      occurrenceKey: `quiet-critical-${Date.now()}`,
      templateVariables: { amount: "9,000" },
    });

    expect(result.outcome).toBe("generated");
    if (result.outcome !== "generated") return;

    const { data: notification } = await supabase
      .from("notifications")
      .select("quiet_hours_deferred")
      .eq("id", result.notificationId)
      .maybeSingle();
    expect(notification?.quiet_hours_deferred).toBe(false);

    const { data: delivery } = await supabase
      .from("notification_deliveries")
      .select("next_retry_at")
      .eq("id", result.deliveryIds[0])
      .maybeSingle();
    expect(delivery?.next_retry_at).toBeNull();
  });

  it("does not defer when generated during the day (outside the quiet window)", async () => {
    // 2026-07-10T10:00:00Z = 11:00 WAT — daytime.
    vi.useFakeTimers({ toFake: ["Date"] }); // real timers stay real, so Supabase network calls still resolve
    vi.setSystemTime(new Date("2026-07-10T10:00:00.000Z"));

    const result = await generateNotification({
      userId: user.userId,
      canonicalEventId: "MM-01",
      occurrenceKey: `quiet-daytime-${Date.now()}`,
      templateVariables: { amount: "150" },
    });

    expect(result.outcome).toBe("generated");
    if (result.outcome !== "generated") return;

    const { data: notification } = await supabase
      .from("notifications")
      .select("quiet_hours_deferred")
      .eq("id", result.notificationId)
      .maybeSingle();
    expect(notification?.quiet_hours_deferred).toBe(false);
  });
});
