import { supabase } from "./supabase";
import { emitEvent } from "./events";
import { readAll, chunk } from "./pagedRead";

// ── Layer 17 — Support Intelligence ────────────────────────────────────────────
//
// Five concerns addressed here (per architectural risk audit):
//   A. SLA engine — first response + resolution targets with breach detection
//   B. State machine — formally enforced status transitions (not implicit)
//   C. Assignment history — readable from admin_actions (no new table needed)
//   D. Chargeback linkage — enforced at service layer (ticket required)
//   E. Attachment ownership — file URL path validation
//   +  Support intelligence — priority scoring, auto-routing, fraud auto-escalation

const ORG_ID = process.env.CHIUBA_ORG_ID ?? "chiuba-main";

// Moved here from routes/support.ts (Notification Roadmap Phase 1.5, SC-09)
// so this file's new SLA-nudge code can use the same human-readable ticket
// reference support.ts's user-facing responses already show, without a
// circular import (support.ts already imports several functions from this
// file). support.ts re-imports this instead of defining its own copy.
export function generateTicketRef(id: string, createdAt: string): string {
  const year = new Date(createdAt).getFullYear();
  const shortId = id.replace(/-/g, "").slice(-6).toUpperCase();
  return `TK-${year}-${shortId}`;
}

// ── B. FORMAL STATE MACHINE ───────────────────────────────────────────────────
//
// Allowed transitions:
//   open        → in_progress, closed
//   in_progress → resolved, open, closed
//   resolved    → closed, open  (re-opens if user replies)
//   closed      → (terminal — immutable per fintech audit rules)

export const VALID_TRANSITIONS: Record<string, string[]> = {
  open:        ["in_progress", "closed"],
  in_progress: ["resolved", "open", "closed"],
  resolved:    ["closed", "open"],
  closed:      [],
};

export function isValidTransition(from: string, to: string): boolean {
  return (VALID_TRANSITIONS[from] ?? []).includes(to);
}

export function getValidNextStatuses(current: string): string[] {
  return VALID_TRANSITIONS[current] ?? [];
}

// ── A. SLA ENGINE ─────────────────────────────────────────────────────────────
//
// SLA targets by ticket priority.
// first_response: time from ticket creation to first agent reply
// resolution:     time from ticket creation to resolved status

const SLA_HOURS: Record<string, { firstResponse: number; resolution: number }> = {
  high:   { firstResponse: 1,  resolution: 4   },
  normal: { firstResponse: 4,  resolution: 24  },
  low:    { firstResponse: 8,  resolution: 72  },
};

export type SLAStatus = {
  priority:                "high" | "normal" | "low";
  slaTargets:              { firstResponseHours: number; resolutionHours: number };
  firstResponseTime:       string | null;   // ISO — when first agent replied
  firstResponseMinutes:    number | null;   // actual elapsed
  firstResponseBreached:   boolean;
  resolutionTime:          string | null;   // ISO — when resolved (approx)
  resolutionHoursElapsed:  number | null;
  resolutionBreached:      boolean;
  slaStatus:               "within_sla" | "at_risk" | "breached";
  timeToFirstResponseBreach: number | null; // minutes remaining (negative = already breached)
  timeToResolutionBreach:    number | null;
};

// One query for the first agent reply of every ticket in `ticketIds` (chunked
// so the IN list never outgrows a request URL) instead of one query per ticket.
// Tickets with no agent reply are simply absent from the returned map.
export async function loadFirstAgentReplies(ticketIds: string[]): Promise<Map<string, string>> {
  const first = new Map<string, string>();
  const CHUNK = 100;
  for (let i = 0; i < ticketIds.length; i += CHUNK) {
    const { data } = await supabase
      .from("ticket_messages")
      .select("ticket_id, created_at")
      .in("ticket_id", ticketIds.slice(i, i + CHUNK))
      .eq("sender_type", "agent")
      .order("created_at", { ascending: true })
      .limit(10000);
    for (const row of data ?? []) {
      if (!first.has(row.ticket_id)) first.set(row.ticket_id, row.created_at!); // ascending, so first seen = earliest
    }
  }
  return first;
}

export async function computeTicketSLA(params: {
  ticketId:  string;
  priority:  string | null;
  status:    string;
  createdAt: string;
  // Optional pre-fetched first-agent-reply time (null = known to have none).
  // Left undefined, the function looks it up itself exactly as before — single
  // ticket callers are unchanged; list callers pass the batched value.
  firstAgentReplyAt?: string | null;
}): Promise<SLAStatus> {
  const priority = (params.priority ?? "normal") as "high" | "normal" | "low";
  const targets  = SLA_HOURS[priority] ?? SLA_HOURS.normal;
  const created  = new Date(params.createdAt);
  const now      = new Date();

  const firstResponseDeadline = new Date(created.getTime() + targets.firstResponse * 3600000);
  const resolutionDeadline    = new Date(created.getTime() + targets.resolution    * 3600000);

  // Get first agent message
  const firstResponseTime: string | null = params.firstAgentReplyAt !== undefined
    ? params.firstAgentReplyAt
    : (await supabase
        .from("ticket_messages")
        .select("created_at")
        .eq("ticket_id", params.ticketId)
        .eq("sender_type", "agent")
        .order("created_at", { ascending: true })
        .limit(1)
        .maybeSingle()).data?.created_at ?? null;
  let firstResponseMinutes: number | null = null;
  let firstResponseBreached = false;

  if (firstResponseTime) {
    firstResponseMinutes = Math.round((new Date(firstResponseTime).getTime() - created.getTime()) / 60000);
    firstResponseBreached = firstResponseMinutes > targets.firstResponse * 60;
  } else {
    // No agent reply yet — breach if deadline passed
    firstResponseBreached = now > firstResponseDeadline;
  }

  // Resolution time — for resolved/closed tickets use updated_at as proxy
  const isResolved = params.status === "resolved" || params.status === "closed";
  const resolutionTime = isResolved
    ? (await supabase.from("support_tickets").select("updated_at").eq("id", params.ticketId).maybeSingle()).data?.updated_at ?? null
    : null;

  let resolutionHoursElapsed: number | null = null;
  let resolutionBreached = false;

  if (resolutionTime && isResolved) {
    resolutionHoursElapsed = (new Date(resolutionTime).getTime() - created.getTime()) / 3600000;
    resolutionBreached = resolutionHoursElapsed > targets.resolution;
  } else if (!isResolved) {
    resolutionBreached = now > resolutionDeadline;
  }

  const timeToFirstResponseBreach = firstResponseTime
    ? null
    : Math.round((firstResponseDeadline.getTime() - now.getTime()) / 60000);

  const timeToResolutionBreach = isResolved
    ? null
    : Math.round((resolutionDeadline.getTime() - now.getTime()) / 60000);

  // Overall SLA status
  let slaStatus: "within_sla" | "at_risk" | "breached";
  if (firstResponseBreached || resolutionBreached) {
    slaStatus = "breached";
  } else if (
    (timeToFirstResponseBreach !== null && timeToFirstResponseBreach < 30) ||
    (timeToResolutionBreach    !== null && timeToResolutionBreach    < 60)
  ) {
    slaStatus = "at_risk";
  } else {
    slaStatus = "within_sla";
  }

  return {
    priority,
    slaTargets:              { firstResponseHours: targets.firstResponse, resolutionHours: targets.resolution },
    firstResponseTime,
    firstResponseMinutes,
    firstResponseBreached,
    resolutionTime,
    resolutionHoursElapsed:  resolutionHoursElapsed !== null ? Math.round(resolutionHoursElapsed * 10) / 10 : null,
    resolutionBreached,
    slaStatus,
    timeToFirstResponseBreach,
    timeToResolutionBreach,
  };
}

// GET /support/admin/sla — returns SLA health dashboard across all open tickets
export async function getSLADashboard(): Promise<{
  totalOpen:          number;
  within_sla:         number;
  at_risk:            number;
  breached:           number;
  breachedTickets:    Array<{ id: string; subject: string; priority: string; createdAt: string }>;
}> {
  const { data: openTickets } = await supabase
    .from("support_tickets")
    .select("id, subject, priority, status, created_at")
    .eq("org_id", ORG_ID)
    .in("status", ["open", "in_progress"]);

  const firstReplies = await loadFirstAgentReplies((openTickets ?? []).map(t => t.id));

  const results = await Promise.all(
    (openTickets ?? []).map(async t => {
      const sla = await computeTicketSLA({
        ticketId: t.id, priority: t.priority, status: t.status, createdAt: t.created_at!,
        firstAgentReplyAt: firstReplies.get(t.id) ?? null,
      });
      return { ticket: t, sla };
    })
  );

  const within_sla  = results.filter(r => r.sla.slaStatus === "within_sla").length;
  const at_risk     = results.filter(r => r.sla.slaStatus === "at_risk").length;
  const breached    = results.filter(r => r.sla.slaStatus === "breached").length;
  const breachedTickets = results
    .filter(r => r.sla.slaStatus === "breached")
    .map(r => ({ id: r.ticket.id, subject: r.ticket.subject, priority: r.ticket.priority ?? "normal", createdAt: r.ticket.created_at! }));

  return { totalOpen: (openTickets ?? []).length, within_sla, at_risk, breached, breachedTickets };
}

// ── SLA BREACH DETECTION (scheduled) ──────────────────────────────────────────
//
// SC-08 (Internal — ops/support-lead visibility, never a user notification;
// the Decision Engine hard-rejects generating user-facing copy for an
// Internal event). Previously SLA breach was only ever computed on-demand
// (GET /support/admin/sla) — nothing proactively detected a breach as it
// happened. Runs on the scheduler; idempotent via an existence check against
// `events` so a ticket already flagged doesn't re-fire every run.

export async function runSLABreachDetection(): Promise<{
  success: boolean; checked: number; newlyBreached: number; errors: string[];
}> {
  const errors: string[] = [];
  let newlyBreached = 0;

  // Every open ticket, a page at a time (a bare select stops at 1,000 rows).
  const openTickets = await readAll<{ id: string; user_id: string; priority: string | null; status: string; created_at: string | null }>((from, to) =>
    supabase.from("support_tickets").select("id, user_id, priority, status, created_at")
      .eq("org_id", ORG_ID).in("status", ["open", "in_progress"]).order("id").range(from, to));

  const firstReplies = await loadFirstAgentReplies(openTickets.map(t => t.id));

  // Work out which tickets are breached without touching the database (the first
  // replies are already loaded), then look up "already flagged" for all of them at once.
  // This used to be one events query per breached ticket on every 15-minute run, which on
  // a few hundred open tickets took minutes.
  const breached: { ticket: (typeof openTickets)[number]; sla: SLAStatus }[] = [];
  for (const ticket of openTickets) {
    try {
      const sla = await computeTicketSLA({
        ticketId: ticket.id, priority: ticket.priority, status: ticket.status, createdAt: ticket.created_at!,
        firstAgentReplyAt: firstReplies.get(ticket.id) ?? null,
      });
      if (sla.slaStatus === "breached") breached.push({ ticket, sla });
    } catch (err) {
      errors.push(`${ticket.id}: ${(err as Error).message}`);
    }
  }

  const alreadyFlagged = new Set<string>();
  for (const userIds of chunk([...new Set(breached.map((b) => b.ticket.user_id))], 100)) {
    const flagged = await readAll<{ payload: { ticketId?: string } | null }>((from, to) =>
      supabase.from("events").select("payload")
        .eq("event_type", "support_ticket_sla_breached").in("aggregate_id", userIds).order("id").range(from, to));
    for (const e of flagged) if (e.payload?.ticketId) alreadyFlagged.add(e.payload.ticketId);
  }

  for (const { ticket, sla } of breached) {
    try {
      if (alreadyFlagged.has(ticket.id)) continue; // already flagged, don't re-alert every run

      await emitEvent({
        eventType: "support_ticket_sla_breached",
        aggregateId: ticket.user_id,
        aggregateType: "user",
        payload: {
          ticketId: ticket.id,
          priority: sla.priority,
          firstResponseBreached: sla.firstResponseBreached,
          resolutionBreached: sla.resolutionBreached,
        },
        source: "support_sla_scheduler",
      });

      // SC-09 — user-facing nudge, added alongside the existing internal
      // SC-08 signal above (Notification Roadmap Phase 1.5). Same
      // per-ticket dedup guard as SC-08 (the alreadyFlagged check above
      // covers this run; SC-09 piggybacks on that same "only once per
      // breach" gate rather than adding a second lookup).
      const expectedUpdateBy = new Date(Date.now() + 24 * 3600 * 1000).toISOString();
      await emitEvent({
        eventType: "support_ticket_taking_longer",
        aggregateId: ticket.user_id,
        aggregateType: "user",
        payload: {
          ticketRef: generateTicketRef(ticket.id, ticket.created_at!),
          expectedUpdateBy,
        },
        source: "support_sla_scheduler",
      }).catch(err => console.error("[EVENTS] support_ticket_taking_longer failed:", (err as Error).message));

      newlyBreached++;
    } catch (err) {
      errors.push(`${ticket.id}: ${(err as Error).message}`);
    }
  }

  return { success: errors.length === 0, checked: openTickets.length, newlyBreached, errors };
}

// ── PRIORITY SCORING ──────────────────────────────────────────────────────────
//
// Auto-assigns ticket priority at creation time based on:
//   1. Issue type (financial disputes = high)
//   2. User's active fraud flags (any open flag = high)
//   3. Severity keywords in description

const HIGH_PRIORITY_ISSUES = new Set([
  "Double debit", "Refund not received", "Failed transaction", "Money not received",
  "Account locked", "Card declined", "Lost or stolen card", "ATM withdrawal failed",
  "Identity mismatch",
]);

const HIGH_PRIORITY_KEYWORDS = [
  "fraud", "hack", "stolen", "unauthorized", "missing money",
  "not received", "double charge", "urgent", "scam",
];

export async function scorePriority(params: {
  issue:         string;
  topic:         string;
  description:   string;
  userId:        string;
}): Promise<"high" | "normal" | "low"> {
  // Rule 1: issue type
  if (HIGH_PRIORITY_ISSUES.has(params.issue)) return "high";

  // Rule 2: keyword scan in description
  const descLower = params.description.toLowerCase();
  if (HIGH_PRIORITY_KEYWORDS.some(kw => descLower.includes(kw))) return "high";

  // Rule 3: user has active fraud flags → elevate to high
  const { data: fraudFlags } = await supabase
    .from("fraud_flags")
    .select("id")
    .eq("user_id", params.userId)
    .eq("status", "open")
    .limit(1);

  if ((fraudFlags ?? []).length > 0) return "high";

  // Rule 4: "Other..." issues = low
  if (params.issue.startsWith("Other")) return "low";

  return "normal";
}

// ── AUTO-ROUTING ──────────────────────────────────────────────────────────────
//
// Maps ticket topic to the internal team responsible.
// Returned value is stored in ticket_escalations.to_team on auto-route.

const TEAM_ROUTING: Record<string, string> = {
  "Transactions & Payments": "payments-team",
  "Wallet & Balance":         "payments-team",
  "Cards & Withdrawals":      "payments-team",
  "Savings & Groups":         "groups-team",
  "KYC & Verification":       "compliance-team",
  "Account & Profile":        "support-team",
};

export function routeToTeam(ticketType: string): string {
  return TEAM_ROUTING[ticketType] ?? "support-team";
}

// ── E. ATTACHMENT OWNERSHIP VALIDATION ──────────────────────────────────────
//
// Validates that an uploaded storage path belongs to the requesting user.
// ticket-attachments is a private bucket (Layer 17 hardening pass) — clients
// only ever handle the storage PATH (tickets/{userId}/{filename}, the same
// shape returned by GET /support/upload-url), never a resolvable URL, so
// this parses a plain path string rather than attempting new URL(). Prevents
// a user submitting another user's storage path.

export function validateAttachmentOwnership(storagePath: string, userId: string): boolean {
  const pathParts = storagePath.split("/").filter(Boolean);
  const ticketsIdx = pathParts.indexOf("tickets");
  if (ticketsIdx === -1) return false;
  const ownerIdInPath = pathParts[ticketsIdx + 1];
  return ownerIdInPath === userId;
}

// ── ATTACHMENT SIGNED READ URLS ───────────────────────────────────────────────
//
// ticket_attachments.file_url stores the storage PATH, not a resolvable URL
// (private bucket — a raw path is never directly downloadable). Every read
// path (ticket detail, admin ticket detail) must exchange it for a fresh,
// short-lived signed URL server-side rather than returning the stored value
// as-is — same "server mediates access, client never gets a raw storage
// reference" principle already used for Download Statement.

export async function signAttachmentUrls<T extends { file_url: string }>(
  attachments: T[],
): Promise<(T & { signedUrl: string | null })[]> {
  return Promise.all(
    attachments.map(async (a) => {
      const { data, error } = await supabase.storage
        .from("ticket-attachments")
        .createSignedUrl(a.file_url, 900); // 15 minutes
      return { ...a, signedUrl: error ? null : data.signedUrl };
    })
  );
}

// ── FRAUD AUTO-ESCALATION ─────────────────────────────────────────────────────
//
// Called after ticket creation. If user has open fraud flags, auto-escalates
// the ticket to the fraud-team and writes to ticket_escalations.
// Returns true if escalation was triggered.

export async function checkFraudAutoEscalation(
  userId:   string,
  ticketId: string,
): Promise<boolean> {
  const { data: fraudFlags } = await supabase
    .from("fraud_flags")
    .select("id, flag_type, severity")
    .eq("user_id", userId)
    .eq("status", "open")
    .order("severity", { ascending: false })
    .limit(1);

  if (!fraudFlags || fraudFlags.length === 0) return false;

  const flag = fraudFlags[0];

  await Promise.all([
    supabase.from("ticket_escalations").insert({
      org_id:       ORG_ID,
      ticket_id:    ticketId,
      escalated_by: null,
      from_team:    "auto-triage",
      to_team:      "fraud-team",
      reason:       `Auto-escalated: user has open fraud flag (${flag.flag_type}, severity ${flag.severity})`,
    }),
    supabase.from("support_tickets").update({
      priority:   "high",
      updated_at: new Date().toISOString(),
    }).eq("id", ticketId),
  ]);

  return true;
}

// ── AGENT WORKLOAD ────────────────────────────────────────────────────────────
//
// Returns open + in_progress ticket counts per assigned agent.
// Used by GET /support/admin/workload to help balance assignment load.

export async function getAgentWorkload(): Promise<Array<{
  agentId: string; open: number; inProgress: number; total: number;
}>> {
  const { data } = await supabase
    .from("support_tickets")
    .select("assigned_to, status")
    .eq("org_id", ORG_ID)
    .not("assigned_to", "is", null)
    .in("status", ["open", "in_progress"]);

  const workload: Record<string, { open: number; inProgress: number }> = {};
  for (const ticket of data ?? []) {
    const agent = ticket.assigned_to!;
    if (!workload[agent]) workload[agent] = { open: 0, inProgress: 0 };
    if (ticket.status === "open")        workload[agent].open++;
    if (ticket.status === "in_progress") workload[agent].inProgress++;
  }

  return Object.entries(workload).map(([agentId, counts]) => ({
    agentId,
    open:       counts.open,
    inProgress: counts.inProgress,
    total:      counts.open + counts.inProgress,
  })).sort((a, b) => a.total - b.total); // least loaded first
}
