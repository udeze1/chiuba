import { Router } from "express";
import { supabase } from "../lib/supabase";
import { EVENT_REGISTRY } from "../lib/eventRegistry";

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

const EMERGENCY_FUND_EVENT_IDS = new Set(["GS-19", "GS-20", "GS-21", "GS-22", "GS-23", "GS-24", "RL-05", "RL-06"]);
const KYC_EVENT_IDS = new Set(["IG-01", "IG-02", "IG-03", "IG-04", "IG-06", "IG-07"]);

type DeepLink =
  | { screen: "GroupDashboard"; params: { groupId: string } }
  | { screen: "EmergencyFund"; params: { groupId: string } }
  | { screen: "TicketDetail"; params: { ticketId: string } }
  | { screen: "Activity"; params: { initialFilter?: string } }
  | { screen: "BvnNin" }
  | null;

function resolveDeepLink(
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

  return null;
}

// GET /notifications — paginated list, newest first
router.get("/", async (req, res) => {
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
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to fetch notifications" });
  }
});

// GET /notifications/unread-count — lightweight, for a badge that polls independently of the full list
router.get("/unread-count", async (req, res) => {
  try {
    const { count, error } = await supabase
      .from("notifications")
      .select("id", { count: "exact", head: true })
      .eq("user_id", req.userId)
      .is("read_at", null);

    if (error) throw error;
    res.json({ success: true, unreadCount: count ?? 0 });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to fetch unread count" });
  }
});

// POST /notifications/:id/read — mark one notification read
router.post("/:id/read", async (req, res) => {
  const { id } = req.params;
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
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to mark notification read" });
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
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to mark all notifications read" });
  }
});

export default router;
