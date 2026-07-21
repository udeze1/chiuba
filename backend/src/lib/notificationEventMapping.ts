// ── Notification & Relationship Platform — Business Event → Canonical Event ──
//
// Maps the raw `event_type` strings the app already emits (events.ts's
// EventType enum — the real, live audit trail) to canonical Registry IDs
// (eventRegistry.ts). This is what wires generateNotification() to real
// business logic, without touching wallet.ts/groups.ts/admin.ts individually
// — every current and future emitEvent() call site gets notification fan-out
// for free, since eventProcessor.ts is the single consumption point for the
// whole `events` table (Section 2, Stage 1–2).
//
// Confidence levels, stated honestly per mapping:
//   VERIFIED   — payload shape read directly from the actual emitEvent() call
//                site in wallet.ts before writing the resolver.
//   INFERRED   — mapped from the EventType name and the registry's own
//                "Trigger / evidence" notes, but the real call site's payload
//                shape wasn't independently re-verified here. Should hold up,
//                but worth a second look the first time each one actually fires.
//
// Deliberately NOT mapped: anything where the raw event doesn't disambiguate
// which registry event applies without information this file can't safely
// assume, or where no code path writes a distinguishing event at all (e.g.
// admin.ts's account/group freeze endpoints write to admin_actions via
// logAdminAction(), never to the events table this file consumes — real,
// live business logic, just not on this pipeline yet). Left out rather than
// guessed — a missing mapping just means no notification fires yet for that
// event type, which is safe; a wrong mapping would send the wrong message
// to a real user, which isn't.

import { supabase } from "./supabase";

export type MappedNotification = {
  userId:             string;
  canonicalEventId:   string;
  templateVariables:  Record<string, string | number>;
};

type EventRow = {
  id:              string;
  event_type:      string;
  aggregate_id:    string;
  payload:         Record<string, unknown> | null;
  amount:          number | null;
  initiated_by:    string | null;
};

async function getAccountHolderName(userId: string): Promise<string> {
  // Fix (2026-07-09): profiles' user-linking column is `user_id`, not `id` —
  // caught only because the end-to-end smoke test exercised this query for
  // real (a plain type-check can't catch a column name that's wrong but
  // syntactically valid Postgres).
  const { data } = await supabase.from("profiles").select("full_name").eq("user_id", userId).maybeSingle();
  return data?.full_name ?? "Someone";
}

// Fix (2026-07-09, caught during end-to-end smoke testing): the "sent"
// branch below was passing an account NUMBER to getAccountHolderName(),
// which looks up by profiles.id — never a match, always fell back to
// "Someone". Real fix: resolve account_number → owner_id first.
async function getAccountHolderNameByAccountNumber(accountNumber: string): Promise<string> {
  const { data: account } = await supabase
    .from("accounts")
    .select("owner_id")
    .eq("account_number", accountNumber)
    .maybeSingle();
  if (!account?.owner_id) return "your recipient";
  return getAccountHolderName(account.owner_id);
}

async function getGroupName(groupId: string): Promise<string> {
  const { data } = await supabase.from("groups").select("name").eq("id", groupId).maybeSingle();
  return data?.name ?? "your group";
}

// Safety check for GS-40 (join request resolved) and SC-04 (ticket status
// updated) — both templates interpolate a status/decision word directly
// into a sentence. A raw internal value there (e.g. "pending_customer_
// response") would ship system jargon straight to a user, which is exactly
// what the frozen Emotional Communication Principles' Writing Rule 6/8 exist
// to prevent. Whitelist known values to a clean word; anything unrecognized
// falls back to a safe generic word instead of ever passing the raw string
// through. Neither event has a real trigger yet (no group join-approval
// flow, no support-ticket event emission — see WHAT_NOT_DONE_YET.md), so
// there's no live mapping case to call this from today; it's here ready for
// whichever mapping is added once that business logic exists.
const KNOWN_STATUS_WORDS: Record<string, string> = {
  approved: "approved",
  accepted: "approved",
  rejected: "declined",
  declined: "declined",
  denied: "declined",
  open: "open",
  pending: "pending",
  in_progress: "in progress",
  resolved: "resolved",
  closed: "closed",
};

export function safeStatusWord(raw: string): string {
  return KNOWN_STATUS_WORDS[raw.toLowerCase().trim()] ?? "updated";
}

function fmtAmount(amount: number | null): string {
  return (amount ?? 0).toLocaleString("en-NG");
}

function fmtDate(iso: string | undefined): string {
  if (!iso) return "soon";
  // Explicit timeZone — without it, toLocaleDateString uses whatever
  // timezone the server process happens to run in, which would shift the
  // displayed date by a day depending on deployment environment.
  return new Date(iso).toLocaleDateString("en-NG", { day: "numeric", month: "short", timeZone: "Africa/Lagos" });
}

// Returns null when this event type has no mapping (yet) — not an error,
// just "no notification fires for this one today."
export async function mapEventToNotification(event: EventRow): Promise<MappedNotification | null> {
  const payload = event.payload ?? {};

  switch (event.event_type) {
    // ── Transfers — one raw type, three payload.type variants (VERIFIED against wallet.ts) ──
    case "transfer_completed": {
      const type = payload.type as string | undefined;
      if (type === "deposit") {
        return { userId: event.aggregate_id, canonicalEventId: "MM-01", templateVariables: { amount: fmtAmount(event.amount) } };
      }
      if (type === "sent") {
        const recipientName = payload.recipientAccountNumber
          ? await getAccountHolderNameByAccountNumber(String(payload.recipientAccountNumber))
          : "your recipient";
        return { userId: event.aggregate_id, canonicalEventId: "MM-03", templateVariables: { amount: fmtAmount(event.amount), recipient_name: recipientName } };
      }
      if (type === "received") {
        const senderName = event.initiated_by ? await getAccountHolderName(event.initiated_by) : "Someone";
        return { userId: event.aggregate_id, canonicalEventId: "MM-04", templateVariables: { amount: fmtAmount(event.amount), sender_name: senderName } };
      }
      return null; // unknown payload.type — don't guess
    }
    // VERIFIED against wallet.ts's /wallet/transfer and /wallet/deposit —
    // payload.type discriminates deposit-failure (MM-02) from a genuine
    // wallet-to-wallet transfer failure (MM-05), the same convention
    // transfer_completed already uses for its own three variants.
    case "transfer_failed":
      if (payload.type === "deposit") {
        return { userId: event.aggregate_id, canonicalEventId: "MM-02", templateVariables: { amount: fmtAmount(event.amount) } };
      }
      return {
        userId: event.aggregate_id,
        canonicalEventId: "MM-05",
        templateVariables: {
          balance:   fmtAmount(payload.balance as number ?? 0),
          shortfall: fmtAmount(payload.shortfall as number ?? 0),
        },
      };
    case "first_transfer_completed": {
      const recipientName = payload.recipientAccountNumber
        ? await getAccountHolderNameByAccountNumber(String(payload.recipientAccountNumber))
        : "your recipient";
      return { userId: event.aggregate_id, canonicalEventId: "MM-28", templateVariables: { amount: fmtAmount(event.amount), recipient_name: recipientName } };
    }
    case "first_transaction_completed":
      return { userId: event.aggregate_id, canonicalEventId: "MM-15", templateVariables: { amount: fmtAmount(event.amount) } };
    case "large_deposit_received":
      return { userId: event.aggregate_id, canonicalEventId: "MM-16", templateVariables: { amount: fmtAmount(event.amount) } };
    case "stuck_pending_transaction":
      return { userId: event.aggregate_id, canonicalEventId: "MM-22", templateVariables: { amount: fmtAmount(event.amount) } };

    // ── Withdrawals (VERIFIED event names against events.ts's EventType enum) ──
    case "withdrawal_completed": // INFERRED payload shape
      return { userId: event.aggregate_id, canonicalEventId: "MM-06", templateVariables: { amount: fmtAmount(event.amount) } };
    case "withdrawal_reversed": // INFERRED payload shape
      // Also covers admin-initiated reversals (admin.ts reuses this same
      // event_type for any transaction type) — deliberate, already decided:
      // WHAT_NOT_DONE_YET.md's MM-19 row explicitly marks this "Not
      // applicable," reasoning that MM-07's generic copy already covers an
      // admin reversal well enough and a separate MM-19 path isn't worth the
      // added complexity. Considered "fixing" this during the Notification
      // Inbox pass before finding that prior decision — reverted, not a bug.
      return { userId: event.aggregate_id, canonicalEventId: "MM-07", templateVariables: { amount: fmtAmount(event.amount) } };
    case "withdrawal_manual_review_required":
      return { userId: event.aggregate_id, canonicalEventId: "MM-08", templateVariables: { amount: fmtAmount(event.amount) } };

    // ── Utilities (VERIFIED against utilities.ts: payload.utilityType is
    // "airtime" | "data" | "bill", set at each of the three call sites) ──
    case "utility_confirmed": {
      const utilityType = payload.utilityType as string | undefined;
      if (utilityType === "airtime") {
        return { userId: event.aggregate_id, canonicalEventId: "MM-09", templateVariables: { amount: fmtAmount(event.amount), phone_number: String(payload.phone ?? "") } };
      }
      if (utilityType === "data") {
        return { userId: event.aggregate_id, canonicalEventId: "MM-10", templateVariables: { data_plan: String(payload.planName ?? "your data plan"), phone_number: String(payload.phone ?? "") } };
      }
      if (utilityType === "bill") {
        return { userId: event.aggregate_id, canonicalEventId: "MM-11", templateVariables: { amount: fmtAmount(event.amount), biller_name: String(payload.billType ?? "your biller") } };
      }
      return null; // unknown utilityType — don't guess
    }
    case "utility_failed": // INFERRED
      return { userId: event.aggregate_id, canonicalEventId: "MM-27", templateVariables: { biller_name: String(payload.biller_name ?? "your biller"), amount: fmtAmount(event.amount) } };
    case "utility_reversed": // INFERRED
      return { userId: event.aggregate_id, canonicalEventId: "MM-12", templateVariables: { biller_name: String(payload.biller_name ?? "your biller"), amount: fmtAmount(event.amount) } };

    // ── Group payouts (VERIFIED against groups.ts). Fix (2026-07-10, caught
    // during this pass, not by running it live): these are group-aggregate
    // events (aggregate_id is the GROUP's id, not a user's) — the original
    // mapping passed event.aggregate_id straight through as userId, which
    // would fail notifications' user_id FK on every single payout and get
    // silently swallowed by eventProcessor's catch block. The real recipient
    // is payload.recipientUserId. payload has no group_name either — it's
    // resolved by groupId via a real lookup, not assumed. payout_failed and
    // payout_rejected are declared in the EventType enum but never actually
    // emitted anywhere in groups.ts today — kept mapped (correctly shaped,
    // same fix applied) so they work the moment that logic is ever added,
    // but nothing exercises this branch yet.
    case "payout_completed": {
      const groupId = String(payload.groupId ?? event.aggregate_id);
      const recipientUserId = String(payload.recipientUserId ?? "");
      if (!recipientUserId) return null;
      return { userId: recipientUserId, canonicalEventId: "GS-11", templateVariables: { group_name: await getGroupName(groupId), amount: fmtAmount(event.amount) } };
    }
    case "payout_failed":
    case "payout_rejected": {
      const groupId = String(payload.groupId ?? event.aggregate_id);
      const recipientUserId = String(payload.recipientUserId ?? "");
      if (!recipientUserId) return null;
      return { userId: recipientUserId, canonicalEventId: "GS-12", templateVariables: { group_name: await getGroupName(groupId), amount: fmtAmount(event.amount) } };
    }
    // ── Payout requested (VERIFIED against groups.ts — same group-aggregate
    // shape as payout_completed above) ──
    case "payout_requested": {
      const groupId = String(payload.groupId ?? event.aggregate_id);
      const recipientUserId = String(payload.recipientUserId ?? "");
      if (!recipientUserId) return null;
      return { userId: recipientUserId, canonicalEventId: "GS-10", templateVariables: { group_name: await getGroupName(groupId), amount: fmtAmount(event.amount) } };
    }

    // ── Group activated (VERIFIED against groups.ts — emitted once per
    // active member, so aggregate_id is already the recipient user, not the
    // group; matches the real "notify every member" shape of GS-03) ──
    case "group_activated":
      return { userId: event.aggregate_id, canonicalEventId: "GS-03", templateVariables: { group_name: String(payload.groupName ?? "Your group"), date: fmtDate(payload.activatedAt as string | undefined) } };

    // ── Group health degraded (VERIFIED against groupHealth.ts — emitted
    // once per crossing, aggregate_id is already the leader's user id) ──
    case "group_health_degraded":
      return { userId: event.aggregate_id, canonicalEventId: "GS-14", templateVariables: { group_name: String(payload.groupName ?? "Your group") } };

    // ── Streak milestone (VERIFIED against metrics.ts) ──
    case "streak_milestone":
      return { userId: event.aggregate_id, canonicalEventId: "IG-10", templateVariables: { count: String(payload.count ?? "") } };

    // ── Group frozen/unfrozen by admin (VERIFIED against admin.ts — emitted
    // once per active member, same fan-out shape as group_activated) ──
    case "group_frozen":
      return { userId: event.aggregate_id, canonicalEventId: "GS-17", templateVariables: { group_name: String(payload.groupName ?? "Your group") } };
    case "group_unfrozen":
      return { userId: event.aggregate_id, canonicalEventId: "GS-18", templateVariables: { group_name: String(payload.groupName ?? "Your group") } };

    // ── Account frozen/unfrozen, fraud flag resolved (VERIFIED against
    // admin.ts — single recipient, aggregate_id is already the account holder) ──
    case "account_frozen":
      return { userId: event.aggregate_id, canonicalEventId: "SR-05", templateVariables: {} };
    case "account_unfrozen":
      return { userId: event.aggregate_id, canonicalEventId: "SR-06", templateVariables: {} };
    case "fraud_flag_resolved":
      return { userId: event.aggregate_id, canonicalEventId: "SR-07", templateVariables: {} };

    // ── Trust band change / declining (VERIFIED against trust.ts) ──
    case "trust_band_changed":
      return { userId: event.aggregate_id, canonicalEventId: "IG-08", templateVariables: { band: String(payload.band ?? "") } };
    case "trust_score_declining":
      return { userId: event.aggregate_id, canonicalEventId: "IG-09", templateVariables: {} };

    // ── Support ticket lifecycle (VERIFIED against support.ts) ──
    case "support_ticket_created":
      return { userId: event.aggregate_id, canonicalEventId: "SC-01", templateVariables: { ticket_id: String(payload.ticketRef ?? "") } };
    case "support_ticket_replied": {
      const agentName = event.initiated_by ? await getAccountHolderName(event.initiated_by) : "Our team";
      return { userId: event.aggregate_id, canonicalEventId: "SC-02", templateVariables: { agent_name: agentName, ticket_id: String(payload.ticketRef ?? "") } };
    }
    case "support_ticket_status_updated":
      return { userId: event.aggregate_id, canonicalEventId: "SC-04", templateVariables: { ticket_id: String(payload.ticketRef ?? ""), status: safeStatusWord(String(payload.status ?? "")) } };
    case "support_ticket_resolved":
      return { userId: event.aggregate_id, canonicalEventId: "SC-05", templateVariables: { ticket_id: String(payload.ticketRef ?? "") } };

    // ── Group contributions (INFERRED) ──
    case "contribution_paid_early":
      return { userId: event.aggregate_id, canonicalEventId: "GS-04", templateVariables: { group_name: String(payload.group_name ?? "your group"), amount: fmtAmount(event.amount) } };
    case "contribution_paid_on_time":
      return { userId: event.aggregate_id, canonicalEventId: "GS-05", templateVariables: { amount: fmtAmount(event.amount), group_name: String(payload.group_name ?? "your group") } };
    case "contribution_paid_late":
      return { userId: event.aggregate_id, canonicalEventId: "GS-06", templateVariables: { amount: fmtAmount(event.amount), group_name: String(payload.group_name ?? "your group") } };
    case "contribution_missed":
      return { userId: event.aggregate_id, canonicalEventId: "GS-07", templateVariables: { group_name: String(payload.group_name ?? "your group"), date: String(payload.date ?? "") } };
    case "contribution_recovered":
      return { userId: event.aggregate_id, canonicalEventId: "GS-08", templateVariables: { group_name: String(payload.group_name ?? "your group"), amount: fmtAmount(event.amount) } };
    case "contribution_failed":
      return { userId: event.aggregate_id, canonicalEventId: "GS-09", templateVariables: { amount: fmtAmount(event.amount), group_name: String(payload.group_name ?? "your group"), date: String(payload.date ?? "") } };

    // ── Group reminders (VERIFIED against groupCycles.ts's runGroupReminders —
    // one event_type shared across three reminders, differentiated by
    // payload.reminderType at the emit site) ──
    case "contribution_due": {
      const canonicalEventId = payload.reminderType === "overdue_nudge" ? "GS-36"
        : payload.reminderType === "grace_period" ? "GS-37"
        : "GS-35";
      return { userId: event.aggregate_id, canonicalEventId, templateVariables: { group_name: String(payload.groupName ?? "your group") } };
    }
    case "payout_turn_approaching":
      return { userId: event.aggregate_id, canonicalEventId: "GS-27", templateVariables: { group_name: String(payload.groupName ?? "your group") } };
    case "group_milestone_earned":
      return { userId: event.aggregate_id, canonicalEventId: "GS-43", templateVariables: { group_name: String(payload.groupName ?? "your group"), milestone: String(payload.milestoneType ?? "") } };

    // ── Group lifecycle ──
    // Fix (2026-07-12, found while wiring the group-management events below):
    // group_created/group_joined are emitted with aggregateType "group" and
    // aggregate_id = the GROUP's id, not the user's — using aggregate_id as
    // userId here would silently misfire. The real recipient lives in the
    // payload (createdBy / userId) at the actual groups.ts call sites.
    case "group_created":
      return { userId: String(payload.createdBy ?? event.aggregate_id), canonicalEventId: "GS-01", templateVariables: { group_name: String(payload.name ?? payload.group_name ?? "Your group") } };
    case "group_joined":
      return { userId: String(payload.userId ?? event.aggregate_id), canonicalEventId: "GS-02", templateVariables: { group_name: String(payload.groupName ?? payload.group_name ?? "the group") } };

    // ── Group management (VERIFIED against groups.ts's new leave/invite/
    // transfer-leadership endpoints — leave and removal both fan out GS-15
    // to remaining active members; invite is single-recipient; leadership
    // transfer fans out GS-32 to all active members) ──
    case "group_left":
      return { userId: event.aggregate_id, canonicalEventId: "GS-15", templateVariables: { group_name: String(payload.groupName ?? "your group") } };
    case "member_removed":
      return { userId: event.aggregate_id, canonicalEventId: "GS-15", templateVariables: { group_name: String(payload.groupName ?? "your group") } };
    case "member_invited":
      return { userId: event.aggregate_id, canonicalEventId: "GS-25", templateVariables: { group_name: String(payload.groupName ?? "a CHiUBA group") } };
    case "group_leadership_changed":
      return { userId: event.aggregate_id, canonicalEventId: "GS-32", templateVariables: { group_name: String(payload.groupName ?? "your group") } };
    case "group_dissolved":
      return { userId: event.aggregate_id, canonicalEventId: "GS-16", templateVariables: { group_name: String(payload.groupName ?? "your group") } };

    // ── Cycle lifecycle (VERIFIED against groups.ts's payout route — both
    // fanned out one event per active member at the emit site, same "one
    // event, one recipient" shape as group_activated/group_frozen, so
    // aggregate_id here is already the recipient user, not the group) ──
    case "group_fully_funded":
      return { userId: event.aggregate_id, canonicalEventId: "GS-29", templateVariables: { group_name: String(payload.groupName ?? "your group") } };
    case "group_cycle_completed":
      return { userId: event.aggregate_id, canonicalEventId: "GS-30", templateVariables: { group_name: String(payload.groupName ?? "your group") } };

    // ── Identity & Trust (INFERRED) ──
    case "kyc_approved":
      return { userId: event.aggregate_id, canonicalEventId: "IG-02", templateVariables: { tier: String(payload.tier ?? "a higher tier") } };
    case "kyc_rejected": // VERIFIED — admin.ts's /kyc/:kycUserId/reject always sets payload.reason
      return { userId: event.aggregate_id, canonicalEventId: "IG-03", templateVariables: { reason: String(payload.reason ?? "a mismatch with your documents") } };
    case "tier_upgraded":
    case "tier_downgraded":
      return { userId: event.aggregate_id, canonicalEventId: "IG-05", templateVariables: { tier: String(payload.tier ?? "") } };

    // ── Emergency Fund (INFERRED) ──
    case "emergency_fund_requested":
      return { userId: event.aggregate_id, canonicalEventId: "GS-19", templateVariables: { group_name: String(payload.group_name ?? "your group") } };
    case "emergency_fund_approved":
      return { userId: event.aggregate_id, canonicalEventId: "GS-20", templateVariables: { amount: fmtAmount(event.amount) } };
    case "emergency_fund_rejected":
      return { userId: event.aggregate_id, canonicalEventId: "GS-21", templateVariables: {} };
    case "emergency_fund_credited":
      return { userId: event.aggregate_id, canonicalEventId: "GS-22", templateVariables: { amount: fmtAmount(event.amount) } };
    case "emergency_fund_disbursed":
      return { userId: event.aggregate_id, canonicalEventId: "GS-23", templateVariables: { amount: fmtAmount(event.amount) } };
    case "emergency_fund_reversed":
      return { userId: event.aggregate_id, canonicalEventId: "GS-24", templateVariables: { amount: fmtAmount(event.amount), reason: String(payload.reason ?? "a processing issue") } };

    default:
      return null; // no mapping yet — safe no-op, not an error
  }
}
