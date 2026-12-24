// ── Notification & Relationship Platform — Section 4: Canonical Event Registry ──
//
// The 131 frozen canonical events, transcribed from the spec (all 8 categories,
// A–H). This is the "what happened, and what does it mean" lookup the Decision
// Engine (Section 8) resolves a business event against — Stage 2 of the flow
// ("Canonical Event") in Section 8's Decision Flow.
//
// What this file deliberately does NOT contain: notification copy text and
// "Feels like" phrasing. Those are Section 7 (Voice & Copy) and Section 5
// (Emotional Design) — a separate concern (Stage 9, Template Rendering, in the
// Decision Flow), not this lookup. Keeping them apart mirrors the spec's own
// section boundaries and avoids one giant object doing two jobs.
//
// `preferenceCategory` maps each event to one of 11 toggles in
// account/NotificationsScreen.tsx. The original 9 were designed before this
// 131-event registry existed and didn't cleanly cover it; two more —
// account_verification and support_updates — were added (2026-07-09) because
// the forced fits weren't just imprecise, they were behaviorally wrong: KYC
// events had inherited Security Alerts' "can never be fully disabled" rule,
// and Support-ticket events were silenceable by muting Transaction Alerts.
// Both are now `categoryConfidence: "clean"`. A handful of lower-stakes events
// (system-wide broadcasts, personal goal progress — Reliability & Trust and
// some of Rewards & Goals) are still marked "uncertain" — forced into the
// closest existing category deliberately, since adding a toggle for every
// edge case would be scope creep this app's MVP philosophy rejects.

import type { NotificationPriority, NotificationCategory } from "./notificationTypes";

export type EventPillar = "money" | "group" | "cross";

export type EventClassification =
  | "Confirmation" | "Milestone" | "Alert" | "Reassurance" | "Relationship"
  | "Social" | "Reminder" | "Proactive" | "System" | "Internal";

export type CategoryConfidence = "clean" | "uncertain";

export type CanonicalEventDefinition = {
  id:                   string;   // e.g. "MM-04" — the permanent Registry ID
  name:                 string;
  pillar:               EventPillar;
  classification:       EventClassification;
  isInternal:            boolean;  // true for the 14 events that never generate user-facing copy (Section 9, Rule 1)
  priority:             NotificationPriority | null;  // null for internal events
  ritual:               string | null;                // null for internal events
  recipient:            string;    // descriptive — who receives it (e.g. "Account holder", "Sender", "Group leader")
  preferenceCategory:   NotificationCategory | null;   // null for internal events — no user preference applies
  categoryConfidence:   CategoryConfidence | null;     // null for internal events
};

export const EVENT_REGISTRY: Record<string, CanonicalEventDefinition> = {
  // ── A · Money Movement (MM) ──────────────────────────────────────────────
  "MM-01": { id: "MM-01", name: "Deposit successful", pillar: "money", classification: "Confirmation", isInternal: false, priority: "high", ritual: "Instant Receipt", recipient: "Account holder", preferenceCategory: "transaction_alerts", categoryConfidence: "clean" },
  "MM-02": { id: "MM-02", name: "Deposit failed", pillar: "money", classification: "Confirmation", isInternal: false, priority: "high", ritual: "Open Hand", recipient: "Account holder", preferenceCategory: "transaction_alerts", categoryConfidence: "clean" },
  "MM-03": { id: "MM-03", name: "Transfer sent", pillar: "money", classification: "Confirmation", isInternal: false, priority: "normal", ritual: "Instant Receipt", recipient: "Sender", preferenceCategory: "transaction_alerts", categoryConfidence: "clean" },
  "MM-04": { id: "MM-04", name: "Transfer received", pillar: "money", classification: "Confirmation", isInternal: false, priority: "high", ritual: "Handshake + Instant Receipt", recipient: "Recipient", preferenceCategory: "transaction_alerts", categoryConfidence: "clean" },
  "MM-05": { id: "MM-05", name: "Transfer failed", pillar: "money", classification: "Alert", isInternal: false, priority: "high", ritual: "Open Hand", recipient: "Account holder", preferenceCategory: "transaction_alerts", categoryConfidence: "clean" },
  "MM-06": { id: "MM-06", name: "Withdrawal completed", pillar: "money", classification: "Confirmation", isInternal: false, priority: "high", ritual: "Instant Receipt", recipient: "Account holder", preferenceCategory: "transaction_alerts", categoryConfidence: "clean" },
  "MM-07": { id: "MM-07", name: "Withdrawal reversed (provider failure)", pillar: "money", classification: "Confirmation", isInternal: false, priority: "high", ritual: "Quiet Word", recipient: "Account holder", preferenceCategory: "transaction_alerts", categoryConfidence: "clean" },
  "MM-08": { id: "MM-08", name: "Withdrawal pending manual review", pillar: "money", classification: "Alert", isInternal: false, priority: "critical", ritual: "Open Hand + Quiet Word", recipient: "Account holder", preferenceCategory: "transaction_alerts", categoryConfidence: "clean" },
  "MM-09": { id: "MM-09", name: "Airtime purchase confirmed", pillar: "money", classification: "Confirmation", isInternal: false, priority: "normal", ritual: "Instant Receipt", recipient: "Account holder", preferenceCategory: "receipts", categoryConfidence: "clean" },
  "MM-10": { id: "MM-10", name: "Data purchase confirmed", pillar: "money", classification: "Confirmation", isInternal: false, priority: "normal", ritual: "Instant Receipt", recipient: "Account holder", preferenceCategory: "receipts", categoryConfidence: "clean" },
  "MM-11": { id: "MM-11", name: "Bill payment confirmed", pillar: "money", classification: "Confirmation", isInternal: false, priority: "normal", ritual: "Instant Receipt", recipient: "Account holder", preferenceCategory: "receipts", categoryConfidence: "clean" },
  "MM-12": { id: "MM-12", name: "Utility payment reversed", pillar: "money", classification: "Confirmation", isInternal: false, priority: "high", ritual: "Quiet Word", recipient: "Account holder", preferenceCategory: "receipts", categoryConfidence: "clean" },
  "MM-13": { id: "MM-13", name: "Utility payment pending review", pillar: "money", classification: "Alert", isInternal: false, priority: "critical", ritual: "Open Hand + Quiet Word", recipient: "Account holder", preferenceCategory: "receipts", categoryConfidence: "clean" },
  "MM-14": { id: "MM-14", name: "Proactive low-balance warning", pillar: "money", classification: "Proactive", isInternal: false, priority: "normal", ritual: "Gentle Nudge", recipient: "Account holder", preferenceCategory: "low_balance", categoryConfidence: "clean" },
  "MM-15": { id: "MM-15", name: "First-ever transaction", pillar: "money", classification: "Milestone", isInternal: false, priority: "normal", ritual: "The Nod", recipient: "Account holder", preferenceCategory: "transaction_alerts", categoryConfidence: "clean" },
  "MM-16": { id: "MM-16", name: "Large / unusual inbound deposit", pillar: "money", classification: "Milestone", isInternal: false, priority: "high", ritual: "The Nod", recipient: "Recipient", preferenceCategory: "transaction_alerts", categoryConfidence: "clean" },
  "MM-17": { id: "MM-17", name: "Airtime/data predicted to run low", pillar: "money", classification: "Proactive", isInternal: false, priority: "low", ritual: "Gentle Nudge", recipient: "Account holder", preferenceCategory: "low_balance", categoryConfidence: "clean" },
  "MM-18": { id: "MM-18", name: "Weekly / monthly money summary", pillar: "money", classification: "Relationship", isInternal: false, priority: "low", ritual: "Milestone Marker", recipient: "Account holder", preferenceCategory: "monthly_statements", categoryConfidence: "clean" },
  "MM-19": { id: "MM-19", name: "Admin reverses a transaction", pillar: "money", classification: "Confirmation", isInternal: false, priority: "high", ritual: "Quiet Word", recipient: "Account holder", preferenceCategory: "transaction_alerts", categoryConfidence: "clean" },
  "MM-20": { id: "MM-20", name: "Transaction flagged by admin", pillar: "money", classification: "Internal", isInternal: true, priority: null, ritual: null, recipient: "None — stays internal", preferenceCategory: null, categoryConfidence: null },
  "MM-21": { id: "MM-21", name: "Disputed transaction (reconciliation)", pillar: "money", classification: "Internal", isInternal: true, priority: null, ritual: null, recipient: "None — stays internal", preferenceCategory: null, categoryConfidence: null },
  "MM-22": { id: "MM-22", name: "Stuck pending transaction (>30 min)", pillar: "money", classification: "Alert", isInternal: false, priority: "critical", ritual: "Open Hand + Quiet Word", recipient: "Account holder", preferenceCategory: "transaction_alerts", categoryConfidence: "clean" },
  "MM-23": { id: "MM-23", name: "Chargeback opened", pillar: "money", classification: "Confirmation", isInternal: false, priority: "high", ritual: "Open Hand", recipient: "Ticket owner", preferenceCategory: "transaction_alerts", categoryConfidence: "clean" },
  "MM-24": { id: "MM-24", name: "Chargeback resolved", pillar: "money", classification: "Confirmation", isInternal: false, priority: "high", ritual: "Thank You", recipient: "Ticket owner", preferenceCategory: "transaction_alerts", categoryConfidence: "clean" },
  "MM-25": { id: "MM-25", name: "Scheduled payment executed", pillar: "money", classification: "Confirmation", isInternal: false, priority: "normal", ritual: "Instant Receipt", recipient: "Account holder", preferenceCategory: "receipts", categoryConfidence: "clean" },
  "MM-26": { id: "MM-26", name: "Scheduled payment failed", pillar: "money", classification: "Alert", isInternal: false, priority: "high", ritual: "Open Hand", recipient: "Account holder", preferenceCategory: "transaction_alerts", categoryConfidence: "clean" },
  "MM-27": { id: "MM-27", name: "Utility payment failed", pillar: "money", classification: "Alert", isInternal: false, priority: "high", ritual: "Open Hand", recipient: "Account holder", preferenceCategory: "transaction_alerts", categoryConfidence: "clean" },
  "MM-28": { id: "MM-28", name: "First transfer completed", pillar: "money", classification: "Milestone", isInternal: false, priority: "normal", ritual: "The Nod", recipient: "Sender (first-time)", preferenceCategory: "transaction_alerts", categoryConfidence: "clean" },

  // ── B · Group Savings & Belonging (GS) ───────────────────────────────────
  "GS-01": { id: "GS-01", name: "Group created", pillar: "group", classification: "Milestone", isInternal: false, priority: "normal", ritual: "The Nod", recipient: "Creator / leader", preferenceCategory: "group_activity", categoryConfidence: "clean" },
  "GS-02": { id: "GS-02", name: "Group joined", pillar: "group", classification: "Confirmation", isInternal: false, priority: "normal", ritual: "Handshake", recipient: "Joining member", preferenceCategory: "group_activity", categoryConfidence: "clean" },
  "GS-03": { id: "GS-03", name: "Group activated (forming → active)", pillar: "group", classification: "Milestone", isInternal: false, priority: "normal", ritual: "Handshake", recipient: "Group member (all)", preferenceCategory: "group_activity", categoryConfidence: "clean" },
  "GS-04": { id: "GS-04", name: "Contribution paid early", pillar: "group", classification: "Milestone", isInternal: false, priority: "low", ritual: "The Nod", recipient: "Contributing member", preferenceCategory: "group_contributions", categoryConfidence: "clean" },
  "GS-05": { id: "GS-05", name: "Contribution paid on time", pillar: "group", classification: "Confirmation", isInternal: false, priority: "normal", ritual: "Instant Receipt", recipient: "Contributing member", preferenceCategory: "group_contributions", categoryConfidence: "clean" },
  "GS-06": { id: "GS-06", name: "Contribution paid late", pillar: "group", classification: "Confirmation", isInternal: false, priority: "normal", ritual: "Quiet Word", recipient: "Contributing member", preferenceCategory: "group_contributions", categoryConfidence: "clean" },
  "GS-07": { id: "GS-07", name: "Contribution missed", pillar: "group", classification: "Alert", isInternal: false, priority: "high", ritual: "Encouragement", recipient: "Contributing member / other members / leader (recipient-specific copy — see spec note)", preferenceCategory: "group_contributions", categoryConfidence: "clean" },
  "GS-08": { id: "GS-08", name: "Contribution recovered", pillar: "group", classification: "Milestone", isInternal: false, priority: "normal", ritual: "Encouragement", recipient: "Contributing member", preferenceCategory: "group_contributions", categoryConfidence: "clean" },
  "GS-09": { id: "GS-09", name: "Contribution failed", pillar: "group", classification: "Alert", isInternal: false, priority: "high", ritual: "Open Hand", recipient: "Contributing member", preferenceCategory: "group_contributions", categoryConfidence: "clean" },
  "GS-10": { id: "GS-10", name: "Payout requested", pillar: "group", classification: "Confirmation", isInternal: false, priority: "normal", ritual: "Instant Receipt", recipient: "Requesting member", preferenceCategory: "payouts", categoryConfidence: "clean" },
  "GS-11": { id: "GS-11", name: "Payout completed", pillar: "group", classification: "Milestone", isInternal: false, priority: "high", ritual: "Circle Closes + Thank You", recipient: "Recipient member", preferenceCategory: "payouts", categoryConfidence: "clean" },
  "GS-12": { id: "GS-12", name: "Payout failed", pillar: "group", classification: "Alert", isInternal: false, priority: "high", ritual: "Open Hand", recipient: "Recipient member", preferenceCategory: "payouts", categoryConfidence: "clean" },
  "GS-13": { id: "GS-13", name: "Group pool insufficient, payout blocked", pillar: "group", classification: "Alert", isInternal: false, priority: "critical", ritual: "Open Hand + Quiet Word", recipient: "Recipient + leader", preferenceCategory: "payouts", categoryConfidence: "clean" },
  "GS-14": { id: "GS-14", name: "Group health degraded (resilient → fragile)", pillar: "group", classification: "Alert", isInternal: false, priority: "low", ritual: "Gentle Nudge", recipient: "Group leader", preferenceCategory: "group_activity", categoryConfidence: "clean" },
  "GS-15": { id: "GS-15", name: "Group membership changed", pillar: "group", classification: "Social", isInternal: false, priority: "normal", ritual: "Quiet Word", recipient: "Group member (remaining)", preferenceCategory: "group_activity", categoryConfidence: "clean" },
  "GS-16": { id: "GS-16", name: "Group dissolved", pillar: "group", classification: "Relationship", isInternal: false, priority: "high", ritual: "Circle Closes", recipient: "Group member (all)", preferenceCategory: "group_activity", categoryConfidence: "clean" },
  "GS-17": { id: "GS-17", name: "Group frozen by admin", pillar: "group", classification: "Alert", isInternal: false, priority: "critical", ritual: "Steady Hand", recipient: "Group member (all)", preferenceCategory: "group_activity", categoryConfidence: "clean" },
  "GS-18": { id: "GS-18", name: "Group unfrozen by admin", pillar: "group", classification: "Reassurance", isInternal: false, priority: "high", ritual: "Quiet Word", recipient: "Group member (all)", preferenceCategory: "group_activity", categoryConfidence: "clean" },
  "GS-19": { id: "GS-19", name: "Emergency Fund requested", pillar: "group", classification: "Confirmation", isInternal: false, priority: "normal", ritual: "Instant Receipt", recipient: "Requesting member", preferenceCategory: "group_activity", categoryConfidence: "clean" },
  "GS-20": { id: "GS-20", name: "Emergency Fund approved", pillar: "group", classification: "Milestone", isInternal: false, priority: "high", ritual: "Thank You", recipient: "Requesting member", preferenceCategory: "group_activity", categoryConfidence: "clean" },
  "GS-21": { id: "GS-21", name: "Emergency Fund rejected", pillar: "group", classification: "Reassurance", isInternal: false, priority: "high", ritual: "Quiet Word", recipient: "Requesting member", preferenceCategory: "group_activity", categoryConfidence: "clean" },
  "GS-22": { id: "GS-22", name: "Emergency Fund credited", pillar: "group", classification: "Confirmation", isInternal: false, priority: "high", ritual: "Instant Receipt", recipient: "Requesting member", preferenceCategory: "payouts", categoryConfidence: "clean" },
  "GS-23": { id: "GS-23", name: "Emergency Fund disbursed", pillar: "group", classification: "Confirmation", isInternal: false, priority: "high", ritual: "Instant Receipt", recipient: "Requesting member", preferenceCategory: "payouts", categoryConfidence: "clean" },
  "GS-24": { id: "GS-24", name: "Emergency Fund reversed", pillar: "group", classification: "Alert", isInternal: false, priority: "critical", ritual: "Open Hand", recipient: "Requesting member", preferenceCategory: "payouts", categoryConfidence: "clean" },
  "GS-25": { id: "GS-25", name: "Invited to join a group", pillar: "group", classification: "Social", isInternal: false, priority: "normal", ritual: "Handshake", recipient: "Invitee", preferenceCategory: "group_activity", categoryConfidence: "clean" },
  "GS-26": { id: "GS-26", name: "Group about to start / contribution due soon", pillar: "group", classification: "Reminder", isInternal: false, priority: "normal", ritual: "Gentle Nudge", recipient: "Group member (all)", preferenceCategory: "group_contributions", categoryConfidence: "clean" },
  "GS-27": { id: "GS-27", name: "Payout turn approaching", pillar: "group", classification: "Reminder", isInternal: false, priority: "normal", ritual: "Gentle Nudge + The Nod", recipient: "Upcoming recipient", preferenceCategory: "payouts", categoryConfidence: "clean" },
  "GS-28": { id: "GS-28", name: "Someone in your group just contributed", pillar: "group", classification: "Social", isInternal: false, priority: "low", ritual: "Handshake", recipient: "Group member (others)", preferenceCategory: "group_activity", categoryConfidence: "clean" },
  "GS-29": { id: "GS-29", name: "Group fully funded this cycle", pillar: "group", classification: "Milestone", isInternal: false, priority: "normal", ritual: "Circle Closes", recipient: "Group member (all)", preferenceCategory: "group_activity", categoryConfidence: "clean" },
  "GS-30": { id: "GS-30", name: "Group circle fully completed", pillar: "group", classification: "Milestone", isInternal: false, priority: "high", ritual: "Circle Closes", recipient: "Group member (all)", preferenceCategory: "group_activity", categoryConfidence: "clean" },
  "GS-31": { id: "GS-31", name: "New member joined your group", pillar: "group", classification: "Social", isInternal: false, priority: "low", ritual: "Handshake", recipient: "Existing members", preferenceCategory: "group_activity", categoryConfidence: "clean" },
  "GS-32": { id: "GS-32", name: "Group leadership changed", pillar: "group", classification: "Social", isInternal: false, priority: "normal", ritual: "Handshake", recipient: "Group member (all)", preferenceCategory: "group_activity", categoryConfidence: "clean" },
  "GS-33": { id: "GS-33", name: "Group anniversary", pillar: "group", classification: "Relationship", isInternal: false, priority: "low", ritual: "Milestone Marker", recipient: "Group member (all)", preferenceCategory: "group_activity", categoryConfidence: "clean" },
  "GS-34": { id: "GS-34", name: "Missed-contribution recovery encouragement", pillar: "group", classification: "Relationship", isInternal: false, priority: "normal", ritual: "Encouragement", recipient: "Contributing member", preferenceCategory: "group_contributions", categoryConfidence: "clean" },
  "GS-35": { id: "GS-35", name: "Contribution due soon (reminder)", pillar: "group", classification: "Reminder", isInternal: false, priority: "normal", ritual: "Gentle Nudge", recipient: "Contributing member", preferenceCategory: "group_contributions", categoryConfidence: "clean" },
  "GS-36": { id: "GS-36", name: "Contribution overdue (nudge)", pillar: "group", classification: "Reminder", isInternal: false, priority: "high", ritual: "Gentle Nudge + Encouragement", recipient: "Contributing member", preferenceCategory: "group_contributions", categoryConfidence: "clean" },
  "GS-37": { id: "GS-37", name: "Contribution grace-period notice", pillar: "group", classification: "Reassurance", isInternal: false, priority: "normal", ritual: "Encouragement", recipient: "Contributing member", preferenceCategory: "group_contributions", categoryConfidence: "clean" },
  "GS-38": { id: "GS-38", name: "Payout delayed", pillar: "group", classification: "Alert", isInternal: false, priority: "high", ritual: "Open Hand + Quiet Word", recipient: "Recipient member", preferenceCategory: "payouts", categoryConfidence: "clean" },
  "GS-39": { id: "GS-39", name: "Group join request pending approval", pillar: "group", classification: "Confirmation", isInternal: false, priority: "normal", ritual: "Instant Receipt", recipient: "Requesting member", preferenceCategory: "group_activity", categoryConfidence: "clean" },
  "GS-40": { id: "GS-40", name: "Group join request resolved", pillar: "group", classification: "Confirmation", isInternal: false, priority: "normal", ritual: "Quiet Word", recipient: "Requesting member", preferenceCategory: "group_activity", categoryConfidence: "clean" },
  "GS-41": { id: "GS-41", name: "First contribution made", pillar: "group", classification: "Milestone", isInternal: false, priority: "normal", ritual: "The Nod", recipient: "Contributing member (first-time)", preferenceCategory: "group_contributions", categoryConfidence: "clean" },
  "GS-42": { id: "GS-42", name: "First payout received", pillar: "group", classification: "Milestone", isInternal: false, priority: "high", ritual: "Circle Closes + Thank You", recipient: "Recipient member (first-time)", preferenceCategory: "payouts", categoryConfidence: "clean" },
  "GS-43": { id: "GS-43", name: "Group Savings milestone/badge earned", pillar: "group", classification: "Milestone", isInternal: false, priority: "low", ritual: "The Nod", recipient: "Account holder", preferenceCategory: "group_activity", categoryConfidence: "clean" },
  "GS-44": { id: "GS-44", name: "Emergency Fund debt created", pillar: "group", classification: "Alert", isInternal: false, priority: "high", ritual: "Open Hand", recipient: "Debtor member", preferenceCategory: "payouts", categoryConfidence: "clean" },
  "GS-45": { id: "GS-45", name: "Emergency Fund covered a member default", pillar: "group", classification: "Alert", isInternal: false, priority: "high", ritual: "Quiet Word", recipient: "Group leader", preferenceCategory: "group_activity", categoryConfidence: "clean" },
  "GS-46": { id: "GS-46", name: "Emergency Fund debt outstanding reminder", pillar: "group", classification: "Reminder", isInternal: false, priority: "normal", ritual: "Quiet Word", recipient: "Debtor member", preferenceCategory: "payouts", categoryConfidence: "clean" },
  "GS-47": { id: "GS-47", name: "Emergency Fund debt repaid", pillar: "group", classification: "Confirmation", isInternal: false, priority: "normal", ritual: "Instant Receipt", recipient: "Debtor member", preferenceCategory: "payouts", categoryConfidence: "clean" },
  "GS-48": { id: "GS-48", name: "Emergency Fund reserve running low", pillar: "group", classification: "Alert", isInternal: false, priority: "high", ritual: "Quiet Word", recipient: "Group leader", preferenceCategory: "group_activity", categoryConfidence: "clean" },
  "GS-49": { id: "GS-49", name: "Existing-group migration confirmation requested", pillar: "group", classification: "Confirmation", isInternal: false, priority: "normal", ritual: "Quiet Word", recipient: "Newly-linked migrated member", preferenceCategory: "group_activity", categoryConfidence: "clean" },
  "GS-50": { id: "GS-50", name: "Existing-group migration dispute resolved", pillar: "group", classification: "Confirmation", isInternal: false, priority: "normal", ritual: "Quiet Word", recipient: "Disputing member", preferenceCategory: "group_activity", categoryConfidence: "clean" },

  // ── C · Identity, Trust & Growth (IG) — no category among the 9 fits KYC/trust cleanly; security_alerts used as closest fit ──
  "IG-01": { id: "IG-01", name: "KYC submitted", pillar: "cross", classification: "Confirmation", isInternal: false, priority: "normal", ritual: "Instant Receipt", recipient: "Account holder", preferenceCategory: "account_verification", categoryConfidence: "clean" },
  "IG-02": { id: "IG-02", name: "KYC approved", pillar: "cross", classification: "Milestone", isInternal: false, priority: "high", ritual: "The Nod", recipient: "Account holder", preferenceCategory: "account_verification", categoryConfidence: "clean" },
  "IG-03": { id: "IG-03", name: "KYC rejected", pillar: "cross", classification: "Reassurance", isInternal: false, priority: "high", ritual: "Quiet Word", recipient: "Account holder", preferenceCategory: "account_verification", categoryConfidence: "clean" },
  "IG-04": { id: "IG-04", name: "Phone verified", pillar: "cross", classification: "Confirmation", isInternal: false, priority: "low", ritual: "Instant Receipt", recipient: "Account holder", preferenceCategory: "account_verification", categoryConfidence: "clean" },
  "IG-05": { id: "IG-05", name: "Account tier changed", pillar: "cross", classification: "Milestone", isInternal: false, priority: "high", ritual: "The Nod", recipient: "Account holder", preferenceCategory: "account_verification", categoryConfidence: "clean" },
  "IG-06": { id: "IG-06", name: "Identity verification completed", pillar: "cross", classification: "Confirmation", isInternal: false, priority: "normal", ritual: "Instant Receipt", recipient: "Account holder", preferenceCategory: "account_verification", categoryConfidence: "clean" },
  "IG-07": { id: "IG-07", name: "Identity documents uploaded", pillar: "cross", classification: "Confirmation", isInternal: false, priority: "low", ritual: "Instant Receipt", recipient: "Account holder", preferenceCategory: "account_verification", categoryConfidence: "clean" },
  "IG-08": { id: "IG-08", name: "Trust band change (Emerging → Known → Trusted → Respected → Elder)", pillar: "cross", classification: "Milestone", isInternal: false, priority: "normal", ritual: "The Nod", recipient: "Account holder", preferenceCategory: "account_verification", categoryConfidence: "clean" },
  "IG-09": { id: "IG-09", name: "Trust score declining (early warning)", pillar: "cross", classification: "Reassurance", isInternal: false, priority: "normal", ritual: "Encouragement", recipient: "Account holder", preferenceCategory: "account_verification", categoryConfidence: "clean" },
  "IG-10": { id: "IG-10", name: "Streak milestone (on-time contributions in a row)", pillar: "group", classification: "Milestone", isInternal: false, priority: "low", ritual: "The Nod", recipient: "Account holder", preferenceCategory: "group_contributions", categoryConfidence: "clean" },
  "IG-11": { id: "IG-11", name: "First savings circle completed", pillar: "group", classification: "Milestone", isInternal: false, priority: "normal", ritual: "Circle Closes", recipient: "Account holder", preferenceCategory: "group_activity", categoryConfidence: "clean" },

  // ── D · Safety & Reassurance (SR) ────────────────────────────────────────
  "SR-01": { id: "SR-01", name: "Fraud flag raised", pillar: "cross", classification: "Internal", isInternal: true, priority: null, ritual: null, recipient: "None — stays internal", preferenceCategory: null, categoryConfidence: null },
  "SR-02": { id: "SR-02", name: "AML case opened", pillar: "cross", classification: "Internal", isInternal: true, priority: null, ritual: null, recipient: "None — stays internal", preferenceCategory: null, categoryConfidence: null },
  "SR-03": { id: "SR-03", name: "STR auto-generated", pillar: "cross", classification: "Internal", isInternal: true, priority: null, ritual: null, recipient: "None — stays internal", preferenceCategory: null, categoryConfidence: null },
  "SR-04": { id: "SR-04", name: "Risk profile recomputed", pillar: "cross", classification: "Internal", isInternal: true, priority: null, ritual: null, recipient: "None — stays internal", preferenceCategory: null, categoryConfidence: null },
  "SR-05": { id: "SR-05", name: "Account frozen by admin", pillar: "cross", classification: "Alert", isInternal: false, priority: "critical", ritual: "Steady Hand", recipient: "Account holder", preferenceCategory: "security_alerts", categoryConfidence: "clean" },
  "SR-06": { id: "SR-06", name: "Account unfrozen by admin", pillar: "cross", classification: "Reassurance", isInternal: false, priority: "critical", ritual: "Quiet Word", recipient: "Account holder", preferenceCategory: "security_alerts", categoryConfidence: "clean" },
  "SR-07": { id: "SR-07", name: "Fraud flag resolved", pillar: "cross", classification: "Reassurance", isInternal: false, priority: "high", ritual: "Quiet Word", recipient: "Account holder", preferenceCategory: "security_alerts", categoryConfidence: "clean" },
  "SR-09": { id: "SR-09", name: "New-device login confirmation", pillar: "cross", classification: "Reassurance", isInternal: false, priority: "critical", ritual: "Steady Hand", recipient: "Account holder", preferenceCategory: "security_alerts", categoryConfidence: "clean" },
  "SR-10": { id: "SR-10", name: "Security setup incomplete reminder", pillar: "cross", classification: "Reminder", isInternal: false, priority: "low", ritual: "Gentle Nudge", recipient: "Account holder", preferenceCategory: "security_alerts", categoryConfidence: "clean" },
  "SR-11": { id: "SR-11", name: "Device registered", pillar: "cross", classification: "Alert", isInternal: false, priority: "high", ritual: "Steady Hand", recipient: "Account holder", preferenceCategory: "security_alerts", categoryConfidence: "clean" },
  "SR-12": { id: "SR-12", name: "Device removed", pillar: "cross", classification: "Alert", isInternal: false, priority: "critical", ritual: "Steady Hand", recipient: "Account holder", preferenceCategory: "security_alerts", categoryConfidence: "clean" },
  "SR-13": { id: "SR-13", name: "PIN changed", pillar: "cross", classification: "Alert", isInternal: false, priority: "critical", ritual: "Steady Hand", recipient: "Account holder", preferenceCategory: "security_alerts", categoryConfidence: "clean" },
  "SR-14": { id: "SR-14", name: "Password changed", pillar: "cross", classification: "Alert", isInternal: false, priority: "critical", ritual: "Steady Hand", recipient: "Account holder", preferenceCategory: "security_alerts", categoryConfidence: "clean" },
  "SR-15": { id: "SR-15", name: "Biometric setting changed", pillar: "cross", classification: "Confirmation", isInternal: false, priority: "normal", ritual: "Instant Receipt", recipient: "Account holder", preferenceCategory: "security_alerts", categoryConfidence: "clean" },
  "SR-16": { id: "SR-16", name: "Login from new location", pillar: "cross", classification: "Reassurance", isInternal: false, priority: "critical", ritual: "Steady Hand", recipient: "Account holder", preferenceCategory: "security_alerts", categoryConfidence: "clean" },
  "SR-17": { id: "SR-17", name: "Re-authentication required", pillar: "cross", classification: "Alert", isInternal: false, priority: "low", ritual: "Steady Hand", recipient: "Account holder", preferenceCategory: "security_alerts", categoryConfidence: "clean" },
  "SR-18": { id: "SR-18", name: "Account temporarily restricted (pending review)", pillar: "cross", classification: "Alert", isInternal: false, priority: "critical", ritual: "Steady Hand + Open Hand", recipient: "Account holder", preferenceCategory: "security_alerts", categoryConfidence: "clean" },
  "SR-19": { id: "SR-19", name: "Additional verification required", pillar: "cross", classification: "Alert", isInternal: false, priority: "critical", ritual: "Open Hand + Steady Hand", recipient: "Account holder", preferenceCategory: "security_alerts", categoryConfidence: "clean" },
  // SR-20/21/22/23 — AI Operational Layer V1, Phase 1 (Security
  // Instrumentation). Deliberately Internal, same reasoning as MM-20/MM-21:
  // a failed login/OTP attempt or a completed email/phone change should not
  // itself generate a new user-facing push (a real product decision, not
  // bundled into this instrumentation pass — email/phone change COULD
  // become a real SR-style reassurance notification later, mirroring
  // SR-13's own "PIN changed" precedent, but that's a separate, explicit
  // decision for whoever owns the notification voice/ritual work next).
  // These exist purely so the AI Security Intelligence domain has a real,
  // sourced, timestamped signal to read and correlate — see auth.ts's real
  // emitEvent() call sites for exactly when each fires and why.
  "SR-20": { id: "SR-20", name: "Failed login attempt", pillar: "cross", classification: "Internal", isInternal: true, priority: null, ritual: null, recipient: "None — stays internal", preferenceCategory: null, categoryConfidence: null },
  "SR-21": { id: "SR-21", name: "OTP verification failed", pillar: "cross", classification: "Internal", isInternal: true, priority: null, ritual: null, recipient: "None — stays internal", preferenceCategory: null, categoryConfidence: null },
  "SR-22": { id: "SR-22", name: "Email address changed", pillar: "cross", classification: "Internal", isInternal: true, priority: null, ritual: null, recipient: "None — stays internal", preferenceCategory: null, categoryConfidence: null },
  // SR-23 became customer-facing and SR-24 was added on 2026-11-08 by explicit founder decision (account-level PIN and verified phone change: "notify customers of PIN lockouts and
  // phone-number changes"). Both are security alerts to the account holder, like SR-13.
  "SR-23": { id: "SR-23", name: "Phone number changed", pillar: "cross", classification: "Alert", isInternal: false, priority: "critical", ritual: "Steady Hand", recipient: "Account holder", preferenceCategory: "security_alerts", categoryConfidence: "clean" },
  "SR-24": { id: "SR-24", name: "PIN locked after wrong attempts", pillar: "cross", classification: "Alert", isInternal: false, priority: "critical", ritual: "Steady Hand", recipient: "Account holder", preferenceCategory: "security_alerts", categoryConfidence: "clean" },

  // SR-25..28 — Transaction PIN (the 4-digit payment PIN, separate from the Login PIN): created / changed / reset / locked. Customer-facing security alerts to the account holder, added by explicit
  // founder decision on 2026-11-09 (Two-PIN Security phase, decision 5). Payloads never contain any PIN or authentication material.
  "SR-25": { id: "SR-25", name: "Transaction PIN created", pillar: "cross", classification: "Confirmation", isInternal: false, priority: "high", ritual: "Steady Hand", recipient: "Account holder", preferenceCategory: "security_alerts", categoryConfidence: "clean" },
  "SR-26": { id: "SR-26", name: "Transaction PIN changed", pillar: "cross", classification: "Alert", isInternal: false, priority: "critical", ritual: "Steady Hand", recipient: "Account holder", preferenceCategory: "security_alerts", categoryConfidence: "clean" },
  "SR-27": { id: "SR-27", name: "Transaction PIN reset", pillar: "cross", classification: "Alert", isInternal: false, priority: "critical", ritual: "Steady Hand", recipient: "Account holder", preferenceCategory: "security_alerts", categoryConfidence: "clean" },
  "SR-28": { id: "SR-28", name: "Transaction PIN locked after wrong attempts", pillar: "cross", classification: "Alert", isInternal: false, priority: "critical", ritual: "Steady Hand", recipient: "Account holder", preferenceCategory: "security_alerts", categoryConfidence: "clean" },

  // ── E · Support & Care (SC) — no "support" toggle exists among the 9; forced fit ──
  "SC-01": { id: "SC-01", name: "Support ticket created", pillar: "cross", classification: "Confirmation", isInternal: false, priority: "normal", ritual: "Instant Receipt", recipient: "Ticket owner", preferenceCategory: "support_updates", categoryConfidence: "clean" },
  "SC-02": { id: "SC-02", name: "Agent replied to ticket", pillar: "cross", classification: "Alert", isInternal: false, priority: "high", ritual: "Instant Receipt", recipient: "Ticket owner", preferenceCategory: "support_updates", categoryConfidence: "clean" },
  "SC-03": { id: "SC-03", name: "User replied, ticket reopens", pillar: "cross", classification: "Internal", isInternal: true, priority: null, ritual: null, recipient: "Assigned agent (staff)", preferenceCategory: null, categoryConfidence: null },
  "SC-04": { id: "SC-04", name: "Ticket status updated", pillar: "cross", classification: "Confirmation", isInternal: false, priority: "normal", ritual: "Instant Receipt", recipient: "Ticket owner", preferenceCategory: "support_updates", categoryConfidence: "clean" },
  "SC-05": { id: "SC-05", name: "Ticket resolved", pillar: "cross", classification: "Relationship", isInternal: false, priority: "normal", ritual: "Thank You", recipient: "Ticket owner", preferenceCategory: "support_updates", categoryConfidence: "clean" },
  "SC-06": { id: "SC-06", name: "Ticket assigned to agent", pillar: "cross", classification: "Internal", isInternal: true, priority: null, ritual: null, recipient: "Assigned agent (staff)", preferenceCategory: null, categoryConfidence: null },
  "SC-07": { id: "SC-07", name: "Ticket escalated", pillar: "cross", classification: "Internal", isInternal: true, priority: null, ritual: null, recipient: "Escalated agent (staff)", preferenceCategory: null, categoryConfidence: null },
  "SC-08": { id: "SC-08", name: "SLA at-risk / breached", pillar: "cross", classification: "Internal", isInternal: true, priority: null, ritual: null, recipient: "Ops / support lead (staff)", preferenceCategory: null, categoryConfidence: null },
  "SC-09": { id: "SC-09", name: "Ticket taking longer than expected", pillar: "cross", classification: "Reassurance", isInternal: false, priority: "normal", ritual: "Quiet Word", recipient: "Ticket owner", preferenceCategory: "support_updates", categoryConfidence: "clean" },

  // ── F · Reliability & Trust — system-level (RT) — no broadcast/system toggle exists; forced fit ──
  "RT-01": { id: "RT-01", name: "Platform status changed", pillar: "cross", classification: "System", isInternal: false, priority: "critical", ritual: "Village Update", recipient: "All active users", preferenceCategory: "promotions", categoryConfidence: "uncertain" },
  "RT-02": { id: "RT-02", name: "Proactive incident/outage notice", pillar: "cross", classification: "System", isInternal: false, priority: "high", ritual: "Village Update", recipient: "All active users", preferenceCategory: "promotions", categoryConfidence: "uncertain" },
  "RT-03": { id: "RT-03", name: "Reconciliation critical mismatch", pillar: "cross", classification: "Internal", isInternal: true, priority: null, ritual: null, recipient: "None — stays internal", preferenceCategory: null, categoryConfidence: null },
  "RT-04": { id: "RT-04", name: "Settlement dispute detected", pillar: "money", classification: "Internal", isInternal: true, priority: null, ritual: null, recipient: "None — stays internal", preferenceCategory: null, categoryConfidence: null },
  "RT-05": { id: "RT-05", name: "Treasury liquidity critical/stressed", pillar: "cross", classification: "Internal", isInternal: true, priority: null, ritual: null, recipient: "None — stays internal", preferenceCategory: null, categoryConfidence: null },
  "RT-06": { id: "RT-06", name: "Scheduler job failure", pillar: "cross", classification: "Internal", isInternal: true, priority: null, ritual: null, recipient: "None — stays internal", preferenceCategory: null, categoryConfidence: null },
  // RT-07/RT-08 — pre-AI critical-gap Task 1 (docs/AI_OPERATIONAL_LAYER_PRE_AI_TASKS.md).
  // Deliberately NEW ids, not RT-03/RT-05 above, even though those two are
  // already named "Reconciliation critical mismatch" / "Treasury liquidity
  // critical/stressed" — near-identical meaning to what this pass needs.
  // Left untouched on purpose: whether their Internal classification is a
  // deliberate permanent design decision (the original spec choosing these
  // should never reach a human) or simply an unfinished placeholder can't be
  // verified from the code alone, and flipping a frozen registry entry's
  // classification is exactly the kind of "repurpose dormant infrastructure"
  // risk this task was explicitly told to avoid for the similarly-dormant
  // MM-21. A fresh, additive, non-colliding pair of ids is the conservative,
  // reversible choice — worth a deliberate human decision later on whether
  // RT-03/RT-05 should eventually be activated instead of these.
  //
  // Recipient is every active admin_users row (opsAlerts.ts's
  // alertOpsAdmins()), not an end user — the one deliberate exception to
  // this file's otherwise-consumer-facing recipient list. "Alert"
  // classification (not "System", unlike RT-01/02) since these require real
  // investigation, matching the same classification MM-08/MM-13 (critical
  // manual-review holds) already use for urgent, actionable items.
  "RT-07": { id: "RT-07", name: "Reconciliation critical finding", pillar: "cross", classification: "Alert", isInternal: false, priority: "critical", ritual: "Open Hand", recipient: "Ops/Admin (all active admin_users)", preferenceCategory: "system_alerts", categoryConfidence: "clean" },
  "RT-08": { id: "RT-08", name: "Treasury liquidity critical", pillar: "cross", classification: "Alert", isInternal: false, priority: "critical", ritual: "Open Hand", recipient: "Ops/Admin (all active admin_users)", preferenceCategory: "system_alerts", categoryConfidence: "clean" },

  // RT-09 — an essential scheduled job (ledger invariants, reconciliation,
  // treasury snapshot, payouts, stranded-transaction recovery, ...) failed.
  // RT-06 above is the Internal record of any job failure; this is the
  // human-facing alert for the money-critical subset, throttled by
  // jobAlerting.ts. Same Ops/Admin fan-out as RT-07/RT-08.
  "RT-09": { id: "RT-09", name: "Essential scheduled job failed", pillar: "cross", classification: "Alert", isInternal: false, priority: "critical", ritual: "Open Hand", recipient: "Ops/Admin (all active admin_users)", preferenceCategory: "system_alerts", categoryConfidence: "clean" },

  // AI-01/02/03 — AI Operational Layer V1, Phase 2 (architecture doc Section
  // 7). The AI layer's own lifecycle events, fired by aiEscalation.ts —
  // never by a domain orchestration module directly, same separation as
  // opsAlerts.ts/RT-07/RT-08 above. AI-01 (finding created) and AI-03
  // (analysis failed) are Internal — a routine or low-severity finding, or
  // an investigation that itself failed, is not something a human needs
  // pushed to them; it's still fully visible in the Operational Dashboard's
  // AI Findings queue regardless of whether it ever reached a notification
  // channel. AI-02 (finding critical) is the one non-Internal entry — it is
  // what alertOpsAdmins() fans out through, mirroring RT-07/RT-08 exactly,
  // when and only when a validated finding's own severity is "critical".
  "AI-01": { id: "AI-01", name: "AI finding created", pillar: "cross", classification: "Internal", isInternal: true, priority: null, ritual: null, recipient: "None — stays internal", preferenceCategory: null, categoryConfidence: null },
  "AI-02": { id: "AI-02", name: "AI finding — critical severity", pillar: "cross", classification: "Alert", isInternal: false, priority: "critical", ritual: "Open Hand", recipient: "Ops/Admin (all active admin_users)", preferenceCategory: "system_alerts", categoryConfidence: "clean" },
  "AI-03": { id: "AI-03", name: "AI investigation analysis failed", pillar: "cross", classification: "Internal", isInternal: true, priority: null, ritual: null, recipient: "None — stays internal", preferenceCategory: null, categoryConfidence: null },

  // ── G · Relationship & Lifecycle (RL) ────────────────────────────────────
  "RL-01": { id: "RL-01", name: "Welcome message after registration", pillar: "cross", classification: "Relationship", isInternal: false, priority: "normal", ritual: "Handshake", recipient: "New account holder", preferenceCategory: "promotions", categoryConfidence: "uncertain" },
  "RL-02": { id: "RL-02", name: "KYC-incomplete gentle reminder", pillar: "cross", classification: "Reminder", isInternal: false, priority: "low", ritual: "Gentle Nudge", recipient: "Account holder", preferenceCategory: "account_verification", categoryConfidence: "clean" },
  "RL-03": { id: "RL-03", name: "Dormant account re-engagement", pillar: "cross", classification: "Relationship", isInternal: false, priority: "low", ritual: "Gentle Nudge + Thank You", recipient: "Account holder", preferenceCategory: "promotions", categoryConfidence: "clean" },
  "RL-04": { id: "RL-04", name: "Membership milestone reached", pillar: "cross", classification: "Relationship", isInternal: false, priority: "low", ritual: "Milestone Marker", recipient: "Account holder", preferenceCategory: "promotions", categoryConfidence: "clean" },
  "RL-05": { id: "RL-05", name: "Eligible for Emergency Fund (proactive)", pillar: "group", classification: "Proactive", isInternal: false, priority: "low", ritual: "Gentle Nudge", recipient: "Account holder", preferenceCategory: "group_activity", categoryConfidence: "clean" },
  "RL-06": { id: "RL-06", name: "Emergency Fund request under review", pillar: "group", classification: "Reassurance", isInternal: false, priority: "normal", ritual: "Quiet Word", recipient: "Requesting member", preferenceCategory: "group_activity", categoryConfidence: "clean" },
  "RL-07": { id: "RL-07", name: "Referral milestone achieved", pillar: "cross", classification: "Milestone", isInternal: false, priority: "normal", ritual: "Thank You + The Nod", recipient: "Referrer", preferenceCategory: "promotions", categoryConfidence: "clean" },
  "RL-10": { id: "RL-10", name: "New feature announcement", pillar: "cross", classification: "System", isInternal: false, priority: "low", ritual: "Village Update", recipient: "All active users", preferenceCategory: "promotions", categoryConfidence: "clean" },
  "RL-11": { id: "RL-11", name: "Policy / terms update notice", pillar: "cross", classification: "System", isInternal: false, priority: "low", ritual: "Village Update", recipient: "All active users", preferenceCategory: "promotions", categoryConfidence: "uncertain" },
  "RL-12": { id: "RL-12", name: "Birthday celebration", pillar: "cross", classification: "Relationship", isInternal: false, priority: "low", ritual: "Milestone Marker (reuses RL-04's ritual)", recipient: "Account holder", preferenceCategory: "promotions", categoryConfidence: "clean" },

  // ── H · Savings Goals, Rewards & Referrals (RW) ──────────────────────────
  "RW-01": { id: "RW-01", name: "Personal savings goal progress milestone", pillar: "money", classification: "Milestone", isInternal: false, priority: "low", ritual: "The Nod", recipient: "Account holder", preferenceCategory: "monthly_statements", categoryConfidence: "uncertain" },
  "RW-02": { id: "RW-02", name: "Personal savings goal completed", pillar: "money", classification: "Milestone", isInternal: false, priority: "normal", ritual: "Circle Closes", recipient: "Account holder", preferenceCategory: "monthly_statements", categoryConfidence: "uncertain" },
  "RW-03": { id: "RW-03", name: "First savings goal created", pillar: "money", classification: "Milestone", isInternal: false, priority: "normal", ritual: "The Nod", recipient: "Account holder (first-time)", preferenceCategory: "monthly_statements", categoryConfidence: "uncertain" },
  "RW-04": { id: "RW-04", name: "Invitation sent", pillar: "cross", classification: "Social", isInternal: false, priority: "low", ritual: "Handshake", recipient: "Inviter", preferenceCategory: "promotions", categoryConfidence: "clean" },
  "RW-05": { id: "RW-05", name: "Referral reward earned", pillar: "cross", classification: "Milestone", isInternal: false, priority: "high", ritual: "Thank You + The Nod", recipient: "Referrer", preferenceCategory: "promotions", categoryConfidence: "clean" },
  "RW-06": { id: "RW-06", name: "Cashback earned", pillar: "money", classification: "Confirmation", isInternal: false, priority: "normal", ritual: "Instant Receipt", recipient: "Account holder", preferenceCategory: "promotions", categoryConfidence: "clean" },
  "RW-07": { id: "RW-07", name: "Reward earned", pillar: "cross", classification: "Milestone", isInternal: false, priority: "normal", ritual: "The Nod", recipient: "Account holder", preferenceCategory: "promotions", categoryConfidence: "clean" },
};

// ── Lookup helpers ──────────────────────────────────────────────────────────

export function getEventDefinition(eventId: string): CanonicalEventDefinition | undefined {
  return EVENT_REGISTRY[eventId];
}

export function isInternalEvent(eventId: string): boolean {
  return EVENT_REGISTRY[eventId]?.isInternal ?? false;
}

// Sanity check, run at import time in dev/test — catches a typo'd ID or a
// count drift immediately rather than at first runtime lookup failure.
//
// 145, not the original 131: GS-43 (Group Savings milestone/badge earned)
// was added during the Group Savings production-readiness pass, GS-44
// through GS-48 (Emergency Fund debt created/covered-default/reminder/
// repaid/reserve-low) were added for Emergency Fund Debt Attribution &
// Recovery, GS-49/50 (migration confirmation requested / dispute resolved)
// were added for Existing-Group Migration, RT-07/RT-08 (reconciliation
// critical finding / treasury liquidity critical) were added for pre-AI
// critical-gap Task 1, and SR-20 through SR-23 (failed login / OTP failed /
// email changed / phone changed) were added for AI Operational Layer V1
// Phase 1 (Security Instrumentation), and AI-01 through AI-03 (finding
// created / finding critical / analysis failed) were added for AI
// Operational Layer V1 Phase 2 — each a real new product feature that
// genuinely needs its own canonical event, per CLAUDE.md §17's change
// policy ("implementing a new product feature that explicitly depends on
// it" is a valid reason to touch frozen work). Not a redesign of the
// existing 131. Migration activation itself deliberately reuses the
// existing "group_activated" (GS-03) event rather than adding a third —
// see docs/MIGRATION_IMPLEMENTATION_PLAN.md Phase 6.
const REGISTERED_COUNT = Object.keys(EVENT_REGISTRY).length;
if (REGISTERED_COUNT !== 154) {
  throw new Error(
    `EVENT_REGISTRY has ${REGISTERED_COUNT} events, expected 154 (131 frozen + GS-43 + GS-44..48 + GS-49/50 + RT-07/RT-08/RT-09 + SR-20..24 + SR-25..28 + AI-01..03). ` +
    `Check for a typo'd key or a missing/duplicate entry.`
  );
}
