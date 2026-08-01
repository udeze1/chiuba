import { supabase } from "./supabase";
import { emitEvent } from "./events";

// ── RL-12 — Birthday celebration ────────────────────────────────────────────
//
// Same shape as anniversaryTracking.ts's GS-33/RL-04 jobs: a pure
// date-comparison check against a date already stored
// (profiles.date_of_birth, real and fully wired since the Profile & Settings
// Production Pass — read via GET /auth/profile, written via PATCH
// /auth/profile's dateOfBirth field). No new table. DOB is optional (a user
// never required to set one) — this job simply skips anyone who hasn't.
//
// Deliberately does NOT build a JS Date from date_of_birth and call
// .getMonth()/.getDate() on it — the same class of bug notificationEventMapping.ts's
// fmtDate() already hit once ("the displayed date would silently shift by a
// day depending on what timezone the server process runs in"): a plain
// "YYYY-MM-DD" string parses as UTC midnight, and .getMonth()/.getDate()
// then read it back in the server's OS-local timezone — for a server west
// of UTC, that silently rolls the date back a day. Sidestepped entirely by
// comparing the raw "MM-DD" substrings, and by anchoring "today" to
// Africa/Lagos (matching the scheduler's own job timezone and this app's
// only real user base) instead of the server process's local timezone.

function monthDay(isoDate: string): string {
  return isoDate.slice(5, 10); // "YYYY-MM-DD" -> "MM-DD", no Date object, no timezone involved
}

export async function runBirthdayTracking(): Promise<{ success: boolean; errors: string[] }> {
  const errors: string[] = [];
  const now = new Date();
  // en-CA gives YYYY-MM-DD directly — Africa/Lagos-anchored "today", not the server process's local timezone.
  const todayLagos = now.toLocaleDateString("en-CA", { timeZone: "Africa/Lagos" });
  const year = Number(todayLagos.slice(0, 4));
  const todayMonthDay = monthDay(todayLagos);

  const { data: profiles } = await supabase
    .from("profiles")
    .select("user_id, full_name, date_of_birth")
    .not("date_of_birth", "is", null);

  for (const profile of profiles ?? []) {
    try {
      if (monthDay(profile.date_of_birth as string) !== todayMonthDay) continue;

      // Dedup by calendar year — same "check events for an existing
      // occurrence" pattern as anniversaryTracking.ts, so a job that runs
      // more than once on the actual day (a retry, a manual trigger) never
      // double-fires, but next year's birthday fires again normally.
      const { data: existing } = await supabase
        .from("events")
        .select("id")
        .eq("event_type", "birthday_reached")
        .eq("aggregate_id", profile.user_id)
        .contains("payload", { year })
        .maybeSingle();
      if (existing) continue;

      await emitEvent({
        eventType: "birthday_reached",
        aggregateId: profile.user_id,
        aggregateType: "user",
        payload: { year },
        source: "birthdayTracking",
      });
    } catch (err) {
      errors.push(`user ${profile.user_id}: ${(err as Error).message}`);
    }
  }

  return { success: errors.length === 0, errors };
}
