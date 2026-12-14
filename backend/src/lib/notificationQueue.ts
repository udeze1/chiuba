// ── Notification & Relationship Platform — Section 3: Queue & Workers ───────
//
// The dispatch worker: picks up notification_deliveries rows in `queued`
// status (or `failed` and past next_retry_at), sends them through the
// appropriate provider, and updates outcome — retry, or dead-letter once the
// tier's retry ladder (Section 8) is exhausted.
//
// Cron lane only, for now — extends scheduler.ts's existing pattern exactly
// as Section 3 specifies, registered on a short interval so Critical/High
// tier events still get near-immediate dispatch without needing a separate
// persistent Realtime subscription. A true Realtime lane (sub-second dispatch
// for Critical) is a defensible future upgrade, not built here — introducing
// a persistent websocket consumption path is meaningfully more operational
// risk than a frequent cron poll, and Section 3 itself already prefers
// reusing proven infra over new machinery pre-launch.

import { randomUUID } from "crypto";
import { supabase } from "./supabase";
import { PRIORITY_TIER_DEFAULTS, type NotificationChannel, type NotificationPriority } from "./notificationTypes";
import { notificationProviders } from "./notificationProviders";
import { buildChannelPlan, isChannelEnabled, PREFERENCE_GATED_CHANNELS } from "./notificationDecisionEngine";
import { ingestSystemEvent } from "./systemIntelligence";
import { lockScreenSafeCopy, containsAmount, GENERIC_LOCK_SCREEN_COPY } from "./lockScreenPrivacy";
import { isMoneyNotificationCategory, reportUndeliveredMoneyNotification } from "./notificationDeliveryHealth";

type QueuedDelivery = {
  id:               string;
  notification_id:  string;
  channel:          string;
  channel_role:     string;
  attempt_number:   number;
};

export async function processNotificationQueue(limit = 100): Promise<{
  dispatched:   number;
  retried:      number;
  deadLettered: number;
  expired:      number;
  failed:       number;
}> {
  const nowIso = new Date().toISOString();

  // A row is due when: queued and not deferred past now (quiet-hours or
  // unset), OR failed and its retry backoff has elapsed. Quiet-hours
  // deferral (Section 8) reuses next_retry_at on `queued` rows for the same
  // "don't attempt before time T" purpose retries already use it for.
  const { data: due, error } = await supabase
    .from("notification_deliveries")
    .select("id, notification_id, channel, channel_role, attempt_number, status, next_retry_at")
    .or(
      `and(status.eq.queued,next_retry_at.is.null),` +
      `and(status.eq.queued,next_retry_at.lte.${nowIso}),` +
      `and(status.eq.failed,next_retry_at.lte.${nowIso})`
    )
    .order("created_at", { ascending: true })
    .limit(limit);

  if (error) {
    console.error("[NOTIFICATION_QUEUE] Failed to fetch due deliveries:", error.message);
    return { dispatched: 0, retried: 0, deadLettered: 0, expired: 0, failed: 0 };
  }

  if (!due || due.length === 0) {
    return { dispatched: 0, retried: 0, deadLettered: 0, expired: 0, failed: 0 };
  }

  let dispatched = 0, retried = 0, deadLettered = 0, expired = 0, failed = 0;

  for (const delivery of due) {
    const outcome = await dispatchOne(delivery as QueuedDelivery);
    if (outcome === "dispatched") dispatched++;
    else if (outcome === "retried") retried++;
    else if (outcome === "dead_lettered") deadLettered++;
    else if (outcome === "expired") expired++;
    else failed++;
  }

  if (dispatched + retried + deadLettered + expired + failed > 0) {
    console.log(
      `[NOTIFICATION_QUEUE] dispatched=${dispatched} retried=${retried} dead_lettered=${deadLettered} expired=${expired} failed=${failed}`
    );
  }

  return { dispatched, retried, deadLettered, expired, failed };
}

async function dispatchOne(
  delivery: QueuedDelivery
): Promise<"dispatched" | "retried" | "dead_lettered" | "expired" | "failed"> {
  const context = await fetchNotificationContext(delivery.notification_id);
  if (!context) {
    await markFailed(delivery.id, "parent notification record not found");
    return "failed";
  }

  // Expiry (Section 8 tier table) — computed from notifications.created_at +
  // the tier's expiryHours rather than a stored expires_at column; the tier
  // default is the only input this ever needed, so there was nothing to
  // persist per-row. A delivery attempted after its window has passed is
  // stale, not useful — record it as failed/expired and close the decision
  // out as completed once nothing more can be attempted.
  const tier = PRIORITY_TIER_DEFAULTS[context.priority];
  const expiresAtMs = new Date(context.createdAt).getTime() + tier.expiryHours * 3600_000;
  if (Date.now() > expiresAtMs) {
    const reason = `expired — exceeded ${tier.expiryHours}h delivery window`;
    await markFailed(delivery.id, reason);
    // A Critical send that expires without ever confirming delivery is
    // exactly Section 9 Rule 3's "no confirmed receipt" case — it must
    // reach ops, not close out silently as merely "completed".
    if (context.priority === "critical" && (await allDeliveriesExhausted(delivery.notification_id))) {
      await deadLetterNotification(delivery.notification_id, reason);
      return "dead_lettered";
    }
    if (await allDeliveriesExhausted(delivery.notification_id)) {
      await completeNotification(delivery.notification_id);
    }
    return "expired";
  }

  // in_app never needs an external send — its DB row is the notification.
  if (delivery.channel === "in_app") {
    await markDelivered(delivery.id);
    await markNotificationDispatched(delivery.notification_id);
    return "dispatched";
  }

  // Push goes to every active device the user has registered (a person with
  // a phone and a tablet, or a stale newest token, must not block the rest).
  // Every other channel has a single target.
  const targets = delivery.channel === "push"
    ? await fetchPushTargets(context.userId)
    : [await fetchDeliveryTarget(context.userId, delivery.channel)].filter((t): t is string => !!t);
  if (targets.length === 0) {
    // No target means retrying the *same* channel is pointless, but
    // escalating to the *next* channel is still exactly the right move —
    // e.g. push has no device token on file, but sms still might land.
    return await handleUnrecoverable(
      delivery, context, tier,
      "no delivery target found (missing device token / phone / email on file)"
    );
  }

  // Every target is tried; the delivery counts as sent once any one accepts
  // it, and is failed (then retried) only if all of them refuse.
  // Everything that leaves the app (push, SMS, WhatsApp, email) is shown on a
  // lock screen / notification preview, so it carries the amount-free copy;
  // the in-app inbox keeps the full message. See lockScreenPrivacy.ts.
  const outboundCopy = lockScreenSafeCopy(context.eventType, context.templateVariables, context.renderedCopy);
  let sendResult: { success: boolean; failedReason: string | null } = { success: false, failedReason: null };
  for (const target of targets) {
    const r = await sendViaChannel(delivery.channel, target, outboundCopy, delivery.notification_id, context.priority);
    if (r.success || !sendResult.success) sendResult = r;
    // Expo "accepted" is only a ticket — remember it so the receipt job can
    // later learn whether the push reached APNs/FCM (see processPushReceipts).
    if (delivery.channel === "push" && r.success && r.providerReference && !r.providerReference.startsWith("PUSH-MOCK-")) {
      await recordPushTicket(delivery.id, target, r.providerReference);
    }
  }

  if (sendResult.success) {
    await supabase
      .from("notification_deliveries")
      .update({ status: "sent", sent_at: new Date().toISOString() })
      .eq("id", delivery.id);
    await markNotificationDispatched(delivery.notification_id);
    return "dispatched";
  }

  // Failed — decide retry vs. escalate/dead-letter based on this notification's tier.
  const maxAttempts = tier.retryDelaysSeconds.length + 1; // +1 for the initial attempt

  if (delivery.attempt_number < maxAttempts) {
    const delaySeconds = tier.retryDelaysSeconds[delivery.attempt_number - 1] ?? 60;
    const nextRetryAt = new Date(Date.now() + delaySeconds * 1000).toISOString();

    await supabase
      .from("notification_deliveries")
      .update({
        status: "failed",
        failed_reason: sendResult.failedReason ?? "send failed",
        attempt_number: delivery.attempt_number + 1,
        next_retry_at: nextRetryAt,
      })
      .eq("id", delivery.id);
    return "retried";
  }

  // Retry ladder exhausted for this channel attempt.
  return await handleUnrecoverable(
    delivery, context, tier,
    sendResult.failedReason ?? "send failed, retries exhausted"
  );
}

// A channel attempt that can't be retried on the same channel any further —
// either the send failed and the retry ladder is exhausted, or there was
// nowhere to send it at all. Escalates to the next role for ladder tiers
// (Section 8: "Push → SMS → WhatsApp"), dead-letters Critical once nothing
// is left to try (Section 9, Rule 3), and closes out non-Critical decisions
// as completed once nothing more can be attempted. Shared by both the
// "no delivery target" and "retries exhausted" paths above — same next step
// either way, just a different reason.
async function handleUnrecoverable(
  delivery: QueuedDelivery,
  context: NotificationContext,
  tier: (typeof PRIORITY_TIER_DEFAULTS)[NotificationPriority],
  reason: string
): Promise<"dead_lettered" | "retried" | "failed"> {
  await markFailed(delivery.id, reason);

  if (tier.retryDelaysSeconds.length > 0) {
    const escalated = await escalateToNextRole(delivery, context);
    if (escalated) return "retried";
  }

  // Section 9, Rule 3: Critical-tier sends must resolve to a confirmed
  // receipt or auto-escalate to human ops once the retry ladder is
  // exhausted. If every delivery attempt for this decision has now failed,
  // dead-letter the whole notification.
  if (context.priority === "critical" && (await allDeliveriesExhausted(delivery.notification_id))) {
    await deadLetterNotification(delivery.notification_id, reason);
    return "dead_lettered";
  }

  if (await allDeliveriesExhausted(delivery.notification_id)) {
    await completeNotification(delivery.notification_id);
  }

  return "failed";
}

// Creates the next role's delivery row (secondary after primary fails,
// escalation after secondary fails), skipping any role the user has opted
// out of — mirrors the same preference gate generateNotification() applies
// at creation time (Section 8's Preference Gate isn't a one-time check).
// Returns false once the plan is exhausted (nothing left to escalate to).
//
// Real bug found and fixed here while wiring email into the Decision Engine
// (RL-01/SR-13): the lookup below used to match on `role` alone. Email is a
// genuinely supplementary channel (see generateNotification()'s
// EMAIL_ENABLED_EVENTS block) — it was never part of any tier's own
// primary/secondary/escalation plan, but it still gets assigned one of
// those three role values (there's no fourth). Matching on role alone meant
// an email delivery's exhausted retries could be misread as "this tier's
// own secondary channel failed," walking buildChannelPlan() to fabricate an
// escalation for a channel (e.g. whatsapp) that was never actually involved
// — for SR-13 specifically, a real critical/ladder tier. Matching on
// channel too means email (never present in any tier's plan) correctly
// finds no match and never triggers escalation, exactly as a one-shot
// supplementary channel should — it retries on its own tier-based backoff
// and simply terminates (or contributes to dead-letter accounting) like
// any other exhausted channel, without dragging unrelated channels into it.
async function escalateToNextRole(
  delivery: QueuedDelivery,
  context: NotificationContext
): Promise<boolean> {
  const tier = PRIORITY_TIER_DEFAULTS[context.priority];
  const plan = buildChannelPlan(tier);
  const currentIndex = plan.findIndex((p) => p.role === delivery.channel_role && p.channel === delivery.channel);
  if (currentIndex === -1) return false; // not part of this tier's own ladder — nothing to escalate to
  let nextIndex = currentIndex + 1;

  while (nextIndex < plan.length) {
    const next = plan[nextIndex];
    const enabled = PREFERENCE_GATED_CHANNELS.includes(next.channel)
      ? await isChannelEnabled(context.userId, context.category, next.channel)
      : true;

    if (enabled) {
      const { error } = await supabase.from("notification_deliveries").insert({
        id: randomUUID(),
        notification_id: delivery.notification_id,
        channel: next.channel,
        channel_role: next.role,
        attempt_number: 1,
        status: "queued",
      });
      if (error) {
        console.error(
          `[NOTIFICATION_QUEUE] Failed to escalate ${delivery.notification_id} to ${next.role}/${next.channel}:`,
          error.message
        );
        return false;
      }
      return true;
    }

    nextIndex++; // this role opted out — try the one after it
  }

  return false;
}

// Real bug found and fixed here (Step 2, notification provider wiring):
// every branch below used to send an empty string as the message/body,
// regardless of channel — meaning even with a real provider wired in, every
// live SMS/push/email would have gone out blank. `message` is the
// notification's actual rendered_copy (Stage 9's template output),
// threaded through from dispatchOne() via fetchNotificationContext().
export async function sendViaChannel(
  channel: string,
  target: string,
  message: string,
  notificationId: string,
  priority?: NotificationPriority
): Promise<{ success: boolean; failedReason: string | null; providerReference?: string | null }> {
  // Last line of defence: whatever the caller passed, a money amount never
  // leaves the app through a lock-screen-visible channel.
  if (containsAmount(message)) message = GENERIC_LOCK_SCREEN_COPY;
  try {
    switch (channel) {
      case "push": {
        const result = await notificationProviders.sendPush({
          deviceToken: target, title: "CHiUBA", body: message,
          priority: priority === "critical" || priority === "high" ? "high" : "default",
          // Tapping the push resolves this id through GET /notifications/:id/deep-link
          // (the same server-side resolver the inbox uses) — never a raw ticket id
          // or screen name in the payload.
          data: { notificationId },
        });
        return { success: result.success, failedReason: result.failedReason, providerReference: result.providerReference };
      }
      case "sms": {
        const result = await notificationProviders.sendSMS({ phoneNumber: target, message });
        // providerReference = Termii message_id: proof of provider ACCEPTANCE (not delivery); lets a delivery report be matched later.
        return { success: result.success, failedReason: result.failedReason, providerReference: result.providerReference };
      }
      case "whatsapp": {
        const result = await notificationProviders.sendWhatsApp({ phoneNumber: target, message });
        return { success: result.success, failedReason: result.failedReason };
      }
      case "email": {
        const result = await notificationProviders.sendEmail({ emailAddress: target, subject: "CHiUBA", body: message });
        return { success: result.success, failedReason: result.failedReason };
      }
      default:
        return { success: false, failedReason: `Unknown channel: ${channel}` };
    }
  } catch (err) {
    return { success: false, failedReason: (err as Error).message };
  }
}

// All of the user's active device tokens, most recently seen first (capped so
// a pile of stale tokens can't turn one notification into dozens of sends).
const MAX_PUSH_DEVICES = 5;
async function fetchPushTargets(userId: string): Promise<string[]> {
  const { data } = await supabase
    .from("device_tokens")
    .select("token")
    .eq("user_id", userId)
    .eq("active", true)
    .order("last_seen_at", { ascending: false })
    .limit(MAX_PUSH_DEVICES);
  return (data ?? []).map((r) => r.token as string);
}

// Resolves a delivery target (device token / phone / email) for the channel.
// push → device_tokens, sms/whatsapp → profiles.phone_number, email → users.email.
async function fetchDeliveryTarget(userId: string, channel: string): Promise<string | null> {
  if (channel === "push") {
    const { data } = await supabase
      .from("device_tokens")
      .select("token")
      .eq("user_id", userId)
      .eq("active", true)
      .order("last_seen_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    return data?.token ?? null;
  }

  if (channel === "sms" || channel === "whatsapp") {
    // Confirmed column (2026-07-09, via information_schema, not assumed):
    // profiles.phone_number, linked by profiles.user_id.
    const { data } = await supabase
      .from("profiles")
      .select("phone_number")
      .eq("user_id", userId)
      .maybeSingle();
    return data?.phone_number ?? null;
  }

  if (channel === "email") {
    // Real production source, not a new column: users.email is already
    // populated at registration (createUserAccount's create_user_onboarding
    // RPC call) and already read/written throughout auth.ts's own profile
    // and change-email flows — reused here, not duplicated. Previously a
    // hardcoded "MOCK-TARGET" placeholder (real bug — every email channel
    // send would have gone to that literal string, not a real address);
    // fixed as part of wiring email into the Decision Engine for
    // RL-01/SR-13.
    const { data } = await supabase
      .from("users")
      .select("email")
      .eq("id", userId)
      .maybeSingle();
    return data?.email ?? null;
  }

  return null;
}

type NotificationContext = {
  eventType:   string;
  templateVariables: Record<string, unknown>;
  userId:      string;
  priority:    NotificationPriority;
  category:    string;
  createdAt:   string;
  renderedCopy: string;
};

async function fetchNotificationContext(notificationId: string): Promise<NotificationContext | null> {
  const { data } = await supabase
    .from("notifications")
    .select("user_id, event_type, template_variables, priority, category, created_at, rendered_copy")
    .eq("id", notificationId)
    .maybeSingle();
  if (!data) return null;
  return {
    eventType: data.event_type as string,
    templateVariables: (data.template_variables ?? {}) as Record<string, unknown>,
    userId: data.user_id,
    priority: data.priority as NotificationPriority,
    category: data.category as string,
    createdAt: data.created_at as string,
    renderedCopy: data.rendered_copy as string,
  };
}

async function markDelivered(deliveryId: string): Promise<void> {
  await supabase
    .from("notification_deliveries")
    .update({ status: "delivered", sent_at: new Date().toISOString(), delivered_at: new Date().toISOString() })
    .eq("id", deliveryId);
}

// Every call site of markFailed() is a terminal outcome for this delivery
// row (parent missing, expired, or retries/escalation exhausted in
// handleUnrecoverable) — never the "retry this channel again later" case,
// which sets its own future next_retry_at inline instead. next_retry_at
// must be cleared here, or a row whose last-known next_retry_at is already
// in the past keeps matching the dispatch worker's due-query
// (status.eq.failed AND next_retry_at.lte.now) forever, getting re-fetched
// and re-processed (re-attempting escalation into a channel that may
// already exist, hitting notification_deliveries_unique_attempt) every
// cron tick indefinitely.
async function markFailed(deliveryId: string, reason: string): Promise<void> {
  await supabase
    .from("notification_deliveries")
    .update({ status: "failed", failed_reason: reason, next_retry_at: null })
    .eq("id", deliveryId);
}

async function markNotificationDispatched(notificationId: string): Promise<void> {
  await supabase
    .from("notifications")
    .update({ status: "dispatched", updated_at: new Date().toISOString() })
    .eq("id", notificationId)
    .eq("status", "queued"); // don't downgrade an already-completed/dead_letter decision
}

async function allDeliveriesExhausted(notificationId: string): Promise<boolean> {
  const { data } = await supabase
    .from("notification_deliveries")
    .select("status")
    .eq("notification_id", notificationId);
  if (!data || data.length === 0) return false;
  return data.every((d) => d.status === "failed");
}

async function deadLetterNotification(notificationId: string, reason: string): Promise<void> {
  await supabase
    .from("notifications")
    .update({ status: "dead_letter", updated_at: new Date().toISOString() })
    .eq("id", notificationId);

  const { error } = await supabase.from("notification_dead_letter").insert({
    notification_id: notificationId,
    final_failure_reason: reason,
  });
  if (error) {
    console.error(`[NOTIFICATION_QUEUE] Failed to record dead-letter for ${notificationId}:`, error.message);
  }

  ingestSystemEvent({
    event_type:   "notification_dead_lettered",
    source_layer: 14,
    source_table: "notification_dead_letter",
    entity_type:  "notification",
    entity_id:    notificationId,
    severity:     "high",
    metadata:     { reason },
  }).catch(err => console.error("[SYSTEM_INTELLIGENCE] notification_dead_lettered failed:", (err as Error).message));
}

// Non-critical terminal state: every delivery attempt is exhausted (expired
// or failed with nothing left to escalate to) but this wasn't a Critical-tier
// notification, so it doesn't need the dead-letter/ops-review path — the
// decision's lifecycle is simply done.
async function completeNotification(notificationId: string): Promise<void> {
  const { data } = await supabase
    .from("notifications")
    .update({ status: "completed", updated_at: new Date().toISOString() })
    .eq("id", notificationId)
    .in("status", ["queued", "dispatched"]) // don't override an already-terminal decision
    .select("id, category, priority, event_type");

  // Only the call that actually closed the notification out gets here, so this
  // fires once. A money notification that ran out of channels is something ops
  // must be able to see — it used to close silently. Retries never get here.
  const row = data?.[0];
  if (row && isMoneyNotificationCategory(row.category)) {
    const { data: failed } = await supabase
      .from("notification_deliveries")
      .select("failed_reason")
      .eq("notification_id", notificationId)
      .not("failed_reason", "is", null)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    await reportUndeliveredMoneyNotification({
      notificationId,
      category: row.category as string,
      eventType: row.event_type as string,
      priority: row.priority as string,
      reason: failed?.failed_reason ?? "every delivery channel failed or expired",
    });
  }
}

// ── Push receipts (provider-level delivery truth) ───────────────────────────
//
// Expo answering "ok" to a send only means it queued the message. The real
// outcome — handed to APNs/FCM, or rejected (e.g. the app was uninstalled) —
// arrives later as a receipt. Each accepted ticket is stored per device, and
// processPushReceipts() polls for the outcome. What this can and cannot know:
//   receipt ok     -> Expo/APNs/FCM accepted it for that device. It still does
//                     NOT prove the phone displayed it (device offline, OS
//                     notification settings, Do Not Disturb) — only a person
//                     holding a phone can verify that.
//   receipt error  -> definitive for that device (DeviceNotRegistered etc.).
// A delivery whose every device errored is treated as a permanent push
// failure and goes through the normal escalation (push -> SMS -> dead-letter).
// The new table is not in the generated schema types yet, hence the loose client.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;

const RECEIPT_MIN_AGE_MS = 15 * 60 * 1000;            // Expo advises waiting ~15 minutes
const RECEIPT_GIVE_UP_AFTER_MS = 26 * 60 * 60 * 1000; // Expo keeps receipts 24h

export async function recordPushTicket(deliveryId: string, deviceToken: string, ticketId: string): Promise<void> {
  const { error } = await db.from("notification_push_receipts").insert({
    delivery_id: deliveryId, device_token: deviceToken, expo_ticket_id: ticketId,
  });
  if (error && error.code !== "23505") {
    console.error("[PUSH_RECEIPTS] failed to record ticket:", error.message);
  }
}

export async function processPushReceipts(limit = 300, minAgeMs = RECEIPT_MIN_AGE_MS): Promise<{
  checked: number; ok: number; errored: number; expired: number; escalated: number;
}> {
  const result = { checked: 0, ok: 0, errored: 0, expired: 0, escalated: 0 };
  const now = Date.now();

  const { data: pending, error } = await db
    .from("notification_push_receipts")
    .select("id, delivery_id, device_token, expo_ticket_id, created_at")
    .eq("status", "pending")
    .lte("created_at", new Date(now - minAgeMs).toISOString())
    .order("created_at", { ascending: true })
    .limit(limit);
  if (error || !pending || pending.length === 0) {
    if (error) console.error("[PUSH_RECEIPTS] fetch failed:", error.message);
    return result;
  }

  type PendingRow = { id: string; delivery_id: string; device_token: string; expo_ticket_id: string; created_at: string };
  const receipts = await notificationProviders.getPushReceipts((pending as PendingRow[]).map((p) => p.expo_ticket_id));
  const touchedDeliveries = new Set<string>();

  for (const row of pending as PendingRow[]) {
    const r = receipts[row.expo_ticket_id];
    const checkedAt = new Date().toISOString();
    result.checked++;

    if (!r) {
      // No receipt yet. Give up once Expo can no longer have one.
      if (now - new Date(row.created_at).getTime() > RECEIPT_GIVE_UP_AFTER_MS) {
        await db.from("notification_push_receipts").update({ status: "expired", checked_at: checkedAt, error_message: "no receipt available from provider" }).eq("id", row.id);
        result.expired++;
        touchedDeliveries.add(row.delivery_id);
      }
      continue;
    }

    if (r.status === "ok") {
      await db.from("notification_push_receipts").update({ status: "ok", checked_at: checkedAt }).eq("id", row.id);
      result.ok++;
    } else {
      await db.from("notification_push_receipts")
        .update({ status: "error", checked_at: checkedAt, error_code: r.error ?? null, error_message: r.message ?? null })
        .eq("id", row.id);
      result.errored++;
      // The one definitive stale-token signal Expo gives: stop sending to it.
      if (r.error === "DeviceNotRegistered") {
        await supabase.from("device_tokens").update({ active: false }).eq("token", row.device_token);
      }
    }
    touchedDeliveries.add(row.delivery_id);
  }

  for (const deliveryId of touchedDeliveries) {
    if (await settleDeliveryFromReceipts(deliveryId)) result.escalated++;
  }
  return result;
}

// Looks at every device receipt for one delivery. Returns true if it turned
// out that the push permanently failed everywhere and was escalated.
async function settleDeliveryFromReceipts(deliveryId: string): Promise<boolean> {
  const { data: rows } = await db.from("notification_push_receipts").select("status").eq("delivery_id", deliveryId);
  const statuses = (rows ?? []).map((r: { status: string }) => r.status);
  if (statuses.length === 0 || statuses.includes("pending")) return false; // still waiting on a device

  const { data: d } = await supabase
    .from("notification_deliveries")
    .select("id, notification_id, channel, channel_role, attempt_number, status")
    .eq("id", deliveryId)
    .maybeSingle();
  if (!d || d.status !== "sent") return false; // already settled by something else

  if (statuses.includes("ok")) {
    // Provider confirmed hand-off to at least one device. 'delivered' here
    // means exactly that — not that a screen showed it.
    await supabase.from("notification_deliveries")
      .update({ status: "delivered", delivered_at: new Date().toISOString() })
      .eq("id", deliveryId).eq("status", "sent");
    return false;
  }

  // Every device errored or expired: a permanent push failure.
  const context = await fetchNotificationContext(d.notification_id);
  if (!context) return false;
  await handleUnrecoverable(
    d as unknown as QueuedDelivery, context, PRIORITY_TIER_DEFAULTS[context.priority],
    "push rejected by provider for every device (receipt error or no receipt)",
  );
  return true;
}
