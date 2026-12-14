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

// Shared by RL-01 and RL-03 (Notification Roadmap) — both templates need
// just the first name, not the full name getAccountHolderName() resolves.
async function firstNameOf(userId: string): Promise<string> {
  const fullName = await getAccountHolderName(userId);
  return fullName.split(" ")[0] || fullName;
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

// Same safety principle as safeStatusWord() — groupCycles.ts's awardMilestone()
// writes milestone_type as a raw internal slug (verified against its 3 real
// call sites: payoutEngine.ts's "group_completed"/"perfect_record", and
// groups.ts's dynamic `contribution_streak_${n}`). None of these are fit to
// interpolate straight into user-facing copy — a raw "contribution_streak_5"
// is exactly the kind of system jargon the Writing Rules exist to keep out.
// Unrecognized values fall back to a safe generic label rather than leaking
// the raw slug, same contract as safeStatusWord()'s fallback.
function humanizeMilestone(raw: string): string {
  if (raw === "group_completed") return "completing this group's full cycle";
  if (raw === "perfect_record") return "a perfect contribution record";
  const streakMatch = raw.match(/^contribution_streak_(\d+)$/);
  if (streakMatch) return `a ${streakMatch[1]}-contribution streak`;
  return "a new milestone";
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

    // RL-02 — KYC-incomplete gentle reminder (Notification Roadmap Phase
    // 2.4), emitted by kycReminder.ts's runKycIncompleteReminders. No
    // template variables.
    case "kyc_incomplete_reminder":
      return { userId: event.aggregate_id, canonicalEventId: "RL-02", templateVariables: {} };

    // RT-02/RL-10/RL-11 — Platform Broadcast System (Notification Roadmap
    // Phase 2.3), emitted by broadcasts.ts's sendPlatformBroadcast directly
    // to each active user (aggregateId is already the user).
    case "incident_notice":
      return { userId: event.aggregate_id, canonicalEventId: "RT-02", templateVariables: { feature: String(payload.feature ?? "") } };
    case "feature_announced":
      return { userId: event.aggregate_id, canonicalEventId: "RL-10", templateVariables: { feature_name: String(payload.feature ?? "") } };
    case "policy_update_notice":
      return { userId: event.aggregate_id, canonicalEventId: "RL-11", templateVariables: {} };

    // MM-14 — proactive low-balance warning (Notification Roadmap Phase
    // 2.2), emitted by groupCycles.ts's runGroupReminders alongside GS-26/35
    // ("due soon") only when the member's real wallet balance can't cover
    // this cycle's known contribution amount yet.
    case "low_balance_warning":
      return { userId: event.aggregate_id, canonicalEventId: "MM-14", templateVariables: { balance: fmtAmount(payload.balance as number | null), amount: fmtAmount(payload.amount as number | null), date: fmtDate(payload.date as string | undefined) } };

    // MM-17 — airtime/data predicted to run low (Notification Roadmap Phase
    // 2.2), emitted by usagePrediction.ts's runUsagePrediction from the
    // user's own purchase-interval history. No numeric variables in the
    // canonical copy itself.
    case "utility_low_balance_predicted":
      return { userId: event.aggregate_id, canonicalEventId: "MM-17", templateVariables: {} };

    // MM-18 — weekly/monthly money summary (Notification Roadmap Phase 2.1),
    // emitted by moneySummary.ts's runMonthlyMoneySummary once per user per
    // calendar month, only when real ledger activity occurred.
    case "money_summary_generated":
      return { userId: event.aggregate_id, canonicalEventId: "MM-18", templateVariables: { month: String(payload.month ?? ""), total_in: fmtAmount(payload.totalIn as number | null), total_out: fmtAmount(payload.totalOut as number | null), net: fmtAmount(payload.net as number | null) } };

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
    // DR-TL4 (Day 104): an unresolved airtime/data/bill payment past the 30-minute escalation: the existing frozen MM-13 wording. Withdrawals map to nothing (MM-08 promises an update within the hour, which the poller cannot guarantee).
    case "outward_payment_delayed": {
      const t = String(payload.utilityType ?? "");
      if (t !== "airtime" && t !== "data" && t !== "bill") return null;
      return { userId: event.aggregate_id, canonicalEventId: "MM-13", templateVariables: { biller_name: String(payload.biller_name ?? "your biller") } };
    }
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
    // MM-13 — utility payment pending review (Notification Roadmap Phase 1.1).
    // Real emit added in utilities.ts's holdUtilityPaymentForReview(), mirroring
    // withdrawal_manual_review_required -> MM-08's existing shape.
    case "utility_manual_review_required":
      return { userId: event.aggregate_id, canonicalEventId: "MM-13", templateVariables: { biller_name: String(payload.biller_name ?? "your biller") } };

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
    // SC-09 — ticket taking longer than expected (Notification Roadmap
    // Phase 1.5), emitted alongside the existing internal SC-08 signal.
    case "support_ticket_taking_longer":
      return { userId: event.aggregate_id, canonicalEventId: "SC-09", templateVariables: { ticket_id: String(payload.ticketRef ?? ""), date: fmtDate(payload.expectedUpdateBy as string | undefined) } };

    // ── Group contributions ──
    // Real bug found and fixed (Notification Audit Phase 2, 2026-07-29):
    // contribution_paid_early/on_time/late/recovered are emitted with
    // aggregateType "group" (aggregate_id = the group's id, confirmed
    // against groups.ts's /contribute) — these four cases previously used
    // event.aggregate_id directly as userId, the exact GS-01/GS-02 bug class
    // already fixed elsewhere in this file, just never caught here. Every
    // real occurrence of GS-04/05/06/08 has been silently failing the
    // notifications.user_id FK (a group's id essentially never matches a
    // real auth.users.id) since these were built. Fixed by resolving from
    // payload.userId, and group_name from payload.groupName (camelCase,
    // matching the field the real emit actually sets — the old snake_case
    // `group_name` read was never populated by any real call site either,
    // so these always rendered "your group" even on the rare path that did
    // resolve a real user). contribution_missed (GS-07) is untouched — its
    // real emit (groupCycles.ts) already uses aggregateType "user", so
    // event.aggregate_id is already correct there.
    case "contribution_paid_early":
      return { userId: String(payload.userId ?? event.aggregate_id), canonicalEventId: "GS-04", templateVariables: { group_name: String(payload.groupName ?? "your group"), amount: fmtAmount(event.amount) } };
    case "contribution_paid_on_time":
      return { userId: String(payload.userId ?? event.aggregate_id), canonicalEventId: "GS-05", templateVariables: { amount: fmtAmount(event.amount), group_name: String(payload.groupName ?? "your group") } };
    case "contribution_paid_late":
      return { userId: String(payload.userId ?? event.aggregate_id), canonicalEventId: "GS-06", templateVariables: { amount: fmtAmount(event.amount), group_name: String(payload.groupName ?? "your group") } };
    // Real bug found and fixed alongside GS-34 (Notification Roadmap Phase
    // 1.9): the real emit (groupCycles.ts's runMissedContributionDetection)
    // sets payload.groupName (camelCase), never payload.group_name — this
    // has been rendering "your group" (and a blank date) on every real
    // contribution_missed since GS-07 was built. date isn't set by the real
    // emit either (the grace period that just expired isn't a meaningful
    // "contribute by" deadline); fmtDate's own undefined-fallback ("soon")
    // is honest rather than inventing a specific date this code can't back up.
    case "contribution_missed":
      return { userId: event.aggregate_id, canonicalEventId: "GS-07", templateVariables: { group_name: String(payload.groupName ?? "your group"), date: fmtDate(payload.date as string | undefined) } };
    case "contribution_recovered":
      return { userId: String(payload.userId ?? event.aggregate_id), canonicalEventId: "GS-08", templateVariables: { group_name: String(payload.groupName ?? "your group"), amount: fmtAmount(event.amount) } };

    // GS-34 — missed-contribution recovery encouragement (Notification
    // Roadmap Phase 1.9), emitted alongside GS-07 above on a member's first
    // miss only.
    case "contribution_recovery_encouragement":
      return { userId: event.aggregate_id, canonicalEventId: "GS-34", templateVariables: { group_name: String(payload.groupName ?? "your group") } };

    // GS-38 — payout delayed (Notification Roadmap Phase 1.10). Emitted
    // directly to the stuck recipient (aggregateId is already the user, not
    // the group) from payoutEngine.ts's runAutomaticGroupPayouts, once a
    // scheduled payout has stayed unpaid for more than 24h past its grace
    // period. expectedBy is an operational commitment (48h out from
    // detection), not a hard promise — Emergency Fund/retries usually resolve
    // it well before then.
    case "payout_delayed":
      return { userId: event.aggregate_id, canonicalEventId: "GS-38", templateVariables: { group_name: String(payload.groupName ?? "your group"), date: fmtDate(payload.expectedBy as string | undefined) } };
    // GS-09 — contribution failed. Same group-aggregate shape as the four
    // above, correctly resolved from payload.userId from the start.
    case "contribution_failed": {
      const userId = String(payload.userId ?? "");
      if (!userId) return null;
      return { userId, canonicalEventId: "GS-09", templateVariables: { amount: fmtAmount(event.amount), group_name: String(payload.groupName ?? "your group"), date: fmtDate(payload.date as string | undefined) } };
    }

    // ── Group reminders (VERIFIED against groupCycles.ts's runGroupReminders —
    // one event_type shared across three reminders, differentiated by
    // payload.reminderType at the emit site) ──
    case "contribution_due": {
      // GS-26 real bug found and fixed alongside this addition (Notification
      // Audit Phase 2): GS-35/36/37's templates need `date` (GS-35 also
      // needs `amount`) but the mapping only ever passed group_name — these
      // have been rendering with a missing-variable "—" fallback since they
      // were built. groupCycles.ts's real emit now carries date/amount
      // (added for GS-26); reused here to fix the other three too, not
      // duplicated.
      const groupName = String(payload.groupName ?? "your group");
      const date = fmtDate(payload.date as string | undefined);
      if (payload.reminderType === "group_starting") {
        return { userId: event.aggregate_id, canonicalEventId: "GS-26", templateVariables: { group_name: groupName, date, amount: fmtAmount(payload.amount as number ?? null) } };
      }
      if (payload.reminderType === "overdue_nudge") {
        return { userId: event.aggregate_id, canonicalEventId: "GS-36", templateVariables: { group_name: groupName, date } };
      }
      if (payload.reminderType === "grace_period") {
        return { userId: event.aggregate_id, canonicalEventId: "GS-37", templateVariables: { group_name: groupName, date } };
      }
      return { userId: event.aggregate_id, canonicalEventId: "GS-35", templateVariables: { group_name: groupName, date, amount: fmtAmount(payload.amount as number ?? null) } };
    }
    case "payout_turn_approaching":
      return { userId: event.aggregate_id, canonicalEventId: "GS-27", templateVariables: { group_name: String(payload.groupName ?? "your group") } };
    case "group_milestone_earned":
      return { userId: event.aggregate_id, canonicalEventId: "GS-43", templateVariables: { group_name: String(payload.groupName ?? "your group"), milestone: humanizeMilestone(String(payload.milestoneType ?? "")) } };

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
    case "group_left": {
      const leavingMemberName = await getAccountHolderName(String(payload.leavingMemberUserId ?? event.aggregate_id));
      return { userId: event.aggregate_id, canonicalEventId: "GS-15", templateVariables: { member_name: leavingMemberName, group_name: String(payload.groupName ?? "your group") } };
    }
    case "member_removed": {
      const removedMemberName = await getAccountHolderName(String(payload.removedMemberUserId ?? event.aggregate_id));
      return { userId: event.aggregate_id, canonicalEventId: "GS-15", templateVariables: { member_name: removedMemberName, group_name: String(payload.groupName ?? "your group") } };
    }
    case "member_invited":
      return { userId: event.aggregate_id, canonicalEventId: "GS-25", templateVariables: { group_name: String(payload.groupName ?? "a CHiUBA group") } };
    // GS-39/GS-40 — Group Join Request workflow. Both go to the requesting
    // member (registry recipient: "Requesting member") — there is no
    // canonical event for notifying the leader a request arrived; they see
    // pending requests via GET /groups/:groupId/join-requests instead.
    case "group_join_requested":
      return { userId: event.aggregate_id, canonicalEventId: "GS-39", templateVariables: { group_name: String(payload.groupName ?? "the group") } };
    case "group_join_request_resolved":
      return { userId: event.aggregate_id, canonicalEventId: "GS-40", templateVariables: { group_name: String(payload.groupName ?? "the group"), decision: String(payload.decision ?? ""), follow_up: String(payload.followUp ?? "") } };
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
    // Real bug found and fixed (Notification Audit Phase 2, 2026-07-29): both
    // are emitted with aggregateType "group" (confirmed against groups.ts's
    // /contribute and payoutEngine.ts) — same GS-01/GS-02 bug class as the
    // contribution cases above, just never caught here either. Fixed by
    // resolving from payload.userId / payload.recipientUserId.
    case "emergency_fund_credited": {
      const userId = String(payload.userId ?? "");
      if (!userId) return null;
      return { userId, canonicalEventId: "GS-22", templateVariables: { amount: fmtAmount(event.amount) } };
    }
    case "emergency_fund_disbursed": {
      const userId = String(payload.recipientUserId ?? "");
      if (!userId) return null;
      return { userId, canonicalEventId: "GS-23", templateVariables: { amount: fmtAmount(event.amount) } };
    }
    case "emergency_fund_reversed":
      return { userId: event.aggregate_id, canonicalEventId: "GS-24", templateVariables: { amount: fmtAmount(event.amount), reason: String(payload.reason ?? "a processing issue") } };

    // Emergency Fund Debt Attribution & Recovery (GS-44..48). GS-44/46/47
    // are debtor-facing and use event.aggregate_id directly (emitted with
    // aggregateType "user" in emergencyFundDebt.ts) — GS-45/48 are
    // leader-facing but emitted with aggregateType "group" (same reasoning
    // as emergency_fund_credited/disbursed above), so the real recipient is
    // resolved from payload.leaderUserId instead of aggregate_id.
    case "emergency_fund_debt_created":
      return { userId: event.aggregate_id, canonicalEventId: "GS-44", templateVariables: { amount: fmtAmount(event.amount) } };
    case "emergency_fund_covered_default": {
      const userId = String(payload.leaderUserId ?? "");
      if (!userId) return null;
      return { userId, canonicalEventId: "GS-45", templateVariables: { group_name: String(payload.groupName ?? "your group"), count: String(payload.count ?? 1), amount: fmtAmount(event.amount) } };
    }
    case "emergency_fund_debt_outstanding_reminder":
      return { userId: event.aggregate_id, canonicalEventId: "GS-46", templateVariables: { amount: fmtAmount(event.amount) } };
    case "emergency_fund_debt_repaid":
      return { userId: event.aggregate_id, canonicalEventId: "GS-47", templateVariables: { amount: fmtAmount(event.amount), group_name: String(payload.groupName ?? "your group") } };
    case "emergency_fund_reserve_low": {
      const userId = String(payload.leaderUserId ?? "");
      if (!userId) return null;
      return { userId, canonicalEventId: "GS-48", templateVariables: { group_name: String(payload.groupName ?? "your group") } };
    }

    // Existing-Group Migration (GS-49/50). Both are directly member-facing
    // (the newly-linked member / the disputing member) — emitted with
    // aggregateType "user" at groupMigration.ts's real call sites
    // (linkMember(), resolveDispute()), so event.aggregate_id is already
    // the correct recipient, no payload indirection needed.
    case "migration_confirmation_requested":
      return { userId: event.aggregate_id, canonicalEventId: "GS-49", templateVariables: { group_name: String(payload.groupName ?? "your group") } };
    case "migration_dispute_resolved":
      return { userId: event.aggregate_id, canonicalEventId: "GS-50", templateVariables: { group_name: String(payload.groupName ?? "your group") } };

    // RL-01 — welcome message. account_created already fires reliably on
    // every real registration (auth.ts's /register and /verify-identity) —
    // aggregate_id is already the correct user (aggregateType "user" at both
    // real call sites). Only a mapping case was missing; nothing else to
    // wire. first_name resolved the same way agent_name is for SC-02 —
    // reused, not duplicated.
    case "account_created": {
      const firstName = await firstNameOf(event.aggregate_id);
      return { userId: event.aggregate_id, canonicalEventId: "RL-01", templateVariables: { first_name: firstName } };
    }

    // RL-12 — birthday celebration. Emitted by birthdayTracking.ts.
    case "birthday_reached": {
      const firstName = await firstNameOf(event.aggregate_id);
      return { userId: event.aggregate_id, canonicalEventId: "RL-12", templateVariables: { first_name: firstName } };
    }

    // RL-03 — dormant account re-engagement (Notification Roadmap Phase 1.7).
    case "account_reengagement_nudge": {
      const firstName = await firstNameOf(event.aggregate_id);
      return { userId: event.aggregate_id, canonicalEventId: "RL-03", templateVariables: { first_name: firstName } };
    }

    // RL-04 — membership milestone reached (Notification Roadmap Phase 1.8).
    case "membership_milestone_reached":
      return { userId: event.aggregate_id, canonicalEventId: "RL-04", templateVariables: { milestone_label: String(payload.label ?? "") } };

    // GS-33 — group anniversary (Notification Roadmap Phase 1.8). Emitted
    // once per active member (aggregate_id is already the recipient). The
    // template is "It's been {years} since..." with no surrounding "year(s)"
    // text of its own, so `years` must carry the full phrase, not a bare
    // number — same reasoning as RL-04's milestone_label.
    case "group_anniversary": {
      const yearsNum = Number(payload.years ?? 0);
      const yearsPhrase = yearsNum === 1 ? "1 year" : `${yearsNum} years`;
      return { userId: event.aggregate_id, canonicalEventId: "GS-33", templateVariables: { years: yearsPhrase, group_name: String(payload.groupName ?? "your group") } };
    }

    // IG-01 — KYC submitted.
    case "kyc_submitted":
      return { userId: event.aggregate_id, canonicalEventId: "IG-01", templateVariables: {} };

    // IG-06 — Identity verification completed.
    case "identity_verification_completed":
      return { userId: event.aggregate_id, canonicalEventId: "IG-06", templateVariables: {} };

    // IG-07 — Identity documents uploaded (Roadmap continuation, Feature 1
    // of 9). Emitted by POST /auth/identity-documents.
    case "identity_documents_uploaded":
      return { userId: event.aggregate_id, canonicalEventId: "IG-07", templateVariables: {} };

    // SR-11/SR-09 — Device registered / new-device login (Roadmap
    // continuation, Feature 2 of 9). Both fire from the same real moment
    // (a device's first-ever successful login) — genuinely two distinct
    // facts per the registry (a device was added to the account vs. a login
    // just happened from it), not a duplicate.
    case "device_registered":
      return { userId: event.aggregate_id, canonicalEventId: "SR-11", templateVariables: {} };
    case "new_device_login":
      return { userId: event.aggregate_id, canonicalEventId: "SR-09", templateVariables: {} };
    // SR-12 — Device removed.
    case "device_removed":
      return { userId: event.aggregate_id, canonicalEventId: "SR-12", templateVariables: {} };
    // SR-16 — Login from new location.
    case "login_new_location":
      return { userId: event.aggregate_id, canonicalEventId: "SR-16", templateVariables: { location: String(payload.location ?? "") } };

    // SR-17/SR-18/SR-19 (Roadmap continuation, Feature 3 of 9) — all three
    // emitted by fraud.ts's recomputeRiskProfile() on a real risk_state
    // escalation crossing.
    case "reauth_required":
      return { userId: event.aggregate_id, canonicalEventId: "SR-17", templateVariables: {} };
    case "account_restricted_pending_review":
      return { userId: event.aggregate_id, canonicalEventId: "SR-18", templateVariables: {} };
    case "additional_verification_required":
      return { userId: event.aggregate_id, canonicalEventId: "SR-19", templateVariables: {} };

    // MM-25/MM-26 (Roadmap continuation, Feature 6/9) — scheduled airtime
    // top-ups, emitted by scheduledPayments.ts's runScheduledPayments().
    case "scheduled_payment_executed":
      return { userId: event.aggregate_id, canonicalEventId: "MM-25", templateVariables: { amount: fmtAmount(event.amount), biller_name: String(payload.biller_name ?? "airtime") } };
    case "scheduled_payment_failed":
      return { userId: event.aggregate_id, canonicalEventId: "MM-26", templateVariables: { amount: fmtAmount(event.amount), biller_name: String(payload.biller_name ?? "airtime") } };

    // RL-05 (Roadmap continuation, Feature 7/9) — emitted by trust.ts's
    // triggerTrust() on the real crossing into emergency_access eligibility.
    case "emergency_fund_eligible":
      return { userId: event.aggregate_id, canonicalEventId: "RL-05", templateVariables: {} };

    // RW-04/RW-05/RL-07/RW-07 (Roadmap continuation, Feature 8/9) — emitted
    // by referrals.ts.
    case "invitation_sent":
      return { userId: event.aggregate_id, canonicalEventId: "RW-04", templateVariables: { invitee_name: String(payload.inviteePhone ?? "your friend") } };
    case "referral_reward_earned":
      return { userId: event.aggregate_id, canonicalEventId: "RW-05", templateVariables: { amount: fmtAmount(event.amount), referred_name: String(payload.referredName ?? "your referral") } };
    case "referral_milestone_achieved":
      return { userId: event.aggregate_id, canonicalEventId: "RL-07", templateVariables: { referred_name: String(payload.referredName ?? "your referral") } };
    case "reward_earned":
      return { userId: event.aggregate_id, canonicalEventId: "RW-07", templateVariables: { reward_name: String(payload.rewardName ?? "a reward") } };

    // IG-04 — phone verified (Notification Roadmap Phase 1.6). Emitted from
    // /auth/verify-otp's real success path.
    case "phone_verified":
      return { userId: event.aggregate_id, canonicalEventId: "IG-04", templateVariables: {} };

    // SR-13 — PIN changed.
    case "pin_changed":
      return { userId: event.aggregate_id, canonicalEventId: "SR-13", templateVariables: {} };

    // SR-23 — phone number changed (customer-facing from 2026-11-08, verified phone change). SR-24 — PIN locked after wrong attempts.
    case "phone_changed":
      return { userId: event.aggregate_id, canonicalEventId: "SR-23", templateVariables: {} };
    case "pin_locked":
      return { userId: event.aggregate_id, canonicalEventId: "SR-24", templateVariables: {} };

    // SR-25..28 — Transaction PIN created / changed / reset / locked (founder decision 2026-11-09). No variables: nothing about the PIN or the approval ever reaches a notification.
    case "transaction_pin_created":
      return { userId: event.aggregate_id, canonicalEventId: "SR-25", templateVariables: {} };
    case "transaction_pin_changed":
      return { userId: event.aggregate_id, canonicalEventId: "SR-26", templateVariables: {} };
    case "transaction_pin_reset":
      return { userId: event.aggregate_id, canonicalEventId: "SR-27", templateVariables: {} };
    case "transaction_pin_locked":
      return { userId: event.aggregate_id, canonicalEventId: "SR-28", templateVariables: {} };

    // SR-15 — biometric setting changed (Notification Roadmap Phase 1.3).
    case "biometric_setting_changed":
      return { userId: event.aggregate_id, canonicalEventId: "SR-15", templateVariables: { status: String(payload.status ?? "updated") } };

    // SR-10 — security setup incomplete (Notification Roadmap Phase 1.4).
    case "security_setup_incomplete":
      return { userId: event.aggregate_id, canonicalEventId: "SR-10", templateVariables: {} };

    // GS-41 — first contribution made.
    case "first_contribution_completed":
      return { userId: event.aggregate_id, canonicalEventId: "GS-41", templateVariables: { group_name: String(payload.groupName ?? "your group"), amount: fmtAmount(event.amount) } };

    // GS-42 — first payout received.
    case "first_payout_completed":
      return { userId: event.aggregate_id, canonicalEventId: "GS-42", templateVariables: { amount: fmtAmount(event.amount) } };

    // IG-11 — first savings circle completed. (event_type string kept as
    // "first_savings_cycle_completed" for backward compatibility with
    // already-emitted history — see payoutEngine.ts.)
    case "first_savings_cycle_completed":
      return { userId: event.aggregate_id, canonicalEventId: "IG-11", templateVariables: {} };

    // GS-28 — fan-out: someone else in your group just contributed.
    case "group_member_contributed": {
      const contributorName = await getAccountHolderName(String(payload.contributorUserId ?? ""));
      return { userId: event.aggregate_id, canonicalEventId: "GS-28", templateVariables: { member_name: contributorName, group_name: String(payload.groupName ?? "your group") } };
    }

    // GS-31 — fan-out: a new member joined your group.
    case "group_member_joined": {
      const newMemberName = await getAccountHolderName(String(payload.newMemberUserId ?? ""));
      return { userId: event.aggregate_id, canonicalEventId: "GS-31", templateVariables: { member_name: newMemberName, group_name: String(payload.groupName ?? "your group") } };
    }

    // GS-13 — group pool insufficient, payout blocked. Emitted once per
    // recipient (recipient + leader, per the Canonical Registry) — aggregate_id
    // is already the correct recipient at each of those individual emits.
    case "payout_pool_insufficient": {
      // The shortfall (payout amount minus what the pool holds after Emergency Fund cover) is exact at emit time. No
      // payout date is given: release depends on members paying, so no date can be promised reliably.
      const shortfall = Number(payload.shortfall);
      return {
        userId: event.aggregate_id, canonicalEventId: "GS-13",
        templateVariables: {
          group_name: String(payload.groupName ?? "your group"),
          shortfall_note: Number.isFinite(shortfall) && shortfall > 0 ? `the pool is ₦${fmtAmount(shortfall)} short` : "the pool is not fully funded yet",
        },
      };
    }

    // MM-23 — chargeback opened.
    case "chargeback_opened":
      return { userId: event.aggregate_id, canonicalEventId: "MM-23", templateVariables: { transaction_description: String(payload.transactionDescription ?? "transaction") } };

    // MM-24 — chargeback resolved (Notification Roadmap Phase 1.2). Real
    // refund-crediting logic added in support.ts's resolve endpoint.
    case "chargeback_resolved":
      return { userId: event.aggregate_id, canonicalEventId: "MM-24", templateVariables: { amount: fmtAmount(event.amount) } };

    // RT-07/RT-08 — Ops/Admin alerts (pre-AI critical-gap Task 1). Emitted
    // once per active admin by opsAlerts.ts's alertOpsAdmins() — aggregate_id
    // is already that specific admin's own user_id (same fan-out pattern
    // broadcasts.ts uses for its own "one emitEvent() per recipient" model,
    // VERIFIED against opsAlerts.ts's own call shape). Not RT-03/RT-05 — see
    // eventRegistry.ts's comment on why those pre-existing, near-identically-
    // named Internal entries were deliberately left untouched.
    case "reconciliation_critical_finding":
      return { userId: event.aggregate_id, canonicalEventId: "RT-07", templateVariables: { run_id: String(payload.runId ?? ""), critical_count: String(payload.criticalCount ?? "") } };
    case "treasury_liquidity_critical":
      return { userId: event.aggregate_id, canonicalEventId: "RT-08", templateVariables: { health_status: String(payload.healthStatus ?? ""), liquidity_ratio: String(payload.liquidityRatio ?? "") } };

    // RT-09 — an essential scheduled job failed. Same per-admin fan-out as RT-07/RT-08.
    case "scheduled_job_failure_alert":
      return { userId: event.aggregate_id, canonicalEventId: "RT-09", templateVariables: { job_name: String(payload.jobName ?? "") } };

    // AI-02 — AI Operational Layer V1, Phase 2. Fired only by
    // aiEscalation.ts, only for a validated finding whose own severity is
    // "critical" — same fan-out shape as RT-07/RT-08 above (aggregate_id is
    // one admin_users.user_id per recipient, from alertOpsAdmins()).
    case "ai_finding_critical":
      return { userId: event.aggregate_id, canonicalEventId: "AI-02", templateVariables: { domain: String(payload.domain ?? ""), finding_type: String(payload.findingType ?? "") } };

    default:
      return null; // no mapping yet — safe no-op, not an error
  }
}
