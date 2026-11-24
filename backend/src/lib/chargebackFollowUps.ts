import { supabase } from "./supabase";
import { emitEvent } from "./events";
import { emitSignal, RULES } from "./signals";
import { generateTicketRef } from "./supportIntelligence";
import { sealSupportText } from "./supportContentCrypto";

// OW-84a/b (Day 61, completed Day 62): everything that follows a chargeback decision AFTER the money (or the case status) has been committed by the database: the chargeback_resolved event, a message on the
// ticket, resolving the ticket, the support_ticket_resolved event, and the administrator audit row. These steps NEVER move money, never change the case, never throw, and are safe to run any number of times,
// from the request that made the decision, from a later repeat of that request, and from the scheduled sweep (recoverChargebackFollowUps).
//
// WHY the event needed its own recovery: emitEvent() does not throw when the insert fails. It logs, raises a bookkeeping alert and returns { id: null }. A caller that only catches exceptions therefore loses the event
// without noticing. Here a missing id is a failure and is listed as pending.
//
// EVENT IDENTITY (no duplicates): each event carries a deterministic transaction id (the refund transaction for a refund, the disputed transaction for denied and closed). emitEvent() already returns the existing
// row for the same (transaction_id, event_type), so re-emitting is a no-op once the event exists. emitEvent's check is not atomic, so two recoveries running at the same instant could both insert; to close that window
// the ticket row is the claim: the event is emitted only by the caller that wins a compare-and-swap on the ticket's updated_at, and a ticket touched within FOLLOW_UP_LEASE_MS is reported "in progress" and left to the
// claimant (a crashed claimant is retried after the lease). The audit row is written only if none exists for the case; the ticket message only if no agent message exists since the case was resolved.
export const FOLLOW_UP_LEASE_MS = 30_000;
export type ChargebackFollowUp = { complete: boolean; pending: string[] };
type Resolution = "refunded" | "denied" | "closed";

const orgId = (): string => process.env.CHIUBA_ORG_ID ?? "chiuba-main";
const msg = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export async function finishChargebackFollowUps(p: {
  caseId: string; ticketId: string | null; disputedTransactionId: string | null; resolution: Resolution; notes: string;
  adminId: string; resolvedAt: string | null; auditBefore: string; now?: () => number;
}): Promise<ChargebackFollowUp> {
  const pending: string[] = [];
  const now = p.now ?? Date.now;
  const eventExists = async (transactionId: string, eventType: string): Promise<boolean> => {
    const { data, error } = await supabase.from("events").select("id").eq("transaction_id", transactionId).eq("event_type", eventType).limit(1);
    if (error) throw new Error(error.message);
    return !!data && data.length > 0;
  };
  const emitChecked = async (label: string, make: () => Promise<{ id?: unknown } | null | undefined>): Promise<boolean> => {   // emitEvent returns { id: null } on a failed insert and may also throw: both are failures
    try { const e = await make(); if (e && e.id) return true; } catch (err) { console.error("[chargeback-follow-up] " + label + " not emitted:", msg(err), { caseId: p.caseId }); }
    pending.push(label); return false;
  };

  // 1. identities: the refund transaction identifies both events of a refund; for denied and closed the disputed transaction identifies the ticket event
  let eventTransactionId: string | null = p.disputedTransactionId;
  let refund: { id: string; total_amount: number; beneficiary: string | null } | null = null;
  if (p.resolution === "refunded") {
    eventTransactionId = null;
    try {
      const { data, error } = await supabase.from("transactions").select("id, total_amount, metadata").eq("idempotency_key", `chargeback-refund-${p.caseId}`).maybeSingle();
      if (error) throw new Error(error.message);
      if (data) {
        const meta = (data.metadata ?? {}) as Record<string, unknown>;
        refund = { id: data.id as string, total_amount: Number(data.total_amount), beneficiary: typeof meta.beneficiary_user_id === "string" ? meta.beneficiary_user_id : null };
        eventTransactionId = refund.id;
      } else pending.push("refund_lookup");
    } catch (err) { console.error("[chargeback-follow-up] refund lookup failed:", msg(err), { caseId: p.caseId }); pending.push("refund_lookup"); }
  }
  const emitChargebackResolved = (): Promise<boolean> => emitChecked("chargeback_event", () => emitEvent({
    eventType: "chargeback_resolved", aggregateId: refund!.beneficiary!, aggregateType: "user", payload: { chargebackCaseId: p.caseId },
    amount: refund!.total_amount, transactionId: refund!.id, initiatedBy: p.adminId, source: "support",
  }));
  const chargebackEventApplies = !!refund && !!refund.beneficiary;     // only a refund carries a chargeback_resolved event

  // 2. the ticket message (once)
  if (p.ticketId) {
    try {
      let messageExists = false;
      if (p.resolvedAt) {
        const { data: prior, error } = await supabase.from("ticket_messages").select("id").eq("ticket_id", p.ticketId).eq("sender_type", "agent").gte("created_at", p.resolvedAt).limit(1);
        if (error) throw new Error(error.message);
        messageExists = !!prior && prior.length > 0;
      }
      if (!messageExists) {
        const { error } = await supabase.from("ticket_messages").insert({
          org_id: orgId(), ticket_id: p.ticketId, sender_id: p.adminId, sender_type: "agent",
          message: sealSupportText(`Chargeback case resolved: ${p.resolution}. ${p.notes}`),
        });
        if (error) throw new Error(error.message);
      }
    } catch (err) { console.error("[chargeback-follow-up] ticket message not added:", msg(err), { caseId: p.caseId }); pending.push("ticket_message"); }
  }

  // 3. events and the ticket status. WITH a ticket, the ticket row is the claim for BOTH events: whoever wins a compare-and-swap on its updated_at emits whatever is missing; everyone else leaves it to the claimant.
  if (p.ticketId) {
    try {
      const { data: ticket, error: readError } = await supabase.from("support_tickets").select("id, user_id, created_at, status, updated_at").eq("id", p.ticketId).maybeSingle();
      if (readError) throw new Error(readError.message);
      if (ticket && eventTransactionId) {
        const needChargeback = chargebackEventApplies && !(await eventExists(eventTransactionId, "chargeback_resolved"));
        const needTicketEvent = !(await eventExists(eventTransactionId, "support_ticket_resolved"));
        const needStatus = ticket.status !== "resolved";
        if (needChargeback || needTicketEvent || needStatus) {
          const touchedAt = ticket.updated_at ? new Date(ticket.updated_at as string).getTime() : 0;
          const leaseHeld = !needStatus && now() - touchedAt < FOLLOW_UP_LEASE_MS;     // resolved and touched a moment ago: another caller is emitting
          if (leaseHeld) pending.push("ticket_event_in_progress");
          else {
            let claim = supabase.from("support_tickets").update({ status: "resolved", updated_at: new Date(now()).toISOString() }).eq("id", ticket.id);
            claim = ticket.updated_at ? claim.eq("updated_at", ticket.updated_at as string) : claim.is("updated_at", null);
            const { data: won, error: claimError } = await claim.select("id");
            if (claimError) throw new Error(claimError.message);
            if (!won || won.length === 0) pending.push("ticket_event_in_progress");
            else {
              if (needChargeback) await emitChargebackResolved();
              if (needTicketEvent) {
                let ticketEvent: { id?: unknown } | null | undefined;
                const ok = await emitChecked("ticket_event", async () => (ticketEvent = await emitEvent({
                  eventType: "support_ticket_resolved", aggregateId: ticket.user_id as string, aggregateType: "user",
                  payload: { ticketRef: generateTicketRef(ticket.id as string, ticket.created_at as string), status: "resolved", ticketId: ticket.id },
                  transactionId: eventTransactionId!, initiatedBy: p.adminId, source: "support",
                })));
                if (ok && p.resolution === "denied") {   // "refunded" and "closed" emit no signal (see RULES.CHARGEBACK_DENIED in signals.ts: only a denial says something about the member's own behavior)
                  emitSignal({
                    userId: ticket.user_id as string, eventId: ticketEvent!.id as string, eventType: "support_ticket_resolved", ruleId: RULES.CHARGEBACK_DENIED,
                    signalCore: "reliability", rawSignal: -0.3, signalDirection: "negative", intentClass: "neutral", productType: "daily_utilities", transactionId: p.disputedTransactionId ?? undefined,
                  }).catch(err => console.error("[SIGNAL] chargeback_denied failed:", msg(err)));
                }
              }
            }
          }
        }
      } else if (ticket && !eventTransactionId) pending.push("ticket_event");
    } catch (err) { console.error("[chargeback-follow-up] ticket not resolved / events not emitted:", msg(err), { caseId: p.caseId }); pending.push("ticket_resolution"); }
  } else if (chargebackEventApplies) {
    // legacy case with no ticket: no claim row exists, so only emitEvent's own (non-atomic) per-transaction idempotency applies
    try { if (!(await eventExists(refund!.id, "chargeback_resolved"))) await emitChargebackResolved(); }
    catch (err) { console.error("[chargeback-follow-up] chargeback_resolved check failed:", msg(err), { caseId: p.caseId }); pending.push("chargeback_event"); }
  }

  // 4. the administrator audit row: written only if the database function (or an earlier attempt) did not already write one
  try {
    const { data: existing, error: lookupError } = await supabase.from("admin_actions").select("id").eq("action_type", "resolve_chargeback").eq("target_entity_id", p.caseId).limit(1);
    if (lookupError) throw new Error(lookupError.message);
    if (!existing || existing.length === 0) {
      const { error } = await supabase.from("admin_actions").insert({
        org_id: orgId(), actor_id: p.adminId, action_type: "resolve_chargeback", target_entity_type: "chargeback_case", target_entity_id: p.caseId,
        before_state: { status: p.auditBefore }, after_state: { status: p.resolution, resolution_notes: p.notes }, reason: p.notes,
      });
      if (error) throw new Error(error.message);
    }
  } catch (err) { console.error("[chargeback-follow-up] admin audit row not written:", msg(err), { caseId: p.caseId }); pending.push("admin_audit"); }

  return { complete: pending.length === 0, pending };
}

/** The scheduled sweep: finishes the follow-ups of cases resolved recently whose request was interrupted. Idempotent; never moves money. */
export async function recoverChargebackFollowUps(opts: { withinDays?: number; settleMs?: number; limit?: number } = {}): Promise<{ checked: number; stillPending: number; errors: string[] }> {
  const withinDays = opts.withinDays ?? 7, settleMs = opts.settleMs ?? 2 * 60_000, limit = opts.limit ?? 200;
  const since = new Date(Date.now() - withinDays * 86_400_000).toISOString(), settled = new Date(Date.now() - settleMs).toISOString();
  const { data: cases, error } = await supabase.from("chargeback_cases").select("id, status, transaction_id, ticket_id, resolution_notes, resolved_at, resolved_by")
    .in("status", ["refunded", "denied", "closed"]).gte("resolved_at", since).lte("resolved_at", settled).order("resolved_at", { ascending: true }).limit(limit);
  if (error) return { checked: 0, stillPending: 0, errors: [error.message] };
  let stillPending = 0; const errors: string[] = [];
  for (const c of cases ?? []) {
    if (!c.resolved_by) continue;
    const r = await finishChargebackFollowUps({
      caseId: c.id as string, ticketId: (c.ticket_id as string | null) ?? null, disputedTransactionId: (c.transaction_id as string | null) ?? null, resolution: c.status as Resolution,
      notes: (c.resolution_notes as string | null) ?? "", adminId: c.resolved_by as string, resolvedAt: c.resolved_at as string, auditBefore: "open",
    });
    const real = r.pending.filter(x => x !== "ticket_event_in_progress");     // another caller holds the claim: not a failure, checked again next sweep
    if (real.length > 0) { stillPending++; errors.push(`${c.id}: ${real.join(",")}`); }
  }
  return { checked: (cases ?? []).length, stillPending, errors };
}
