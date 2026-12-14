import { Router } from "express";
import { createHash, randomBytes, timingSafeEqual } from "crypto";
import rateLimit, { ipKeyGenerator } from "express-rate-limit";
import { supabase } from "../lib/supabase";
import { EVENT_REGISTRY } from "../lib/eventRegistry";
import { PREFERENCE_GATED_CHANNELS } from "../lib/notificationDecisionEngine";
import type { NotificationCategory } from "../lib/notificationTypes";
import { safeClientMessage } from "../lib/customerErrors";
import { requireBoundDevice } from "../middleware/requireBoundDevice";
import { requireBoundPhoneForStageBReads } from "../middleware/requireBoundPhoneForStageBReads";

// ── Notification Inbox — user-facing read API ──────────────────────────────
//
// The generation/delivery pipeline (notificationDecisionEngine.ts,
// notificationQueue.ts, eventProcessor.ts) already writes real rows to
// `notifications`/`notification_deliveries` — confirmed live and working
// end-to-end during the Layer 17 support-workflow verification pass. What
// never existed was any route letting a user read their own notifications.
// This file is that route only — no generation/decision logic lives here.
//
// Read state: `notifications.read_at` (added this pass) is the single
// source of truth for "has the user seen this" — not
// `notification_deliveries.opened_at`, since critical/high priority tiers
// (push/sms primary, per PRIORITY_TIER_DEFAULTS) never get an in_app
// delivery row at all, so a per-channel marker can't represent read state
// uniformly across every notification a user receives.
//
// Deep-link resolution: computed server-side from the notification's source
// `events` row (aggregate_type/aggregate_id/payload) rather than parsed
// client-side from rendered copy or guessed from category — the same
// principle as every other "server decides, client renders" boundary in
// this codebase.

const router = Router();

// A malformed id would make Postgres throw "invalid input syntax for type uuid"
// (a 500). Treat it exactly like an id that isn't yours: not found.
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const EMERGENCY_FUND_EVENT_IDS = new Set(["GS-19", "GS-20", "GS-21", "GS-22", "GS-23", "GS-24", "RL-05", "RL-06"]);
const KYC_EVENT_IDS = new Set(["IG-01", "IG-02", "IG-03", "IG-04", "IG-06", "IG-07"]);

type DeepLink =
  | { screen: "Security" }
  | { screen: "GroupDashboard"; params: { groupId: string } }
  | { screen: "EmergencyFund"; params: { groupId: string } }
  | { screen: "TicketDetail"; params: { ticketId: string } }
  | { screen: "Activity"; params: { initialFilter?: string } }
  | { screen: "BvnNin" }
  | null;

export function resolveDeepLink(
  canonicalEventId: string,
  aggregateType: string | null,
  aggregateId: string | null,
  payload: Record<string, unknown> | null,
): DeepLink {
  const ticketId = payload?.ticketId as string | undefined;
  if (ticketId && canonicalEventId.startsWith("SC-")) {
    return { screen: "TicketDetail", params: { ticketId } };
  }

  if (aggregateType === "group" && aggregateId) {
    if (EMERGENCY_FUND_EVENT_IDS.has(canonicalEventId)) {
      return { screen: "EmergencyFund", params: { groupId: aggregateId } };
    }
    return { screen: "GroupDashboard", params: { groupId: aggregateId } };
  }

  if (canonicalEventId.startsWith("MM-")) {
    return { screen: "Activity", params: {} };
  }

  if (KYC_EVENT_IDS.has(canonicalEventId)) {
    return { screen: "BvnNin" };
  }

  // Security & Risk events (new device, PIN changed, account restricted, ...)
  // land on the Security screen, where the user can review devices and PIN.
  if (canonicalEventId.startsWith("SR-")) {
    return { screen: "Security" };
  }

  return null;
}

// GET /notifications — paginated list, newest first
router.get("/", requireBoundPhoneForStageBReads, async (req, res) => {
  const { page: rawPage, limit: rawLimit, unreadOnly, category } = req.query as Record<string, string | undefined>;
  const page   = Math.max(1, parseInt(rawPage  ?? "1") || 1);
  const limit  = Math.min(50, parseInt(rawLimit ?? "20") || 20);
  const offset = (page - 1) * limit;

  try {
    let query = supabase
      .from("notifications")
      .select("id, event_id, event_type, category, priority, rendered_copy, template_variables, read_at, created_at", { count: "exact" })
      .eq("user_id", req.userId)
      .order("created_at", { ascending: false })
      .range(offset, offset + limit - 1);

    if (unreadOnly === "true") query = query.is("read_at", null);
    if (category) query = query.eq("category", category);

    const { data, count, error } = await query;
    if (error) throw error;

    const rows = data ?? [];

    // Resolve deep-link context in one batch query rather than N+1 — only
    // for rows that actually have a source event (time-based notifications
    // like RL-04 have event_id: null and simply get no deep link).
    const eventIds = rows.map(r => r.event_id).filter((id): id is string => !!id);
    const eventsById = new Map<string, { aggregate_type: string; aggregate_id: string; payload: Record<string, unknown> | null }>();

    if (eventIds.length > 0) {
      const { data: events } = await supabase
        .from("events")
        .select("id, aggregate_type, aggregate_id, payload")
        .in("id", eventIds);
      for (const e of events ?? []) {
        eventsById.set(e.id, { aggregate_type: e.aggregate_type, aggregate_id: e.aggregate_id, payload: e.payload as Record<string, unknown> | null });
      }
    }

    const notifications = rows.map(n => {
      const src = n.event_id ? eventsById.get(n.event_id) : undefined;
      return {
        id:          n.id,
        canonicalEventId: n.event_type,
        category:    n.category,
        priority:    n.priority,
        // The registry's `name` (e.g. "Transfer received") is the closest
        // real equivalent to a title — templates only ever define one
        // combined `copy` string (confirmed in notificationTemplates.ts),
        // there's no separate title/body pair anywhere in the pipeline.
        title:       EVENT_REGISTRY[n.event_type]?.name ?? "Notification",
        body:        n.rendered_copy,
        read:        n.read_at !== null,
        readAt:      n.read_at,
        createdAt:   n.created_at,
        deepLink:    resolveDeepLink(n.event_type, src?.aggregate_type ?? null, src?.aggregate_id ?? null, src?.payload ?? null),
      };
    });

    const { count: unreadCount } = await supabase
      .from("notifications")
      .select("id", { count: "exact", head: true })
      .eq("user_id", req.userId)
      .is("read_at", null);

    res.json({ success: true, notifications, total: count ?? 0, unreadCount: unreadCount ?? 0, page, limit });
  } catch (err: unknown) {
    res.status(500).json({ error: safeClientMessage(err, "Failed to fetch notifications") });
  }
});

// GET /notifications/unread-count — lightweight, for a badge that polls independently of the full list
router.get("/unread-count", requireBoundPhoneForStageBReads, async (req, res) => {
  try {
    const { count, error } = await supabase
      .from("notifications")
      .select("id", { count: "exact", head: true })
      .eq("user_id", req.userId)
      .is("read_at", null);

    if (error) throw error;
    res.json({ success: true, unreadCount: count ?? 0 });
  } catch (err: unknown) {
    res.status(500).json({ error: safeClientMessage(err, "Failed to fetch unread count") });
  }
});

// GET /notifications/:id/deep-link — where a tapped push notification should go.
// Same resolver the inbox list uses (resolveDeepLink); scoped to the caller's
// own notifications so a push payload id can never reveal someone else's target.
router.get("/:id/deep-link", requireBoundPhoneForStageBReads, async (req, res) => {
  const { id } = req.params;
  if (!UUID_REGEX.test(id)) {
    res.status(404).json({ error: "Notification not found" });
    return;
  }
  try {
    const { data: n, error } = await supabase
      .from("notifications")
      .select("id, event_id, event_type")
      .eq("id", id)
      .eq("user_id", req.userId)
      .maybeSingle();
    if (error) throw error;
    if (!n) {
      res.status(404).json({ error: "Notification not found" });
      return;
    }

    let src: { aggregate_type: string; aggregate_id: string; payload: Record<string, unknown> | null } | undefined;
    if (n.event_id) {
      const { data: e } = await supabase
        .from("events")
        .select("aggregate_type, aggregate_id, payload")
        .eq("id", n.event_id)
        .maybeSingle();
      if (e) src = { aggregate_type: e.aggregate_type, aggregate_id: e.aggregate_id, payload: e.payload as Record<string, unknown> | null };
    }

    res.json({
      success: true,
      deepLink: resolveDeepLink(n.event_type, src?.aggregate_type ?? null, src?.aggregate_id ?? null, src?.payload ?? null),
    });
  } catch (err: unknown) {
    res.status(500).json({ error: safeClientMessage(err, "Failed to resolve notification link") });
  }
});

// POST /notifications/:id/read — mark one notification read
router.post("/:id/read", async (req, res) => {
  const { id } = req.params;
  if (!UUID_REGEX.test(id)) {
    res.status(404).json({ error: "Notification not found" });
    return;
  }
  try {
    const { data, error } = await supabase
      .from("notifications")
      .update({ read_at: new Date().toISOString() })
      .eq("id", id)
      .eq("user_id", req.userId)
      .is("read_at", null) // idempotent — a second call is a harmless no-op, not an error
      .select("id")
      .maybeSingle();

    if (error) throw error;
    res.json({ success: true, alreadyRead: !data });
  } catch (err: unknown) {
    res.status(500).json({ error: safeClientMessage(err, "Failed to mark notification read") });
  }
});

// POST /notifications/read-all — mark every unread notification read
router.post("/read-all", async (req, res) => {
  try {
    const { data, error } = await supabase
      .from("notifications")
      .update({ read_at: new Date().toISOString() })
      .eq("user_id", req.userId)
      .is("read_at", null)
      .select("id");

    if (error) throw error;
    res.json({ success: true, markedCount: (data ?? []).length });
  } catch (err: unknown) {
    res.status(500).json({ error: safeClientMessage(err, "Failed to mark all notifications read") });
  }
});

// ── Preferences (Profile & Settings Production Pass, 2026-07-22) ───────────
//
// `notification_preferences` (user_id, category, channel, enabled) already
// existed and was already the real, live input isChannelEnabled() (the
// frozen Decision Engine) reads before dispatching every push/SMS/email —
// confirmed by reading notificationDecisionEngine.ts directly. It just had
// no route letting a user actually set their own rows; NotificationsScreen
// has shown 11 toggles against fake local state since it was built. The 11
// toggles map exactly 1:1 onto the real NotificationCategory enum — not a
// coincidence, the screen was clearly built against this schema and never
// wired up.
//
// One toggle per category (matching the existing UI, not rebuilt) turns
// off every *preference-gated* channel for that category at once
// (PREFERENCE_GATED_CHANNELS — push/sms/email; in_app/whatsapp are never
// gated by preference, per the Decision Engine's own existing design, left
// untouched). A missing row means "use the default", so turning a category
// back on deletes its override rows rather than writing enabled:true rows —
// either is correct, deleting is simply less state to keep consistent.
const ALL_CATEGORIES: NotificationCategory[] = [
  "group_contributions", "payouts", "group_activity", "low_balance",
  "transaction_alerts", "security_alerts", "monthly_statements", "receipts",
  "promotions", "account_verification", "support_updates",
];

// Marketing categories are opt-IN under NDPA — the only category this
// applies to is `promotions` (see docs/legal/CONSENT_LANGUAGE.md, Section 4).
// Every other category is essential/transactional and stays opt-out, as it
// already was.
const MARKETING_CATEGORIES: NotificationCategory[] = ["promotions"];

// Security alerts (new device, PIN changed, account frozen...) are how a user
// finds out their account is being tampered with. Switching them off would
// silently suppress Critical-tier notifications entirely (the Decision
// Engine's preference gate), so this category is always on and can't be
// toggled by the user.
const ALWAYS_ON_CATEGORIES: NotificationCategory[] = ["security_alerts"];

// GET /notifications/preferences — non-marketing categories default true
// unless every gated channel has an explicit disabling override; marketing
// categories default false unless every gated channel has an explicit
// enabling override.
router.get("/preferences", async (req, res) => {
  try {
    const { data, error } = await supabase
      .from("notification_preferences")
      .select("category, channel, enabled")
      .eq("user_id", req.userId)
      .in("channel", PREFERENCE_GATED_CHANNELS);
    if (error) throw error;

    const preferences = Object.fromEntries(
      ALL_CATEGORIES.map(category => {
        if (ALWAYS_ON_CATEGORIES.includes(category)) return [category, true];
        const rowsForCategory = (data ?? []).filter(r => r.category === category);
        if (MARKETING_CATEGORIES.includes(category)) {
          const allGatedChannelsEnabled =
            PREFERENCE_GATED_CHANNELS.length > 0 &&
            PREFERENCE_GATED_CHANNELS.every(ch => rowsForCategory.some(r => r.channel === ch && r.enabled === true));
          return [category, allGatedChannelsEnabled];
        }
        const allGatedChannelsDisabled =
          PREFERENCE_GATED_CHANNELS.length > 0 &&
          PREFERENCE_GATED_CHANNELS.every(ch => rowsForCategory.some(r => r.channel === ch && r.enabled === false));
        return [category, !allGatedChannelsDisabled];
      })
    );

    res.json({ success: true, preferences });
  } catch (err: unknown) {
    res.status(500).json({ error: safeClientMessage(err, "Failed to fetch notification preferences") });
  }
});

// PATCH /notifications/preferences — body: { category: NotificationCategory, enabled: boolean }
router.patch("/preferences", async (req, res) => {
  const { category, enabled } = req.body as { category?: string; enabled?: boolean };
  if (!category || !ALL_CATEGORIES.includes(category as NotificationCategory)) {
    res.status(400).json({ error: "A valid notification category is required" });
    return;
  }
  if (typeof enabled !== "boolean") {
    res.status(400).json({ error: "enabled must be a boolean" });
    return;
  }
  if (ALWAYS_ON_CATEGORIES.includes(category as NotificationCategory)) {
    res.status(400).json({ error: "Security alerts protect your account and can't be turned off." });
    return;
  }

  // Marketing categories are opt-in (default off) — writing an override row
  // is how the user records wanting them, not how they decline them. Every
  // other category stays opt-out (default on), unchanged from before.
  const isMarketing = MARKETING_CATEGORIES.includes(category as NotificationCategory);
  const revertToDefault = isMarketing ? !enabled : enabled;

  try {
    if (revertToDefault) {
      // Reverting to the default is "no override row" — simpler than
      // writing rows that would need cleaning up later.
      const { error } = await supabase
        .from("notification_preferences")
        .delete()
        .eq("user_id", req.userId)
        .eq("category", category)
        .in("channel", PREFERENCE_GATED_CHANNELS);
      if (error) throw error;
    } else {
      const rows = PREFERENCE_GATED_CHANNELS.map(channel => ({
        user_id: req.userId, category, channel, enabled, updated_at: new Date().toISOString(),
      }));
      const { error } = await supabase
        .from("notification_preferences")
        .upsert(rows, { onConflict: "user_id,category,channel" });
      if (error) throw error;
    }

    res.json({ success: true, category, enabled });
  } catch (err: unknown) {
    res.status(500).json({ error: safeClientMessage(err, "Failed to update notification preference") });
  }
});

// ── Push token registration (notification delivery) ───────────────────────
// Writes the existing device_tokens table (notificationQueue.ts's
// fetchDeliveryTarget already reads exactly this table/columns for the "push"
// channel). token is UNIQUE, so upserting on it also handles a phone changing
// hands: the row moves to whoever registers it last, and the previous owner
// stops receiving that device's pushes. Lives here, not under /auth, so it is
// not charged against authLimiter's strict 10-per-15-min-per-IP budget (shared
// carrier-NAT IPs would otherwise lock real users out of login).
function hashReleaseSecret(secret: string): string {
  return createHash("sha256").update(secret).digest("hex");
}

const EXPO_PUSH_TOKEN_REGEX = /^Expo(nent)?PushToken\[[^\]\s]+\]$/;

router.post("/push-token", requireBoundDevice, async (req, res) => {
  const { token, platform } = req.body as { token?: string; platform?: string };
  if (!token || typeof token !== "string" || !EXPO_PUSH_TOKEN_REGEX.test(token)) {
    res.status(400).json({ error: "A valid Expo push token is required" });
    return;
  }
  if (platform !== "ios" && platform !== "android") {
    res.status(400).json({ error: "platform must be 'ios' or 'android'" });
    return;
  }

  try {
    // A fresh release secret is issued on every registration; only its hash is
    // stored. The app keeps it so it can release this token later even with no
    // valid session (offline logout) — and because every registration (by
    // anyone) replaces it, an old pending release can never switch off a newer
    // registration of the same token. See pushTokenReleaseRouter below.
    const releaseSecret = randomBytes(32).toString("hex");
    const { error } = await supabase.from("device_tokens").upsert(
      { user_id: req.userId!, token, platform, active: true, last_seen_at: new Date().toISOString(), release_secret_hash: hashReleaseSecret(releaseSecret) },
      { onConflict: "token" },
    );
    if (error) throw error;
    res.json({ success: true, releaseSecret });
  } catch (err: unknown) {
    res.status(500).json({ error: safeClientMessage(err, "Failed to register push token") });
  }
});

// Deactivates (never deletes) this user's row for the given token — used on
// logout so a signed-out phone stops receiving the previous user's pushes.
router.delete("/push-token", requireBoundDevice, async (req, res) => {
  const { token } = req.body as { token?: string };
  if (!token || typeof token !== "string") {
    res.status(400).json({ error: "token is required" });
    return;
  }
  try {
    const { error } = await supabase
      .from("device_tokens")
      .update({ active: false })
      .eq("user_id", req.userId!)
      .eq("token", token);
    if (error) throw error;
    res.json({ success: true });
  } catch (err: unknown) {
    res.status(500).json({ error: safeClientMessage(err, "Failed to deactivate push token") });
  }
});

// ── Offline-logout release (public, mounted BEFORE authMiddleware) ──────────
//
// Scenario: a user logs out with no connection. The app drops its session, so
// the authenticated DELETE above is impossible — and until something tells the
// server, that phone's token stays active for the old account, meaning that
// account's notifications keep lighting up a phone that now belongs to whoever
// holds it. This endpoint lets the app finish the job later, with no session,
// by proving it holds the token: it must present the release secret the server
// issued for that exact registration.
//
//  - Wrong / stale / missing secret, or unknown token: nothing happens, and the
//    response is identical to success (no way to probe which tokens exist).
//  - A stale secret is harmless: any later registration of the token (by this
//    user or the next person to sign in on the phone) rotates the secret.
//  - Only the one token is touched; the user's other devices keep working.
const releaseLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => ipKeyGenerator(req.ip ?? "") ?? "anonymous",
  message: { error: "Too many requests. Please slow down." },
});

export const pushTokenReleaseRouter = Router();

export async function releasePushToken(token: unknown, releaseSecret: unknown): Promise<boolean> {
  if (typeof token !== "string" || typeof releaseSecret !== "string" || !token || !releaseSecret) return false;
  const { data } = await supabase
    .from("device_tokens")
    .select("id, release_secret_hash")
    .eq("token", token)
    .eq("active", true)
    .maybeSingle();
  const stored = data?.release_secret_hash;
  if (!data || !stored) return false;

  const a = Buffer.from(stored, "hex");
  const b = Buffer.from(hashReleaseSecret(releaseSecret), "hex");
  if (a.length !== b.length || !timingSafeEqual(a, b)) return false;

  // Conditional on the hash we just verified: if the token was re-registered
  // in the meantime, this matches nothing.
  const { error } = await supabase
    .from("device_tokens")
    .update({ active: false })
    .eq("id", data.id)
    .eq("release_secret_hash", stored);
  return !error;
}

pushTokenReleaseRouter.post("/", releaseLimiter, async (req, res) => {
  const { token, releaseSecret } = (req.body ?? {}) as { token?: unknown; releaseSecret?: unknown };
  try {
    await releasePushToken(token, releaseSecret);
  } catch (err) {
    console.error("[PUSH_TOKEN_RELEASE] failed:", (err as Error).message);
  }
  res.json({ success: true });
});

export default router;
