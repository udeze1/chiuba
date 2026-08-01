// ── Notification & Relationship Platform — Section 8: Delivery Decision Engine ──
//
// The core "should we generate this, and what happens if so" logic. Implements
// the Decision Flow: Business Event → Canonical Event → Priority Tier →
// "Should We Generate?" gate → Preference Gate → Channel Selection → Queue.
// Emotional Objective, Ritual Selection, and Template Rendering (Stages 6–9)
// are handled here too, pulling from eventRegistry.ts and
// notificationTemplates.ts — this file is where those two meet the schema.
//
// What this file does NOT do: actually dispatch to a channel (that's
// notificationProviders.ts, called by the queue worker, not here) or decide
// WHEN to dispatch (quiet hours / digest timing — the queue worker's job,
// reading the `quiet_hours_deferred` flag this file sets). This function's
// job ends at "a decision now exists, queued for the worker to pick up."
//
// Honest scope note: full digest batching (Section 8, Normal/Low tiers
// "fully deferred to next morning digest") is NOT implemented — that needs
// its own scheduling mechanism this pass didn't build. What IS implemented:
// the LOW-tier "first to be dropped if the daily budget is full" rule, as a
// true suppression. Normal-tier frequency capping currently allows the send
// through rather than deferring it, since there's no digest queue yet to
// defer it *into*. Revisit when digest infrastructure exists.

import { randomUUID, createHash } from "crypto";
import { supabase } from "./supabase";
import { EVENT_REGISTRY } from "./eventRegistry";
import { NOTIFICATION_TEMPLATES } from "./notificationTemplates";
import { PRIORITY_TIER_DEFAULTS, type NotificationChannel } from "./notificationTypes";
import type { SuppressionReason } from "./notificationTypes";

export type GenerateNotificationInput = {
  userId:              string;
  canonicalEventId:    string;              // e.g. "MM-04" — must exist in EVENT_REGISTRY
  sourceEventId?:       string | null;       // events.id — the real-world occurrence; null for time-based events
  occurrenceKey?:       string;              // required when sourceEventId is null (e.g. "RL-04:2027") — see Deduplication Contract
  templateVariables:    Record<string, string | number>;
  isRedundant?:         boolean;             // caller-asserted: does this restate something already visible with nothing new? (Should-We-Generate check 1)
};

export type GenerateNotificationResult =
  | { outcome: "generated";   notificationId: string; deliveryIds: string[] }
  | { outcome: "suppressed";  reason: SuppressionReason }
  | { outcome: "duplicate" };  // dedup conflict — idempotent success, not an error

// Channels a user can individually opt out of. Escalation-only (whatsapp) and
// always-on (in_app) channels are never gated by preference — matching the
// original Milestone 1 design, which never exposed a whatsapp toggle at all.
// Exported so notificationQueue.ts's escalation logic checks the same list
// rather than keeping an independent copy that could drift.
export const PREFERENCE_GATED_CHANNELS: NotificationChannel[] = ["push", "sms", "email"];

// Email — deliberately NOT part of any tier's primary/secondary/escalation
// plan (PRIORITY_TIER_DEFAULTS has no email anywhere; push stays every
// tier's primary channel, unchanged). Reserved for a narrow allowlist of
// high-value moments where a durable, inbox-sitting copy is worth having
// alongside whatever push/sms/in_app already does — added as a genuinely
// supplementary delivery, never a replacement. Do not add to this set for
// any other event without a real product decision — every other
// notification's channel behavior is unchanged by this.
const EMAIL_ENABLED_EVENTS = new Set(["RL-01", "SR-13"]);

// Sensible per-channel defaults for the sparse-override preference model
// (Section 3: row absence = this default applies).
const CHANNEL_DEFAULT_ENABLED: Record<NotificationChannel, boolean> = {
  push: true,
  sms: true,
  whatsapp: true,
  in_app: true,
  email: false,
};

const LOW_TIER_DAILY_CAP = 4; // Section 8, Normal/Low tier: "4th+ Normal/Low notification today"

// Quiet hours (Section 8 tier table + Section 11 P1 gap note: "only the
// global 9pm–7am default exists" — a per-user custom window is documented
// as a future gap, not something this pass invents). Nigeria is WAT, a fixed
// UTC+1 offset with no DST, so this is safe as a constant.
const WAT_OFFSET_HOURS = 1;
const QUIET_HOURS_START_HOUR = 21; // 9pm WAT
const QUIET_HOURS_END_HOUR = 7;    // 7am WAT

// A tier "escalates" sequentially (Push → SMS → WhatsApp, one role at a time,
// next role only tried after the previous one's retry ladder is exhausted)
// when it has a non-empty retry ladder — Critical and High. Normal/Low have
// no retries at all and were always meant to mirror primary+secondary at
// once (Section 8: no escalation channel, no ladder for those two tiers).
// Reusing retryDelaysSeconds as the signal avoids adding a new field to
// PRIORITY_TIER_DEFAULTS for a distinction the data already encodes.
function isLadderTier(tierDefaults: { retryDelaysSeconds: number[] }): boolean {
  return tierDefaults.retryDelaysSeconds.length > 0;
}

export async function generateNotification(
  input: GenerateNotificationInput
): Promise<GenerateNotificationResult> {
  const event = EVENT_REGISTRY[input.canonicalEventId];
  if (!event) {
    throw new Error(`Unknown canonical event ID: ${input.canonicalEventId} — check eventRegistry.ts`);
  }

  // Section 9, Rule 1: absolute. Never generate user-facing copy for an
  // Internal event, no exceptions, no override parameter.
  if (event.isInternal) {
    throw new Error(
      `${input.canonicalEventId} is Internal (Section 4) — it can never generate a user-facing notification. ` +
      `Only its named downstream consequence event may.`
    );
  }

  const template = NOTIFICATION_TEMPLATES[input.canonicalEventId];
  if (!template) {
    throw new Error(`No template found for ${input.canonicalEventId} — check notificationTemplates.ts`);
  }

  const priority = event.priority!;
  const category = event.preferenceCategory!;
  const tierDefaults = PRIORITY_TIER_DEFAULTS[priority];

  // ── "Should We Generate?" gate (Section 8) ─────────────────────────────

  // Check 1 — redundant, no new information.
  if (input.isRedundant) {
    await recordSuppression(input, event, "redundant_no_new_information");
    return { outcome: "suppressed", reason: "redundant_no_new_information" };
  }

  // Check 2 (exact duplicate within dedup window) is enforced by the DB's
  // unique constraint on dedup_key, not here — see the insert below and its
  // 23505-conflict handling. This is the Deduplication Contract (Section 3):
  // attempt the insert, let the constraint decide, treat a conflict as
  // idempotent success.

  // Preference Gate — would ANY of this tier's primary/secondary channels
  // actually reach the user? An always-on channel (in_app — never gated by
  // preference) guarantees delivery on its own, so its mere presence in the
  // plan means the notification is never fully suppressible by preference,
  // even if every gated channel (push/sms/email) alongside it is disabled —
  // only the interruptive channels drop out, not the notification itself.
  const primarySecondary = [tierDefaults.primaryChannel, tierDefaults.secondaryChannel]
    .filter((c): c is NotificationChannel => c !== null);

  let wouldAnyChannelReachUser = false;
  for (const channel of primarySecondary) {
    if (!PREFERENCE_GATED_CHANNELS.includes(channel) || (await isChannelEnabled(input.userId, category, channel))) {
      wouldAnyChannelReachUser = true;
      break;
    }
  }

  if (!wouldAnyChannelReachUser) {
    await recordSuppression(input, event, "preference_disabled");
    return { outcome: "suppressed", reason: "preference_disabled" };
  }

  // Frequency cap — LOW tier only implements the true-suppression "dropped,
  // budget full" case today (see the file-level scope note above).
  if (priority === "low") {
    const todayCount = await countTodaysNotifications(input.userId, ["low"]);
    if (todayCount >= LOW_TIER_DAILY_CAP) {
      await recordSuppression(input, event, "frequency_cap_reached");
      return { outcome: "suppressed", reason: "frequency_cap_reached" };
    }
  }

  // ── Personalization + Template Rendering (Stages 8–9) ──────────────────
  const renderedCopy = renderTemplate(template.copy, input.templateVariables);

  // ── Deduplication Contract (Section 3) ──────────────────────────────────
  const dedupKey = computeDedupKey(input);

  const notificationId = randomUUID();
  const { error: insertError } = await supabase.from("notifications").insert({
    id: notificationId,
    user_id: input.userId,
    event_id: input.sourceEventId ?? null,
    event_type: input.canonicalEventId,
    category,
    priority,
    template_id: input.canonicalEventId,
    template_variables: input.templateVariables,
    rendered_copy: renderedCopy,
    status: "generated",
    dedup_key: dedupKey,
  });

  if (insertError) {
    if (insertError.code === "23505") {
      // Same idiom as scheduler.ts's acquireLock(): a conflict here means
      // this exact occurrence was already processed. No-op, not an error.
      return { outcome: "duplicate" };
    }
    throw new Error(`Failed to insert notification: ${insertError.message}`);
  }

  // ── Quiet Hours (Section 8) ──────────────────────────────────────────────
  // Critical bypasses quiet hours entirely (tierDefaults.bypassQuietHours).
  // Everything else that would interrupt the user (push/sms/whatsapp) gets
  // its dispatch deferred to the next quiet-hours end via next_retry_at —
  // reusing the retry-backoff column for its natural purpose ("don't attempt
  // this before time T") rather than adding a new one. in_app is passive
  // (only seen when the user opens the app) so it's never deferred.
  const deferToQuietHours = isQuietHoursNow() && !tierDefaults.bypassQuietHours;
  const quietHoursEndsAt = deferToQuietHours ? nextQuietHoursEndUTC() : null;

  // ── Channel Selection (Stage 10) — create delivery attempt(s) ───────────
  // Ladder tiers (Critical/High) only get ONE delivery row created now — the
  // first role in the plan the user hasn't opted out of (usually primary,
  // but if primary is preference-disabled, that's secondary instead; the
  // Preference Gate above already guarantees at least one of primary/
  // secondary is enabled, so this always finds one). The queue worker
  // escalates to the remaining roles progressively as each is exhausted
  // (Section 8: "Push → SMS → WhatsApp", one at a time, not simultaneous).
  // Mirror tiers (Normal/Low) have no ladder and keep the original
  // simultaneous-creation behavior — every enabled role, all at once.
  const fullPlan = buildChannelPlan(tierDefaults);
  const ladder = isLadderTier(tierDefaults);

  const deliveryIds: string[] = [];
  for (const plan of fullPlan) {
    if (PREFERENCE_GATED_CHANNELS.includes(plan.channel)) {
      const enabled = await isChannelEnabled(input.userId, category, plan.channel);
      if (!enabled) continue; // this specific channel opted out; other roles may still apply
    }

    const deliveryId = randomUUID();
    const { error: deliveryError } = await supabase.from("notification_deliveries").insert({
      id: deliveryId,
      notification_id: notificationId,
      channel: plan.channel,
      channel_role: plan.role,
      attempt_number: 1,
      status: "queued",
      next_retry_at: plan.channel !== "in_app" ? quietHoursEndsAt : null,
    });
    if (deliveryError) {
      throw new Error(`Failed to insert delivery attempt (${plan.channel}/${plan.role}): ${deliveryError.message}`);
    }
    deliveryIds.push(deliveryId);

    if (ladder) break; // only the first enabled role starts immediately for ladder tiers
  }

  // Email — supplementary only, for the narrow EMAIL_ENABLED_EVENTS
  // allowlist. Deliberately independent of the tier loop above: it never
  // participates in the Preference Gate suppression check (push/in_app
  // already decided whether this notification exists at all), never
  // affects `ladder`/escalation (notificationQueue.ts's escalateToNextRole
  // only walks buildChannelPlan(tier), which never contains email — see its
  // own comment), and is never quiet-hours-deferred: unlike push/sms/
  // whatsapp, an email doesn't buzz a phone at night, so there's nothing
  // for quiet hours to protect against here — same reasoning already
  // applied to in_app. channel_role is "secondary" only as a label (the
  // notification_deliveries_unique_attempt constraint is keyed on
  // (notification_id, channel, attempt_number), not role, so this can never
  // collide with the tier's own secondary channel).
  if (EMAIL_ENABLED_EVENTS.has(input.canonicalEventId)) {
    const emailEnabled = await isChannelEnabled(input.userId, category, "email");
    if (emailEnabled) {
      const emailDeliveryId = randomUUID();
      const { error: emailError } = await supabase.from("notification_deliveries").insert({
        id: emailDeliveryId,
        notification_id: notificationId,
        channel: "email",
        channel_role: "secondary",
        attempt_number: 1,
        status: "queued",
        next_retry_at: null,
      });
      if (emailError) {
        console.error(`[notification] Failed to insert email delivery for ${notificationId}:`, emailError.message);
      } else {
        deliveryIds.push(emailDeliveryId);
      }
    }
  }

  // Mark the decision as queued now that at least one delivery attempt exists.
  await supabase
    .from("notifications")
    .update({ status: "queued", quiet_hours_deferred: deferToQuietHours, updated_at: new Date().toISOString() })
    .eq("id", notificationId);

  return { outcome: "generated", notificationId, deliveryIds };
}

// Exported — the queue worker reuses this exact plan (same order, same
// channels) to know what the "next role" is when escalating a ladder tier
// after a channel's retries are exhausted. Single source of truth for what
// an event's channel plan looks like, instead of two files each guessing it.
export function buildChannelPlan(
  tierDefaults: { primaryChannel: NotificationChannel; secondaryChannel: NotificationChannel | null; escalationChannel: NotificationChannel | null }
): Array<{ channel: NotificationChannel; role: "primary" | "secondary" | "escalation" }> {
  const plan: Array<{ channel: NotificationChannel; role: "primary" | "secondary" | "escalation" }> = [
    { channel: tierDefaults.primaryChannel, role: "primary" },
  ];
  if (tierDefaults.secondaryChannel) {
    plan.push({ channel: tierDefaults.secondaryChannel, role: "secondary" });
  }
  if (tierDefaults.escalationChannel) {
    plan.push({ channel: tierDefaults.escalationChannel, role: "escalation" });
  }
  return plan;
}

function currentWatHour(): number {
  const watMs = Date.now() + WAT_OFFSET_HOURS * 3600_000;
  return new Date(watMs).getUTCHours();
}

function isQuietHoursNow(): boolean {
  const hour = currentWatHour();
  return hour >= QUIET_HOURS_START_HOUR || hour < QUIET_HOURS_END_HOUR;
}

function nextQuietHoursEndUTC(): Date {
  const watNow = new Date(Date.now() + WAT_OFFSET_HOURS * 3600_000);
  const watEnd = new Date(Date.UTC(
    watNow.getUTCFullYear(), watNow.getUTCMonth(), watNow.getUTCDate(),
    QUIET_HOURS_END_HOUR, 0, 0, 0
  ));
  if (watNow.getUTCHours() >= QUIET_HOURS_START_HOUR) {
    watEnd.setUTCDate(watEnd.getUTCDate() + 1); // evening → next morning's 7am
  }
  return new Date(watEnd.getTime() - WAT_OFFSET_HOURS * 3600_000); // WAT wall-clock → real UTC instant
}

// ── Helpers ──────────────────────────────────────────────────────────────

function computeDedupKey(input: GenerateNotificationInput): string {
  const occurrence = input.sourceEventId ?? input.occurrenceKey;
  if (!occurrence) {
    throw new Error(
      `${input.canonicalEventId}: either sourceEventId or occurrenceKey is required to compute dedup_key ` +
      `(Section 3, Deduplication Contract) — a time-based event with neither would collide with itself forever.`
    );
  }
  return createHash("sha256")
    .update(`${input.userId}:${occurrence}:${input.canonicalEventId}`)
    .digest("hex");
}

function renderTemplate(copy: string, variables: Record<string, string | number>): string {
  return copy.replace(/\{(\w+)\}/g, (match, key) => {
    const value = variables[key];
    if (value === undefined || value === null || value === "") {
      // Section 11 P0 gap: fallback copy for missing/malformed variables.
      // Minimal fallback for now — logs the gap loudly rather than shipping
      // a broken "₦{amount}" straight to a user, which Section 11 calls out
      // as an immediate, visible Voice Guide violation.
      console.warn(`[notification] Missing template variable "${key}" in "${copy}"`);
      return "—";
    }
    return String(value);
  });
}

export async function isChannelEnabled(userId: string, category: string, channel: NotificationChannel): Promise<boolean> {
  const { data } = await supabase
    .from("notification_preferences")
    .select("enabled")
    .eq("user_id", userId)
    .eq("category", category)
    .eq("channel", channel)
    .maybeSingle();

  return data ? data.enabled : CHANNEL_DEFAULT_ENABLED[channel];
}

async function countTodaysNotifications(userId: string, priorities: string[]): Promise<number> {
  const startOfDay = new Date();
  startOfDay.setHours(0, 0, 0, 0);

  const { count } = await supabase
    .from("notifications")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId)
    .in("priority", priorities)
    .gte("created_at", startOfDay.toISOString());

  return count ?? 0;
}

async function recordSuppression(
  input: GenerateNotificationInput,
  event: { preferenceCategory: string | null; priority: string | null },
  reason: SuppressionReason
): Promise<void> {
  const { error } = await supabase.from("notification_suppressions").insert({
    id: randomUUID(),
    user_id: input.userId,
    event_id: input.sourceEventId ?? null,
    event_type: input.canonicalEventId,
    would_be_priority: event.priority,
    would_be_category: event.preferenceCategory,
    reason,
  });
  if (error) {
    // A failed suppression-log write should never block the caller — it's
    // an audit record, not a gate. Log loudly so it's not silently lost.
    console.error(`[notification] Failed to record suppression for ${input.canonicalEventId}:`, error.message);
  }
}
