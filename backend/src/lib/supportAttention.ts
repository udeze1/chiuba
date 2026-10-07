import { supabase } from "./supabase";
import { raiseOnce } from "./notificationDeliveryHealth";

// ── "Is there new support work for staff?" ──────────────────────────────────
//
// Staff used to learn about a new ticket or a customer reply only by opening
// the Tickets page and reading the list. This answers the question directly,
// from data that already exists — no unread-tracking table, no new events:
//
//   a ticket is AWAITING STAFF when it is open / in_progress and either it has
//   no messages yet (a brand-new ticket) or the latest message is from the
//   customer (a reply nobody has answered).
//
// It is exposed two ways: GET /support/admin/attention (the ops dashboard
// polls it for a nav badge and a "waiting" marker on the list), and a
// scheduled check that raises an open ops alert when a customer has been
// waiting too long or the queue backs up — so it surfaces even if nobody has
// the dashboard open. Staff push notifications were considered and not
// chosen: the ops team works in the web dashboard, and a push needs staff to
// have the customer app installed with push credentials (see
// docs/RECOMMENDATIONS.md).

// Same org the support routes use (routes/support.ts).
export const SUPPORT_ORG_ID = process.env.CHIUBA_ORG_ID ?? "chiuba-main";

// uuid dedupe key for the one queue-wide alert (entity_id is a uuid column).
export const SUPPORT_QUEUE_ENTITY_ID = "00000000-0000-4000-8000-0000000000a2";

const WAITING_ALERT_AFTER_MS = 30 * 60 * 1000;   // customer waiting 30 min with no staff reply
export const BACKLOG_ALERT_THRESHOLD = 10;       // this many tickets waiting at once
const MAX_TICKETS_SCANNED = 1000;
const MAX_MESSAGES_SCANNED = 10000;

export type AwaitingTicket = {
  ticketId: string;
  reason: "new_ticket" | "customer_replied";
  waitingSince: string;
  assignedTo: string | null;
  priority: string | null;
};

export type SupportAttention = {
  awaitingStaff: number;
  unassigned: number;
  oldestWaitingMinutes: number | null;
  tickets: AwaitingTicket[];          // oldest-waiting first
};

export async function getSupportAttention(orgId: string, nowMs = Date.now()): Promise<SupportAttention> {
  const { data: tickets, error } = await supabase
    .from("support_tickets")
    .select("id, status, priority, assigned_to, created_at")
    .eq("org_id", orgId)
    .in("status", ["open", "in_progress"])
    .order("created_at", { ascending: true })
    .limit(MAX_TICKETS_SCANNED);
  if (error) throw error;

  const rows = tickets ?? [];
  if (rows.length === 0) return { awaitingStaff: 0, unassigned: 0, oldestWaitingMinutes: null, tickets: [] };

  // Latest message per ticket (newest first, first one seen wins).
  const { data: messages, error: msgError } = await supabase
    .from("ticket_messages")
    .select("ticket_id, sender_type, created_at")
    .in("ticket_id", rows.map(t => t.id))
    .order("created_at", { ascending: false })
    .limit(MAX_MESSAGES_SCANNED);
  if (msgError) throw msgError;

  const latest = new Map<string, { sender_type: string; created_at: string | null }>();
  for (const m of messages ?? []) if (!latest.has(m.ticket_id)) latest.set(m.ticket_id, m);

  const awaiting: AwaitingTicket[] = [];
  for (const t of rows) {
    const last = latest.get(t.id);
    if (!last) {
      awaiting.push({ ticketId: t.id, reason: "new_ticket", waitingSince: t.created_at ?? new Date(nowMs).toISOString(), assignedTo: t.assigned_to, priority: t.priority });
    } else if (last.sender_type === "user") {
      awaiting.push({ ticketId: t.id, reason: "customer_replied", waitingSince: last.created_at ?? t.created_at ?? new Date(nowMs).toISOString(), assignedTo: t.assigned_to, priority: t.priority });
    }
  }
  awaiting.sort((a, b) => new Date(a.waitingSince).getTime() - new Date(b.waitingSince).getTime());

  return {
    awaitingStaff: awaiting.length,
    unassigned: awaiting.filter(a => !a.assignedTo).length,
    oldestWaitingMinutes: awaiting.length ? Math.max(0, Math.floor((nowMs - new Date(awaiting[0].waitingSince).getTime()) / 60000)) : null,
    tickets: awaiting,
  };
}

export async function runSupportStaffAttentionCheck(orgId: string): Promise<{
  success: boolean; raised: number; errors: string[];
}> {
  const errors: string[] = [];
  let raised = 0;
  try {
    const attention = await getSupportAttention(orgId);
    const now = Date.now();

    for (const t of attention.tickets) {
      if (now - new Date(t.waitingSince).getTime() < WAITING_ALERT_AFTER_MS) continue;
      const did = await raiseOnce({
        eventType: "support_ticket_awaiting_staff",
        sourceLayer: 17,
        entityType: "support_ticket",
        entityId: t.ticketId,
        severity: t.priority === "high" ? "high" : "medium",
        metadata: { reason: t.reason, waitingSince: t.waitingSince, assignedTo: t.assignedTo, priority: t.priority },
      });
      if (did) raised++;
    }

    if (attention.awaitingStaff >= BACKLOG_ALERT_THRESHOLD) {
      const did = await raiseOnce({
        eventType: "support_queue_backlog",
        sourceLayer: 17,
        entityType: "support_queue",
        entityId: SUPPORT_QUEUE_ENTITY_ID,
        severity: "high",
        metadata: { awaitingStaff: attention.awaitingStaff, unassigned: attention.unassigned, oldestWaitingMinutes: attention.oldestWaitingMinutes },
      });
      if (did) raised++;
    }
  } catch (err) {
    errors.push((err as Error).message);
  }
  return { success: errors.length === 0, raised, errors };
}
