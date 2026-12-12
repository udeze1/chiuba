import crypto from "crypto";
import { newAuditKey, auditBestEffort, auditIntentFirst, auditCompletion } from "../lib/auditReliable";
import { validate as isUuid } from "uuid";
import { finishChargebackFollowUps, type ChargebackFollowUp } from "../lib/chargebackFollowUps";
import { memberAttributionView } from "../lib/attributionAuthority";
import { loadFailureAttributions } from "../lib/failureAttribution";
import { Router } from "express";
import { supabase } from "../lib/supabase";
import { requireAdmin } from "../middleware/auth";
import { hasPermission } from "../lib/security";
import { tierAIntent, requestKeyPart } from "../middleware/auditIntent";
import { parseAccessReason, readPrivateFile, sendReleasedFile } from "../lib/sensitiveDocuments";
import { getSupportAttention } from "../lib/supportAttention";
import { emitEvent } from "../lib/events";
import { emitSignal, RULES } from "../lib/signals";
import {
  isValidTransition, getValidNextStatuses,
  scorePriority, routeToTeam,
  computeTicketSLA, getSLADashboard,
  checkFraudAutoEscalation, getAgentWorkload,
  validateAttachmentOwnership, signAttachmentUrls,
  generateTicketRef,
} from "../lib/supportIntelligence";
import { emitSupportEventSafely } from "../lib/supportDeliveryHealth";
import { sealSupportText, openSupportText } from "../lib/supportContentCrypto";
import { safeClientMessage } from "../lib/customerErrors";

// ── Layer 17 — Customer Support System ────────────────────────────────────────
//
// All routes require authMiddleware (applied in index.ts via app.use("/support", authMiddleware, ...)).
// Admin sub-routes additionally require requireAdmin (applied inline below).
//
// UI Source of Truth (frontend screens that drive this layer):
//   ContactSupportScreen — create ticket (topic, issue, description, transaction_id, file)
//   MyTicketsScreen      — list + filter by status
//   HelpSupportScreen    — static hub (no API calls)
//
// Tables this layer writes:
//   support_tickets      — one row per user complaint
//   ticket_messages      — user/agent message thread per ticket
//   ticket_attachments   — file attachment records (URL after Supabase Storage upload)
//   ticket_escalations   — escalation trail (admin action)
//   chargeback_cases     — auto-created for financial disputes (double debit, refund)
//
// Status lifecycle:   open → in_progress → resolved → closed
// Ticket ref format:  TK-{YYYY}-{last6ofUUID}  (derived, not stored — no ref column in schema)

const router = Router();
const ORG_ID = process.env.CHIUBA_ORG_ID ?? "chiuba-main";

// Issue types that automatically warrant a chargeback case (transaction money in dispute)
const CHARGEBACK_ISSUES = new Set([
  "Double debit",
  "Refund not received",
  "Money not received",
]);

const DUPLICATE_TICKET_WINDOW_MS = 2 * 60 * 1000;

function ticketIdempotencyKey(
  userId: string,
  body: { topic: string; issue: string; description: string; transactionId?: string; groupId?: string },
  clientRequestId?: string,
): string {
  if (typeof clientRequestId === "string" && /^[A-Za-z0-9_-]{8,100}$/.test(clientRequestId)) {
    return `c:${clientRequestId}`;
  }
  const bucket = Math.floor(Date.now() / DUPLICATE_TICKET_WINDOW_MS);
  const digest = crypto
    .createHash("sha256")
    .update([userId, body.topic, body.issue, body.description.trim(), body.transactionId ?? "", body.groupId ?? ""].join("\u0000"))
    .digest("hex");
  return `a:${digest}:${bucket}`;
}

async function findTicketByIdempotencyKey(userId: string, key: string) {
  const { data } = await supabase
    .from("support_tickets")
    .select("id, created_at, status, priority")
    .eq("user_id", userId)
    .eq("idempotency_key", key)
    .maybeSingle();
  return data;
}

// PostgREST answers a page past the last row with PGRST103 ("Requested range not
// satisfiable") instead of an empty list. The paginated list routes treat that
// as a normal empty page, and fetch only the total so the caller still learns
// how many rows exist.
function isPastLastPage(err: { code?: string } | null): boolean {
  return err?.code === "PGRST103";
}
async function totalForFilters(table: "support_tickets" | "chargeback_cases", filters: Array<[string, string]>): Promise<number> {
  let q = supabase.from(table).select("id", { count: "exact", head: true });
  for (const [col, val] of filters) q = q.eq(col, val);
  return (await q).count ?? 0;
}

function sendDuplicateTicketResponse(
  res: import("express").Response,
  t: { id: string; created_at: string | null; status: string; priority: string | null },
) {
  res.status(200).json({
    success:   true,
    duplicate: true,
    ticketId:  t.id,
    ticketRef: `#${generateTicketRef(t.id, t.created_at!)}`,
    status:    formatDisplayStatus(t.status),
    priority:  t.priority,
    message:   "This ticket was already submitted. We typically respond within 2-24 hours.",
  });
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function formatDisplayStatus(dbStatus: string): string {
  const map: Record<string, string> = {
    open:        "Open",
    in_progress: "In Progress",
    resolved:    "Resolved",
    closed:      "Closed",
  };
  return map[dbStatus] ?? dbStatus;
}

function formatRelativeTime(updatedAt: string | null): string {
  if (!updatedAt) return "Never updated";
  const diffMs  = Date.now() - new Date(updatedAt).getTime();
  const diffMin = Math.floor(diffMs / 60000);
  if (diffMin < 1)   return "Just updated";
  if (diffMin < 60)  return `Updated ${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24)   return `Updated ${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  return `Updated ${diffDay}d ago`;
}

function mapTicketToUI(ticket: {
  id: string; subject: string; status: string;
  created_at: string | null; updated_at: string | null; ticket_type: string;
}) {
  const ref       = generateTicketRef(ticket.id, ticket.created_at ?? new Date().toISOString());
  const createdAt = ticket.created_at ? new Date(ticket.created_at) : new Date();
  return {
    id:         ticket.id,
    ref:        `#${ref}`,
    title:      ticket.subject,
    date:       createdAt.toLocaleDateString("en-NG", {
      day: "numeric", month: "short", year: "numeric",
      hour: "2-digit", minute: "2-digit",
    }),
    updatedAgo: formatRelativeTime(ticket.updated_at),
    status:     formatDisplayStatus(ticket.status),
    ticket_type: ticket.ticket_type,
  };
}

// ── USER-FACING ENDPOINTS ─────────────────────────────────────────────────────

// POST /support/tickets
// OW-84e (Day 61): which part, if any, the signed-in customer has in a transaction they name on a ticket. "initiator" is the person who was debited (the only one a chargeback case may be opened for);
// "participant" has a ledger entry on it (for example the recipient of a transfer, or the customer a refund was paid to) and may link it to a ticket but never opens a case; anything else, including an id
// that is not a UUID or does not exist, is "none" (the caller gets one generic not-found answer, so existence is not revealed). A lookup failure throws: it is never treated as ownership.
async function customerTransactionAccess(userId: string, txId: unknown): Promise<"initiator" | "participant" | "none"> {
  if (typeof txId !== "string" || !isUuid(txId)) return "none";
  const { data: tx, error } = await supabase.from("transactions").select("initiated_by, transaction_type, metadata").eq("id", txId).maybeSingle();
  if (error) throw new Error("transaction ownership lookup failed");
  if (!tx) return "none";
  if (tx.initiated_by === userId) return "initiator";
  const meta = (tx.metadata ?? {}) as Record<string, unknown>;
  if (tx.transaction_type === "refund" && meta.beneficiary_user_id === userId) return "participant";
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: entry, error: entryError } = await (supabase as any).from("ledger_entries").select("id, accounts!inner(owner_id)").eq("transaction_id", txId).eq("accounts.owner_id", userId).limit(1).maybeSingle();
  if (entryError) throw new Error("transaction ownership lookup failed");
  return entry ? "participant" : "none";
}

// ContactSupportScreen handleSubmit → creates a ticket and optionally a chargeback case
router.post("/tickets", async (req, res) => {
  const {
    topic,          // ticket_type  e.g. "Transactions & Payments"
    issue,          // subject      e.g. "Failed transaction"
    description,
    transactionId,  // optional — links ticket to a specific transaction
    groupId,        // optional — links ticket to a group
    clientRequestId, // optional — one random id per form submission, reused on retries
  } = req.body as {
    topic: string; issue: string; description: string;
    transactionId?: string; groupId?: string; clientRequestId?: string;
  };

  if (!topic || !issue) {
    res.status(400).json({ error: "topic and issue are required" });
    return;
  }
  if (!description?.trim()) {
    res.status(400).json({ error: "Description is required" });
    return;
  }
  if (description.length > 500) {
    res.status(400).json({ error: "Description cannot exceed 500 characters" });
    return;
  }

  // Duplicate-submission protection (double-tap, retry after a lost response,
  // or the same request landing on two backend instances at once). The real
  // guarantee is the database: support_tickets has a UNIQUE (user_id,
  // idempotency_key) index, so only one insert per key can ever succeed no
  // matter which server handles it. The loser gets the existing ticket back.
  // The key is the app's per-submission clientRequestId when present; otherwise
  // it is derived from the content plus a 2-minute time bucket. The content
  // check below additionally catches an identical ticket across a bucket edge.
  const idempotencyKey = ticketIdempotencyKey(req.userId!, { topic, issue, description, transactionId, groupId }, clientRequestId);

  try {
    // OW-84e: a named transaction must be the caller's (or one they took part in) BEFORE anything is created, linked or looked up by it. A foreign or unknown id is one generic 404.
    let ownsDisputedTransaction = false;
    if (transactionId !== undefined && transactionId !== null && transactionId !== "") {
      const access = await customerTransactionAccess(req.userId!, transactionId);
      if (access === "none") { res.status(404).json({ error: "We couldn't find that transaction.", code: "TRANSACTION_NOT_FOUND" }); return; }
      ownsDisputedTransaction = access === "initiator";
    }
    // description is stored encrypted (random IV), so equality is checked after
    // decrypting the handful of same-topic tickets from the last 2 minutes.
    const { data: recentCandidates } = await supabase
      .from("support_tickets")
      .select("id, created_at, status, priority, description")
      .eq("user_id", req.userId)
      .eq("ticket_type", topic)
      .eq("subject", issue)
      .gte("created_at", new Date(Date.now() - DUPLICATE_TICKET_WINDOW_MS).toISOString())
      .order("created_at", { ascending: false })
      .limit(5);
    const recentDuplicate = (recentCandidates ?? []).find(c => openSupportText(c.description) === description.trim());
    const keyed = await findTicketByIdempotencyKey(req.userId!, idempotencyKey);
    const existingTicket = keyed ?? recentDuplicate;

    if (existingTicket) {
      sendDuplicateTicketResponse(res, existingTicket);
      return;
    }

    // Intelligence: score priority before writing
    const priority = await scorePriority({
      issue, topic, description: description.trim(), userId: req.userId!,
    });

    // Intelligence: determine team routing
    const assignedTeam = routeToTeam(topic);

    // Create the ticket
    const { data: ticket, error: ticketErr } = await supabase
      .from("support_tickets")
      .insert({
        org_id:         ORG_ID,
        user_id:        req.userId,
        ticket_type:    topic,
        subject:        issue,
        description:    sealSupportText(description.trim()),
        status:         "open",
        priority,
        transaction_id: transactionId ?? null,
        group_id:       groupId ?? null,
        idempotency_key: idempotencyKey,
      })
      .select("id, created_at, status")
      .single();

    // 23505 = the unique index fired: another request (possibly on another
    // backend instance) inserted this exact submission first. Not an error —
    // return that ticket, and skip every side effect below (chargeback, events).
    if (ticketErr?.code === "23505") {
      const winner = await findTicketByIdempotencyKey(req.userId!, idempotencyKey);
      if (winner) {
        sendDuplicateTicketResponse(res, winner);
        return;
      }
    }
    if (ticketErr || !ticket) throw ticketErr ?? new Error("Ticket creation failed");

    const ticketRef = generateTicketRef(ticket.id, ticket.created_at!);

    // D. Auto-create chargeback — ticket_id is always set (fixes loose linkage gap)
    let chargebackId: string | null = null;
    if (transactionId && ownsDisputedTransaction && CHARGEBACK_ISSUES.has(issue)) {     // OW-84e: a case is opened only for the customer who was debited
      const { data: tx } = await supabase
        .from("transactions")
        .select("total_amount")
        .eq("id", transactionId)
        .maybeSingle();

      const { data: chargeback } = await supabase
        .from("chargeback_cases")
        .insert({
          org_id:         ORG_ID,
          transaction_id: transactionId,
          ticket_id:      ticket.id,   // always linked — never orphaned
          amount:         tx?.total_amount ?? null,
          status:         "open",
        })
        .select("id")
        .single();

      chargebackId = chargeback?.id ?? null;

      // MM-23 — chargeback opened. Real case-tracking, wired at the actual
      // creation point. `issue` (e.g. "Double debit") is the short label
      // CHARGEBACK_ISSUES already recognizes — reused as the template's
      // transaction_description rather than inventing separate copy.
      if (chargebackId) {
        await emitSupportEventSafely({
          eventType: "chargeback_opened",
          aggregateId: req.userId!,
          aggregateType: "user",
          payload: { chargebackId, transactionId, transactionDescription: issue },
          amount: tx?.total_amount ?? undefined,
          transactionId,
          initiatedBy: req.userId,
          source: "support",
        }).catch(err => console.error("[EVENTS] chargeback_opened failed:", (err as Error).message));
      }
    }

    // Intelligence: fraud auto-escalation (runs in background, doesn't block response)
    const fraudEscalated = await checkFraudAutoEscalation(req.userId!, ticket.id);

    await emitSupportEventSafely({
      eventType: "support_ticket_created",
      aggregateId: req.userId!,
      aggregateType: "user",
      payload: { ticketRef, ticketId: ticket.id },
      initiatedBy: req.userId,
      source: "support",
    });

    res.status(201).json({
      success:        true,
      ticketId:       ticket.id,
      ticketRef:      `#${ticketRef}`,
      status:         "Open",
      priority,
      assignedTeam,
      chargebackId,
      fraudEscalated,
      message:        "Ticket submitted. We typically respond within 2-24 hours.",
    });
  } catch (err: unknown) {
    res.status(500).json({ error: safeClientMessage(err, "Failed to create ticket") });
  }
});

// GET /support/tickets
// MyTicketsScreen — list current user's tickets, filterable by status
// GET /support/attributions - what the review of a failed payment found, for the signed-in member's OWN transactions only (FD-06). Outcome and plain explanation only: no
// reviewer identities, no evidence values, no other member's data. A finding that counts against the member carries the route to challenge it (a support ticket linked to the
// transaction). Read-only. The table is created by an unapplied migration; until then every failure simply reads as "No review has been recorded".
router.get("/attributions", async (req, res) => {
  try {
    const { data: txs, error } = await supabase.from("transactions").select("id, transaction_type, status, total_amount, created_at").eq("initiated_by", req.userId!).in("status", ["failed", "reversed"]).order("created_at", { ascending: false }).limit(50);
    if (error) throw error;
    const out = [];
    for (const t of txs ?? []) out.push({ transactionId: t.id, type: t.transaction_type, amount: t.total_amount, at: t.created_at, review: memberAttributionView(await loadFailureAttributions(t.id)) });
    res.json({ success: true, attributions: out });
  } catch (err: unknown) {
    res.status(500).json({ error: safeClientMessage(err, "Failed to load reviews") });
  }
});

router.get("/tickets", async (req, res) => {
  const { status, page: rawPage, limit: rawLimit } = req.query as Record<string, string | undefined>;
  const page   = Math.max(1, parseInt(rawPage  ?? "1") || 1);
  const limit  = Math.min(50, parseInt(rawLimit ?? "20") || 20);
  const offset = (page - 1) * limit;

  try {
    let query = supabase
      .from("support_tickets")
      .select("id, subject, status, ticket_type, created_at, updated_at", { count: "exact" })
      .eq("user_id", req.userId)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })   // stable order across pages when timestamps tie
      .range(offset, offset + limit - 1);

    const filters: Array<[string, string]> = [["user_id", req.userId!]];
    // Map UI status label → DB status value
    if (status && status !== "All") {
      const dbStatus = status === "In Progress" ? "in_progress" : status.toLowerCase();
      query = query.eq("status", dbStatus);
      filters.push(["status", dbStatus]);
    }

    let { data, count, error } = await query;
    if (isPastLastPage(error)) { data = []; count = await totalForFilters("support_tickets", filters); error = null; }
    if (error) throw error;

    const tickets = (data ?? []).map(mapTicketToUI);

    res.json({ success: true, tickets, total: count ?? 0, page, limit });
  } catch (err: unknown) {
    res.status(500).json({ error: safeClientMessage(err, "Failed to fetch tickets") });
  }
});

// GET /support/tickets/:ticketId
// Ticket detail — messages + attachments (user can only see their own)
router.get("/tickets/:ticketId", async (req, res) => {
  const { ticketId } = req.params;
  try {
    const { data: ticket, error } = await supabase
      .from("support_tickets")
      .select("*")
      .eq("id", ticketId)
      .eq("user_id", req.userId)  // ownership check
      .maybeSingle();

    if (error) throw error;
    if (!ticket) {
      res.status(404).json({ error: "Ticket not found" });
      return;
    }

    const [messagesRes, attachmentsRes, chargebackRes, sla] = await Promise.all([
      supabase.from("ticket_messages").select("id, sender_id, sender_type, message, created_at").eq("ticket_id", ticketId).order("created_at", { ascending: true }),
      supabase.from("ticket_attachments").select("id, file_url, file_type, created_at").eq("ticket_id", ticketId),
      ticket.transaction_id
        ? supabase.from("chargeback_cases").select("id, status, amount, resolution_notes, resolved_at").eq("ticket_id", ticketId).maybeSingle()
        : Promise.resolve({ data: null }),
      computeTicketSLA({ ticketId, priority: ticket.priority, status: ticket.status, createdAt: ticket.created_at! }),
    ]);

    // ticket-attachments is a private bucket — file_url stores a storage
    // path, never a resolvable URL. Exchange for a fresh 15-minute signed URL
    // on every read rather than returning the stored path as-is.
    const attachments = await signAttachmentUrls(attachmentsRes.data ?? []);

    res.json({
      success:     true,
      ticket:      { ...ticket, description: openSupportText(ticket.description), ref: `#${generateTicketRef(ticket.id, ticket.created_at!)}`, displayStatus: formatDisplayStatus(ticket.status) },
      messages:    (messagesRes.data ?? []).map(m => ({ ...m, message: openSupportText(m.message) })),
      attachments,
      chargeback:  chargebackRes.data ?? null,
      sla,
    });
  } catch (err: unknown) {
    res.status(500).json({ error: safeClientMessage(err, "Failed to fetch ticket") });
  }
});

// POST /support/tickets/:ticketId/messages
// User reply to an existing ticket
router.post("/tickets/:ticketId/messages", async (req, res) => {
  const { ticketId } = req.params;
  const { message } = req.body as { message: string };

  if (!message?.trim()) {
    res.status(400).json({ error: "Message cannot be empty" });
    return;
  }

  try {
    // Verify the user owns this ticket and it's not closed
    const { data: ticket } = await supabase
      .from("support_tickets")
      .select("id, status")
      .eq("id", ticketId)
      .eq("user_id", req.userId)
      .maybeSingle();

    if (!ticket) {
      res.status(404).json({ error: "Ticket not found" });
      return;
    }
    if (ticket.status === "closed") {
      res.status(409).json({ error: "Cannot reply to a closed ticket" });
      return;
    }

    const { data: msg, error } = await supabase
      .from("ticket_messages")
      .insert({
        org_id:      ORG_ID,
        ticket_id:   ticketId,
        sender_id:   req.userId,
        sender_type: "user",
        message:     sealSupportText(message.trim()),
      })
      .select("id, message, sender_type, created_at")
      .single();

    if (error) throw error;

    // Re-open ticket if it was resolved and user replies
    if (ticket.status === "resolved") {
      await supabase.from("support_tickets").update({
        status:     "open",
        updated_at: new Date().toISOString(),
      }).eq("id", ticketId);

      // SC-03 (Internal — notifies the assigned agent, never the ticket
      // owner; the reply itself is what the user experiences).
      await emitSupportEventSafely({
        eventType: "support_ticket_reopened",
        aggregateId: req.userId!,
        aggregateType: "user",
        payload: { ticketId },
        initiatedBy: req.userId,
        source: "support",
      });
    } else {
      await supabase.from("support_tickets").update({ updated_at: new Date().toISOString() }).eq("id", ticketId);
    }

    res.status(201).json({ success: true, message: { ...msg, message: openSupportText(msg.message) } });
  } catch (err: unknown) {
    res.status(500).json({ error: safeClientMessage(err, "Failed to send message") });
  }
});

// POST /support/tickets/:ticketId/attachments
// Record an attachment after the client uploads to Supabase Storage
// Client flow: upload file → get public URL → call this endpoint with file_url + file_type
router.post("/tickets/:ticketId/attachments", async (req, res) => {
  const { ticketId } = req.params;
  const { fileUrl, fileType } = req.body as { fileUrl: string; fileType?: string };

  if (!fileUrl) {
    res.status(400).json({ error: "fileUrl is required" });
    return;
  }

  const ALLOWED_TYPES = ["image/png", "image/jpeg", "image/jpg", "application/pdf"];
  if (fileType && !ALLOWED_TYPES.includes(fileType)) {
    res.status(400).json({ error: "File type must be PNG, JPG, or PDF" });
    return;
  }

  // E. File ownership validation: the URL path must contain the user's own ID
  // (Supabase Storage URLs include the upload path: tickets/{userId}/filename)
  if (!validateAttachmentOwnership(fileUrl, req.userId!)) {
    res.status(403).json({ error: "File URL does not belong to this user. Upload via GET /support/upload-url first." });
    return;
  }

  try {
    const { data: ticket } = await supabase
      .from("support_tickets")
      .select("id")
      .eq("id", ticketId)
      .eq("user_id", req.userId)
      .maybeSingle();

    if (!ticket) {
      res.status(404).json({ error: "Ticket not found" });
      return;
    }

    const { data: attachment, error } = await supabase
      .from("ticket_attachments")
      .insert({
        org_id:      ORG_ID,
        ticket_id:   ticketId,
        file_url:    fileUrl,
        file_type:   fileType ?? null,
        uploaded_by: req.userId,
      })
      .select("id, file_url, file_type, created_at")
      .single();

    if (error) throw error;

    await supabase.from("support_tickets").update({ updated_at: new Date().toISOString() }).eq("id", ticketId);

    res.status(201).json({ success: true, attachment });
  } catch (err: unknown) {
    res.status(500).json({ error: safeClientMessage(err, "Failed to record attachment") });
  }
});

// GET /support/upload-url
// Returns a signed Supabase Storage upload URL so the client can upload directly
// After upload, client calls POST /support/tickets/:id/attachments with the resulting file_url
router.get("/upload-url", async (req, res) => {
  const { contentType } = req.query as { contentType?: string };

  const ALLOWED_TYPES = ["image/png", "image/jpeg", "image/jpg", "application/pdf"];
  if (contentType && !ALLOWED_TYPES.includes(contentType)) {
    res.status(400).json({ error: "Content type must be PNG, JPG, or PDF" });
    return;
  }

  const ext  = contentType === "application/pdf" ? "pdf" : "jpg";
  const path = `tickets/${req.userId}/${Date.now()}.${ext}`;

  try {
    const { data, error } = await supabase.storage
      .from("ticket-attachments")
      .createSignedUploadUrl(path);

    if (error) throw error;

    res.json({ success: true, uploadUrl: data.signedUrl, path, token: data.token });
  } catch (err: unknown) {
    res.status(500).json({ error: safeClientMessage(err, "Failed to generate upload URL") });
  }
});

// GET /support/chargebacks
// List current user's chargeback cases
router.get("/chargebacks", async (req, res) => {
  try {
    // Since chargeback_cases has no user_id, we resolve ownership via the linked ticket
    const { data: userTickets } = await supabase
      .from("support_tickets")
      .select("id")
      .eq("user_id", req.userId!);

    const ownedTicketIds = new Set((userTickets ?? []).map(t => t.id));

    let query = supabase
      .from("chargeback_cases")
      .select("id, transaction_id, ticket_id, amount, status, resolution_notes, created_at, resolved_at")
      .eq("org_id", ORG_ID)
      .order("created_at", { ascending: false });

    if (ownedTicketIds.size > 0) {
      query = query.in("ticket_id", [...ownedTicketIds]);
    } else {
      // No tickets → no chargebacks
      res.json({ success: true, chargebacks: [] });
      return;
    }

    const { data, error } = await query;
    if (error) throw error;

    res.json({ success: true, chargebacks: data ?? [] });
  } catch (err: unknown) {
    res.status(500).json({ error: safeClientMessage(err, "Failed to fetch chargebacks") });
  }
});

// ── ADMIN-ONLY ENDPOINTS ─────────────────────────────────────────────────────
// Guard applied once at the path prefix level — all /admin/* routes below are protected.
router.use("/admin", requireAdmin);

// GET /support/admin/attention — which tickets are waiting on staff (new, or the
// customer replied last). Polled by the ops dashboard for its nav badge and the
// "waiting" marker on the ticket list. Read-only, derived from existing data.
router.get("/admin/attention", async (_req, res) => {
  try {
    const attention = await getSupportAttention(ORG_ID);
    res.json({ success: true, ...attention });
  } catch (err: unknown) {
    res.status(500).json({ error: safeClientMessage(err, "Failed to compute support attention") });
  }
});

// GET /support/admin/tickets — all tickets across all users
router.get("/admin/tickets", async (req, res) => {
  const { status, user, type, page: rawPage, limit: rawLimit } = req.query as Record<string, string | undefined>;
  const page   = Math.max(1, parseInt(rawPage  ?? "1") || 1);
  const limit  = Math.min(100, parseInt(rawLimit ?? "20") || 20);
  const offset = (page - 1) * limit;

  try {
    let query = supabase
      .from("support_tickets")
      .select("id, user_id, subject, ticket_type, status, priority, assigned_to, transaction_id, created_at, updated_at", { count: "exact" })
      .eq("org_id", ORG_ID)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })   // stable order across pages when timestamps tie
      .range(offset, offset + limit - 1);

    const filters: Array<[string, string]> = [["org_id", ORG_ID]];
    if (status && status !== "All") {
      const dbStatus = status === "In Progress" ? "in_progress" : status.toLowerCase();
      query = query.eq("status", dbStatus);
      filters.push(["status", dbStatus]);
    }
    if (user)  { query = query.eq("user_id", user);      filters.push(["user_id", user]); }
    if (type)  { query = query.eq("ticket_type", type);  filters.push(["ticket_type", type]); }

    let { data, count, error } = await query;
    if (isPastLastPage(error)) { data = []; count = await totalForFilters("support_tickets", filters); error = null; }
    if (error) throw error;

    res.json({
      success: true,
      tickets: (data ?? []).map(t => ({ ...mapTicketToUI(t), userId: t.user_id, assignedTo: t.assigned_to, priority: t.priority })),
      total:   count ?? 0,
      page,
      limit,
    });
  } catch (err: unknown) {
    res.status(500).json({ error: safeClientMessage(err, "Failed to fetch tickets") });
  }
});

// POST /support/admin/tickets/:ticketId/attachments/:attachmentId/content — staff opening a customer's attachment (Stage 3, Batch 4).
// Needs manage_support (the existing agent gate) and a written reason; the access record is persisted BEFORE release (fail closed); the browser never receives a storage path or URL.
router.post("/admin/tickets/:ticketId/attachments/:attachmentId/content", async (req, res) => {
  if (!hasPermission(req.adminRole, "manage_support")) { res.status(403).json({ error: "Missing permission: manage_support" }); return; }
  const reason = parseAccessReason((req.body as { reason?: unknown } | undefined)?.reason);
  if (!reason) { res.status(400).json({ error: "A reason of 10 to 500 characters is required to open an attachment.", code: "REASON_REQUIRED" }); return; }
  const { ticketId, attachmentId } = req.params;
  try {
    const { data: att } = await supabase.from("ticket_attachments").select("id, ticket_id, file_url, file_type").eq("id", attachmentId).eq("ticket_id", ticketId).maybeSingle();
    if (!att || !att.file_url) { res.status(404).json({ error: "Attachment not found" }); return; }
    const { data: tk } = await supabase.from("support_tickets").select("user_id").eq("id", ticketId).maybeSingle();
    const auditP = { actorId: req.userId, actionType: "ticket_attachment_content_released", targetEntityType: "ticket_attachment", targetEntityId: String(attachmentId), reason, afterState: { ticketId, customerUserId: tk?.user_id ?? null, fileType: att.file_type }, key: `attfile:${req.userId}:${attachmentId}:${requestKeyPart(req)}` };
    const intent = await auditIntentFirst(auditP);
    if (!intent.ok) { res.status(503).json({ error: "The attachment cannot be opened right now because the access could not be recorded. Nothing was released.", code: "AUDIT_UNAVAILABLE" }); return; }
    const file = await readPrivateFile("ticket-attachments", att.file_url);
    if (!file.ok) { await auditCompletion(auditP, "failed", { error: file.reason }); res.status(file.reason === "missing" ? 404 : 502).json({ error: "The attachment could not be retrieved." }); return; }
    sendReleasedFile(res, file);
    await auditCompletion(auditP, "completed", { bytes: file.bytes.length, contentType: file.contentType });
  } catch (err: unknown) {
    console.error("[SUPPORT] attachment release failed:", err instanceof Error ? err.message : err);
    if (!res.headersSent) res.status(500).json({ error: "The attachment could not be opened right now." });
  }
});

// GET /support/admin/tickets/:ticketId — full ticket detail for agent
router.get("/admin/tickets/:ticketId", tierAIntent("view_ticket_customer_context", { targetType: "support_ticket" }), async (req, res) => {
  const { ticketId } = req.params;
  try {
    const [ticketRes, messagesRes, attachmentsRes, escalationsRes, chargebackRes, assignmentHistoryRes] = await Promise.all([
      supabase.from("support_tickets").select("*").eq("id", ticketId).maybeSingle(),
      supabase.from("ticket_messages").select("*").eq("ticket_id", ticketId).order("created_at", { ascending: true }),
      supabase.from("ticket_attachments").select("*").eq("ticket_id", ticketId),
      supabase.from("ticket_escalations").select("*").eq("ticket_id", ticketId).order("created_at", { ascending: false }),
      supabase.from("chargeback_cases").select("*").eq("ticket_id", ticketId).maybeSingle(),
      // C. Assignment history — read from immutable admin_actions audit trail
      supabase.from("admin_actions").select("actor_id, after_state, created_at")
        .eq("target_entity_id", ticketId)
        .eq("action_type", "assign_ticket")
        .order("created_at", { ascending: true }),
    ]);

    if (!ticketRes.data) {
      res.status(404).json({ error: "Ticket not found" });
      return;
    }

    const t = ticketRes.data;
    // A. Compute SLA for admin view
    const sla = await computeTicketSLA({ ticketId, priority: t.priority, status: t.status, createdAt: t.created_at! });
    // Stage 3 (Batch 4): staff never receive a storage path or a signed URL. Each attachment is opened through POST /support/admin/tickets/:ticketId/attachments/:attachmentId/content (reason + audit first).
    const attachments = (attachmentsRes.data ?? []).map((a: { id: string; file_type: string | null; created_at: string | null }) => ({ id: a.id, file_type: a.file_type, created_at: a.created_at, contentPath: `/support/admin/tickets/${ticketId}/attachments/${a.id}/content` }));

    // Minimum customer context an agent needs to resolve a ticket safely.
    // Deliberately excludes BVN/NIN hashes, DOB, address, PIN state and
    // balances; only agents with manage_support (the same gate as replying)
    // receive it — read-only admins still see the ticket but not the person.
    let customer: Record<string, unknown> | null = null;
    if (hasPermission(req.adminRole, "manage_support")) {
      const [profileRes, userRes, txRes] = await Promise.all([
        supabase.from("profiles").select("full_name, phone_number, kyc_status, kyc_tier, account_status, created_at").eq("user_id", t.user_id).maybeSingle(),
        supabase.from("users").select("email, last_login_at").eq("id", t.user_id).maybeSingle(),
        supabase.from("transactions")
          .select("id, reference, transaction_type, status, total_amount, created_at")
          .eq("initiated_by", t.user_id)
          .order("created_at", { ascending: false })
          .limit(5),
      ]);
      // Reading a customer's personal context is itself an auditable action.
      await auditBestEffort({ key: newAuditKey(), 
        actorId: req.userId, actionType: "view_ticket_customer_context",
        targetEntityType: "support_ticket", targetEntityId: ticketId,
        metadata: { customerUserId: t.user_id },
      });
      customer = {
        userId:        t.user_id,
        name:          profileRes.data?.full_name ?? null,
        phone:         profileRes.data?.phone_number ?? null,
        email:         userRes.data?.email ?? null,
        kycStatus:     profileRes.data?.kyc_status ?? null,
        kycTier:       profileRes.data?.kyc_tier ?? null,
        accountStatus: profileRes.data?.account_status ?? null,
        memberSince:   profileRes.data?.created_at ?? null,
        lastLoginAt:   userRes.data?.last_login_at ?? null,
        recentTransactions: txRes.data ?? [],
        linkedTransactionId: t.transaction_id ?? null,
      };
    }

    res.json({
      success:           true,
      ticket:            { ...t, description: openSupportText(t.description), ref: `#${generateTicketRef(t.id, t.created_at!)}`, displayStatus: formatDisplayStatus(t.status) },
      customer,
      messages:          (messagesRes.data ?? []).map(m => ({ ...m, message: openSupportText(m.message) })),
      attachments,
      escalations:       escalationsRes.data ?? [],
      chargeback:        chargebackRes.data ?? null,
      assignmentHistory: assignmentHistoryRes.data ?? [],  // C.
      sla,                                                  // A.
    });
  } catch (err: unknown) {
    res.status(500).json({ error: safeClientMessage(err, "Failed to fetch ticket") });
  }
});

// PATCH /support/admin/tickets/:ticketId/status — move ticket through lifecycle
router.patch("/admin/tickets/:ticketId/status", async (req, res) => {
  if (!hasPermission(req.adminRole, "manage_support")) {
    res.status(403).json({ error: "Missing permission: manage_support" });
    return;
  }
  const { ticketId } = req.params;
  const { status, note } = req.body as { status: string; note?: string };

  const VALID_STATUSES = ["open", "in_progress", "resolved", "closed"];
  if (!VALID_STATUSES.includes(status)) {
    res.status(400).json({ error: `status must be one of: ${VALID_STATUSES.join(", ")}` });
    return;
  }

  try {
    const { data: ticket } = await supabase
      .from("support_tickets")
      .select("status, user_id, subject, created_at")
      .eq("id", ticketId)
      .maybeSingle();

    if (!ticket) {
      res.status(404).json({ error: "Ticket not found" });
      return;
    }

    // B. Enforce formal state machine — reject invalid transitions
    if (!isValidTransition(ticket.status, status)) {
      res.status(409).json({
        error:       `Invalid transition: ${ticket.status} → ${status}`,
        currentStatus: ticket.status,
        allowedNext: getValidNextStatuses(ticket.status),
      });
      return;
    }

    await supabase.from("support_tickets").update({
      status,
      updated_at: new Date().toISOString(),
    }).eq("id", ticketId);

    // If resolving, post a resolution message to the thread
    if (status === "resolved" && note) {
      await supabase.from("ticket_messages").insert({
        org_id:      ORG_ID,
        ticket_id:   ticketId,
        sender_id:   req.userId,
        sender_type: "agent",
        message:     sealSupportText(note),
      });
    }

    // SC-05 (resolved) and SC-04 (any other status change) are the same
    // real action branching on the new status — SC-04's raw status word is
    // normalized by safeStatusWord() at the mapping layer, never shown raw.
    const ticketRef = generateTicketRef(ticketId, ticket.created_at!);
    await emitSupportEventSafely({
      eventType: status === "resolved" ? "support_ticket_resolved" : "support_ticket_status_updated",
      aggregateId: ticket.user_id,
      aggregateType: "user",
      payload: { ticketRef, status, ticketId },
      initiatedBy: req.userId,
      source: "support",
    });

    await auditBestEffort({ key: newAuditKey(), 
      actorId:          req.userId,
      actionType:       "update_ticket_status",
      targetEntityType: "support_ticket",
      targetEntityId:   ticketId,
      beforeState:      { status: ticket.status },
      afterState:       { status },
      reason:           note,
    });

    res.json({ success: true, ticketId, newStatus: formatDisplayStatus(status) });
  } catch (err: unknown) {
    res.status(500).json({ error: safeClientMessage(err, "Status update failed") });
  }
});

// PATCH /support/admin/tickets/:ticketId/assign — assign to a support agent
router.patch("/admin/tickets/:ticketId/assign", async (req, res) => {
  if (!hasPermission(req.adminRole, "manage_support")) {
    res.status(403).json({ error: "Missing permission: manage_support" });
    return;
  }
  const { ticketId } = req.params;
  const { agentId } = req.body as { agentId: string };

  if (!agentId) {
    res.status(400).json({ error: "agentId is required" });
    return;
  }

  try {
    const { data: ticket } = await supabase
      .from("support_tickets")
      .select("user_id")
      .eq("id", ticketId)
      .maybeSingle();

    if (!ticket) {
      res.status(404).json({ error: "Ticket not found" });
      return;
    }

    // assigned_to must be a real, active staff member — previously any string
    // was accepted, so a typo silently parked a ticket on nobody.
    const { data: agent } = await supabase
      .from("admin_users")
      .select("user_id")
      .eq("user_id", agentId)
      .eq("is_active", true)
      .maybeSingle();
    if (!agent) {
      res.status(400).json({ error: "agentId is not an active admin user" });
      return;
    }

    await supabase.from("support_tickets").update({
      assigned_to: agentId,
      status:      "in_progress",
      updated_at:  new Date().toISOString(),
    }).eq("id", ticketId);

    // SC-06 (Internal — notifies the assigned agent, never the ticket owner).
    await emitSupportEventSafely({
      eventType: "support_ticket_assigned",
      aggregateId: ticket.user_id,
      aggregateType: "user",
      payload: { ticketId, agentId },
      initiatedBy: req.userId,
      source: "support",
    });

    await auditBestEffort({ key: newAuditKey(), 
      actorId: req.userId, actionType: "assign_ticket",
      targetEntityType: "support_ticket", targetEntityId: ticketId,
      afterState: { assigned_to: agentId, status: "in_progress" },
    });

    res.json({ success: true, message: `Ticket assigned to ${agentId}` });
  } catch (err: unknown) {
    res.status(500).json({ error: safeClientMessage(err, "Assignment failed") });
  }
});

// POST /support/admin/tickets/:ticketId/messages — agent reply
router.post("/admin/tickets/:ticketId/messages", async (req, res) => {
  if (!hasPermission(req.adminRole, "manage_support")) {
    res.status(403).json({ error: "Missing permission: manage_support" });
    return;
  }
  const { ticketId } = req.params;
  const { message } = req.body as { message: string };

  if (!message?.trim()) {
    res.status(400).json({ error: "Message cannot be empty" });
    return;
  }

  try {
    const { data: ticket } = await supabase
      .from("support_tickets")
      .select("id, status, user_id, created_at")
      .eq("id", ticketId)
      .maybeSingle();

    if (!ticket) {
      res.status(404).json({ error: "Ticket not found" });
      return;
    }

    const { data: msg, error } = await supabase
      .from("ticket_messages")
      .insert({
        org_id:      ORG_ID,
        ticket_id:   ticketId,
        sender_id:   req.userId,
        sender_type: "agent",
        message:     sealSupportText(message.trim()),
      })
      .select("id, message, sender_type, created_at")
      .single();

    if (error) throw error;

    // Move ticket to in_progress when agent first replies
    if (ticket.status === "open") {
      await supabase.from("support_tickets").update({
        status:     "in_progress",
        updated_at: new Date().toISOString(),
      }).eq("id", ticketId);
    } else {
      await supabase.from("support_tickets").update({ updated_at: new Date().toISOString() }).eq("id", ticketId);
    }

    await emitSupportEventSafely({
      eventType: "support_ticket_replied",
      aggregateId: ticket.user_id,
      aggregateType: "user",
      payload: { ticketRef: generateTicketRef(ticket.id, ticket.created_at!), ticketId: ticket.id },
      initiatedBy: req.userId,
      source: "support",
    });

    res.status(201).json({ success: true, message: { ...msg, message: openSupportText(msg.message) } });
  } catch (err: unknown) {
    res.status(500).json({ error: safeClientMessage(err, "Failed to send message") });
  }
});

// POST /support/admin/tickets/:ticketId/escalate — escalate to a specialist team
router.post("/admin/tickets/:ticketId/escalate", async (req, res) => {
  if (!hasPermission(req.adminRole, "manage_support")) {
    res.status(403).json({ error: "Missing permission: manage_support" });
    return;
  }
  const { ticketId } = req.params;
  const { reason, fromTeam, toTeam } = req.body as {
    reason: string; fromTeam?: string; toTeam?: string;
  };

  if (!reason) {
    res.status(400).json({ error: "reason is required" });
    return;
  }

  try {
    const { data: ticket } = await supabase
      .from("support_tickets")
      .select("id, status, ticket_type, user_id")
      .eq("id", ticketId)
      .maybeSingle();

    if (!ticket) {
      res.status(404).json({ error: "Ticket not found" });
      return;
    }

    const { data: escalation, error } = await supabase
      .from("ticket_escalations")
      .insert({
        org_id:        ORG_ID,
        ticket_id:     ticketId,
        escalated_by:  req.userId,
        from_team:     fromTeam ?? "support",
        to_team:       toTeam   ?? "escalations",
        reason,
      })
      .select("id, from_team, to_team, reason, created_at")
      .single();

    if (error) throw error;

    // Update ticket priority to high when escalated
    await supabase.from("support_tickets").update({
      priority:   "high",
      updated_at: new Date().toISOString(),
    }).eq("id", ticketId);

    // SC-07 (Internal — notifies the receiving specialist team, never the
    // ticket owner; a generic escalation is an operational routing decision,
    // not evidence about the user, so it correctly emits no behavioral signal).
    await emitSupportEventSafely({
      eventType: "support_ticket_escalated",
      aggregateId: ticket.user_id,
      aggregateType: "user",
      payload: { ticketId, fromTeam: fromTeam ?? "support", toTeam: toTeam ?? "escalations", reason },
      initiatedBy: req.userId,
      source: "support",
    });

    await auditBestEffort({ key: newAuditKey(), 
      actorId: req.userId, actionType: "escalate_ticket",
      targetEntityType: "support_ticket", targetEntityId: ticketId,
      afterState: { from_team: fromTeam, to_team: toTeam, priority: "high" },
      reason,
    });

    res.status(201).json({ success: true, escalation });
  } catch (err: unknown) {
    res.status(500).json({ error: safeClientMessage(err, "Escalation failed") });
  }
});

// GET /support/admin/chargebacks — list chargeback cases, paginated like the
// tickets routes (page/limit, default 50, max 100). `count` keeps its old
// meaning (total matching cases) so existing readers are unaffected; `total`,
// `page`, `limit` and `hasMore` are additive.
router.get("/admin/chargebacks", async (req, res) => {
  const { status, page: rawPage, limit: rawLimit } = req.query as Record<string, string | undefined>;
  const page   = Math.max(1, parseInt(rawPage  ?? "1") || 1);
  const limit  = Math.min(100, Math.max(1, parseInt(rawLimit ?? "50") || 50));
  const offset = (page - 1) * limit;
  try {
    let query = supabase
      .from("chargeback_cases")
      .select("*", { count: "exact" })
      .eq("org_id", ORG_ID)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })   // stable order across pages when timestamps tie
      .range(offset, offset + limit - 1);

    const filters: Array<[string, string]> = [["org_id", ORG_ID]];
    if (status) { query = query.eq("status", status); filters.push(["status", status]); }

    let { data, count, error } = await query;
    if (isPastLastPage(error)) { data = []; count = await totalForFilters("chargeback_cases", filters); error = null; }
    if (error) throw error;

    const total = count ?? 0;
    res.json({
      success: true, count: total, total, page, limit,
      hasMore: offset + (data ?? []).length < total,
      chargebacks: data ?? [],
    });
  } catch (err: unknown) {
    res.status(500).json({ error: safeClientMessage(err, "Failed to fetch chargebacks") });
  }
});

// POST /support/admin/chargebacks — manually open a chargeback for any transaction
router.post("/admin/chargebacks", tierAIntent("open_chargeback", { targetType: "chargeback" }), async (req, res) => {
  if (!hasPermission(req.adminRole, "resolve_chargebacks")) {
    res.status(403).json({ error: "Missing permission: resolve_chargebacks" });
    return;
  }
  const { transactionId, ticketId, notes } = req.body as {
    transactionId: string; ticketId?: string; notes?: string;
  };

  if (!transactionId) {
    res.status(400).json({ error: "transactionId is required" });
    return;
  }
  // D. Enforce chargeback linkage — admin manual creation must link to a ticket
  if (!ticketId) {
    res.status(400).json({ error: "ticketId is required. Every chargeback must link to a support ticket for audit traceability." });
    return;
  }

  try {
    const { data: tx } = await supabase
      .from("transactions")
      .select("total_amount, status, initiated_by")
      .eq("id", transactionId)
      .maybeSingle();

    if (!tx) {
      res.status(404).json({ error: "Transaction not found" });
      return;
    }
    // OW-84d/e: a case is opened only on a SUCCESSFUL transaction (a pending or failed one moved no money, and a case on it would block the real dispute later)
    if (String(tx.status) !== "success") {
      res.status(422).json({ error: `A chargeback can only be opened on a successful transaction (this one is ${tx.status}).`, code: "TRANSACTION_NOT_REFUNDABLE" });
      return;
    }

    // D. Verify the linked ticket exists
    const { data: linkedTicket } = await supabase
      .from("support_tickets")
      .select("id, user_id")
      .eq("id", ticketId)
      .maybeSingle();

    if (!linkedTicket) {
      res.status(404).json({ error: "Linked ticket not found. chargebacks must reference a valid support ticket." });
      return;
    }
    // OW-84e: the ticket must belong to the customer who was debited on this transaction
    if (linkedTicket.user_id !== tx.initiated_by) {
      res.status(422).json({ error: "The linked ticket does not belong to the customer who made this transaction.", code: "TICKET_TRANSACTION_MISMATCH" });
      return;
    }

    // Check for existing open chargeback on this transaction
    const { data: existing } = await supabase
      .from("chargeback_cases")
      .select("id, status")
      .eq("transaction_id", transactionId)
      .maybeSingle();

    if (existing) {
      res.status(409).json({ error: "A chargeback case already exists for this transaction", caseId: existing.id, status: existing.status });
      return;
    }

    const { data: chargeback, error } = await supabase
      .from("chargeback_cases")
      .insert({
        org_id:           ORG_ID,
        transaction_id:   transactionId,
        ticket_id:        ticketId,   // D. always required now
        amount:           tx.total_amount,
        status:           "open",
        resolution_notes: notes ?? null,
      })
      .select("id, transaction_id, amount, status, created_at")
      .single();

    if (error) throw error;

    await auditBestEffort({ key: newAuditKey(), 
      actorId: req.userId, actionType: "open_chargeback",
      targetEntityType: "transaction", targetEntityId: transactionId,
      afterState: { chargeback_id: chargeback.id, amount: tx.total_amount, status: "open" },
    });

    res.status(201).json({ success: true, chargeback });
  } catch (err: unknown) {
    res.status(500).json({ error: safeClientMessage(err, "Failed to open chargeback") });
  }
});

// PATCH /support/admin/chargebacks/:caseId/resolve — close a chargeback case
// Day 61 (OW-84a, OW-84b): a refund is decided and recorded by ONE database transaction (process_chargeback_refund: the refund, the ledger credit, the case, and now the administrator audit row). Everything after
// that commit (ticket message, ticket resolution, event) is a retryable follow-up that can NEVER turn a committed refund into a reported failure and never moves money. A repeat of a refunded case does not
// refund again: it finishes any follow-up that was left unfinished and answers 409 with the refund's status.
router.patch("/admin/chargebacks/:caseId/resolve", async (req, res) => {
  if (!hasPermission(req.adminRole, "resolve_chargebacks")) {
    res.status(403).json({ error: "Missing permission: resolve_chargebacks" });
    return;
  }
  const { caseId } = req.params;
  const { resolution, notes } = req.body as { resolution: "refunded" | "denied" | "closed"; notes: string };

  const VALID_RESOLUTIONS = ["refunded", "denied", "closed"];
  if (!resolution || !VALID_RESOLUTIONS.includes(resolution)) {
    res.status(400).json({ error: `resolution must be one of: ${VALID_RESOLUTIONS.join(", ")}` });
    return;
  }
  if (!notes) {
    res.status(400).json({ error: "Resolution notes are required" });
    return;
  }

  try {
    const { data: chargeback } = await supabase
      .from("chargeback_cases")
      .select("status, transaction_id, ticket_id, amount, resolved_at")
      .eq("id", caseId)
      .maybeSingle();

    if (!chargeback) {
      res.status(404).json({ error: "Chargeback case not found" });
      return;
    }
    // Terminal states: a refunded, closed or DENIED case is never changed again by this route (a denied case cannot be re-opened as refunded here).
    if (chargeback.status === "closed" || chargeback.status === "refunded" || chargeback.status === "denied") {
      if (chargeback.status === "refunded" && resolution === "refunded") {
        // the refund is already committed: NEVER call the refund function again; only finish what a failed earlier attempt left undone
        const followUp = await finishChargebackFollowUps({
          caseId, ticketId: chargeback.ticket_id, disputedTransactionId: chargeback.transaction_id, resolution: "refunded", notes, adminId: req.userId!,
          resolvedAt: chargeback.resolved_at, auditBefore: "open",
        });
        res.status(409).json({ error: "Chargeback is already refunded", code: "CB005", refunded: true, followUp });
        return;
      }
      res.status(409).json({ error: `Chargeback is already ${chargeback.status}` });
      return;
    }

    let followUp: ChargebackFollowUp;
    if (resolution === "refunded") {
      // OW-84: the ENTIRE refund (lock the case, validate eligibility, recipient and amount, claim the original, create the refund transaction, post the credit through the existing
      // ledger function, mark the transaction successful, mark the case refunded, write the administrator audit row) is ONE database transaction. This route does not create the
      // refund transaction, post the credit, update the case or write the audit row for a refund, and it reports success only after that transaction has committed.
      // The amount (principal plus the transaction-specific fee) and the recipient come from the database, never from the request body.
      const { data: refundRows, error: refundError } = await (supabase as any).rpc("process_chargeback_refund", {
        p_case_id: caseId, p_admin_id: req.userId, p_notes: notes,
      });
      if (refundError) {
        const code = String(refundError.code ?? "");
        const businessConflict: Record<string, number> = { CB001: 404, CB002: 409, CB005: 409, CB003: 422, CB004: 422, CB006: 422, CB007: 422, CB008: 403, CB009: 500, CB010: 500, CB011: 422, CB012: 422, CB013: 422 };
        const status = businessConflict[code];
        if (status && status < 500) { res.status(status).json({ error: refundError.message, code }); return; }
        console.error("[support/chargeback-resolve] atomic refund failed, nothing was changed:", refundError.message, { caseId, code });
        res.status(500).json({ error: "The refund could not be completed. Nothing was changed; it is safe to try again." });
        return;
      }
      const refund = Array.isArray(refundRows) ? refundRows[0] : refundRows;
      if (!refund?.refund_transaction_id) {
        res.status(500).json({ error: "The refund could not be confirmed. Nothing was reported as completed." });
        return;
      }
      // From here the refund is COMMITTED: nothing below may throw or change the answer into a failure. The chargeback_resolved event, the ticket message, the ticket resolution, the ticket event and the audit row are
      // all retryable follow-ups (lib/chargebackFollowUps.ts): run here, again by a repeat of this request, and by the scheduled sweep.
      followUp = await finishChargebackFollowUps({
        caseId, ticketId: chargeback.ticket_id, disputedTransactionId: chargeback.transaction_id, resolution, notes, adminId: req.userId!, resolvedAt: null, auditBefore: "open",
      });
    } else {
      // denied / closed: a conditional claim, so a concurrent or repeated resolve cannot overwrite a terminal state.
      const { data: claimed, error: claimError } = await supabase.from("chargeback_cases").update({
        status:           resolution,
        resolution_notes: notes,
        resolved_at:      new Date().toISOString(),
        resolved_by:      req.userId,
      }).eq("id", caseId).not("status", "in", "(refunded,denied,closed)").select("id");
      if (claimError) {
        console.error("[support/chargeback-resolve] case update failed:", claimError.message, { caseId });
        res.status(500).json({ error: "The case could not be updated. Nothing was changed." });
        return;
      }
      if (!claimed || claimed.length === 0) {
        res.status(409).json({ error: "Chargeback was already resolved" });
        return;
      }
      followUp = await finishChargebackFollowUps({
        caseId, ticketId: chargeback.ticket_id, disputedTransactionId: chargeback.transaction_id, resolution, notes, adminId: req.userId!, resolvedAt: null, auditBefore: chargeback.status,
      });
    }

    res.json({ success: true, caseId, resolution, message: `Chargeback ${resolution}.`, ...(followUp.complete ? {} : { followUp }) });
  } catch (err: unknown) {
    res.status(500).json({ error: safeClientMessage(err, "Chargeback resolution failed") });
  }
});

// ── INTELLIGENCE & OPERATIONS ENDPOINTS ──────────────────────────────────────

// GET /support/admin/sla — SLA health dashboard across all open tickets
router.get("/admin/sla", async (_req, res) => {
  try {
    const dashboard = await getSLADashboard();
    res.json({ success: true, ...dashboard });
  } catch (err: unknown) {
    res.status(500).json({ error: safeClientMessage(err, "Failed to compute SLA dashboard") });
  }
});

// GET /support/admin/sla/:ticketId — SLA status for a specific ticket
router.get("/admin/sla/:ticketId", async (req, res) => {
  const { ticketId } = req.params;
  try {
    const { data: ticket } = await supabase
      .from("support_tickets")
      .select("priority, status, created_at")
      .eq("id", ticketId)
      .maybeSingle();

    if (!ticket) {
      res.status(404).json({ error: "Ticket not found" });
      return;
    }

    const sla = await computeTicketSLA({ ticketId, priority: ticket.priority, status: ticket.status, createdAt: ticket.created_at! });
    res.json({ success: true, ticketId, sla });
  } catch (err: unknown) {
    res.status(500).json({ error: safeClientMessage(err, "Failed to compute SLA") });
  }
});

// GET /support/admin/workload — agent workload balancing view
router.get("/admin/workload", async (_req, res) => {
  try {
    const workload = await getAgentWorkload();
    res.json({ success: true, agents: workload, leastLoaded: workload[0] ?? null });
  } catch (err: unknown) {
    res.status(500).json({ error: safeClientMessage(err, "Failed to compute workload") });
  }
});

// GET /support/admin/tickets/:ticketId/history — assignment + status change history
router.get("/admin/tickets/:ticketId/history", async (req, res) => {
  const { ticketId } = req.params;
  try {
    const { data, error } = await supabase
      .from("admin_actions")
      .select("id, actor_id, action_type, before_state, after_state, reason, created_at")
      .eq("target_entity_id", ticketId)
      .in("action_type", ["assign_ticket", "update_ticket_status", "escalate_ticket"])
      .order("created_at", { ascending: true });

    if (error) throw error;

    res.json({ success: true, ticketId, history: data ?? [] });
  } catch (err: unknown) {
    res.status(500).json({ error: safeClientMessage(err, "Failed to fetch ticket history") });
  }
});

export default router;
