// ── Notification & Relationship Platform — Section 7: Voice & Copy ──────────
//
// Notification copy templates for all 117 user-facing events (131 total − 14
// permanently Internal, which never generate copy per Section 9 Rule 1).
// Transcribed verbatim from the frozen spec. This is Stage 9 (Template
// Rendering) of the Decision Flow — a separate concern from eventRegistry.ts
// (Stage 2, Canonical Event lookup), consistent with that file's own scoping
// note.
//
// {braces} are template variables, interpolated at send time by the Decision
// Engine — never hardcoded one-off strings. `variables` lists them explicitly
// per template so the renderer can validate all required values are present
// before sending (Section 11 P0 gap: "fallback copy for missing/malformed
// template variables" — the renderer, not this file, owns that fallback).

export type NotificationTemplate = {
  copy:       string;
  variables:  string[];
};

export const NOTIFICATION_TEMPLATES: Record<string, NotificationTemplate> = {
  // ── A · Money Movement (MM) ──────────────────────────────────────────────
  "MM-01": { copy: "₦{amount} just landed in your wallet — ready when you are.", variables: ["amount"] },
  "MM-02": { copy: "That ₦{amount} deposit didn’t quite land — try again, and if it happens twice, we’ll dig in with you.", variables: ["amount"] },
  "MM-03": { copy: "₦{amount} sent to {recipient_name} — all done.", variables: ["amount", "recipient_name"] },
  "MM-04": { copy: "{sender_name} just sent you ₦{amount}. It’s already in your wallet.", variables: ["sender_name", "amount"] },
  "MM-05": { copy: "That transfer didn’t quite make it — your balance is ₦{balance}, short by ₦{shortfall}. Top up and it’ll go right through.", variables: ["balance", "shortfall"] },
  "MM-06": { copy: "₦{amount} is on its way to your bank account.", variables: ["amount"] },
  "MM-07": { copy: "Your ₦{amount} withdrawal didn’t complete, so we’ve put it straight back in your wallet.", variables: ["amount"] },
  "MM-08": { copy: "Your ₦{amount} withdrawal is taking longer than usual. Our team is already on it — you’ll hear from us within the hour.", variables: ["amount"] },
  "MM-09": { copy: "₦{amount} airtime sent to {phone_number} — all done.", variables: ["amount", "phone_number"] },
  "MM-10": { copy: "Your {data_plan} data bundle is active on {phone_number}.", variables: ["data_plan", "phone_number"] },
  "MM-11": { copy: "₦{amount} paid to {biller_name} — sorted.", variables: ["amount", "biller_name"] },
  "MM-12": { copy: "Your {biller_name} payment didn’t complete, so your ₦{amount} is back in your wallet.", variables: ["biller_name", "amount"] },
  "MM-13": { copy: "Your {biller_name} payment is taking a little longer. We’re on it, and your money is safe.", variables: ["biller_name"] },
  "MM-14": { copy: "Your balance is ₦{balance} — your next contribution of ₦{amount} is due {date}. Top up whenever works for you.", variables: ["balance", "amount", "date"] },
  "MM-15": { copy: "That’s your first move on CHiUBA — ₦{amount}, done cleanly.", variables: ["amount"] },
  "MM-16": { copy: "₦{amount} just came in — your biggest deposit yet.", variables: ["amount"] },
  "MM-17": { copy: "Your data usually runs low around this time — a quick top-up now means no interruptions later.", variables: [] },
  "MM-18": { copy: "Your {month} at a glance: ₦{total_in} in, ₦{total_out} out, ₦{net} saved — steady work.", variables: ["month", "total_in", "total_out", "net"] },
  "MM-19": { copy: "We found an issue with a recent transaction and put your ₦{amount} back in your wallet — no action needed from you.", variables: ["amount"] },
  "MM-22": { copy: "Your ₦{amount} transaction is still processing — longer than usual, but it’s tracked and safe. We’ll update you shortly.", variables: ["amount"] },
  "MM-23": { copy: "We’re looking into the {transaction_description} charge you flagged — we’ll keep you posted as it moves.", variables: ["transaction_description"] },
  "MM-24": { copy: "That charge you flagged is resolved — ₦{amount} is back in your wallet. Thank you for bearing with us.", variables: ["amount"] },
  "MM-25": { copy: "Your scheduled ₦{amount} payment to {biller_name} went through, right on time.", variables: ["amount", "biller_name"] },
  "MM-26": { copy: "Your scheduled ₦{amount} payment to {biller_name} didn’t quite make it — top up and we’ll retry it for you.", variables: ["amount", "biller_name"] },
  "MM-27": { copy: "Your {biller_name} payment of ₦{amount} didn’t go through. Nothing left your wallet — try again whenever you’re ready.", variables: ["biller_name", "amount"] },
  "MM-28": { copy: "That’s your first transfer on CHiUBA — ₦{amount} to {recipient_name}, sent cleanly.", variables: ["amount", "recipient_name"] },

  // ── B · Group Savings & Belonging (GS) ───────────────────────────────────
  "GS-01": { copy: "{group_name} is live — you built this. Invite your circle to join.", variables: ["group_name"] },
  "GS-02": { copy: "You’re in {group_name}. Welcome to the circle.", variables: ["group_name"] },
  "GS-03": { copy: "{group_name} is officially active — every member is in, and the first cycle starts {date}.", variables: ["group_name", "date"] },
  "GS-04": { copy: "You paid into {group_name} ahead of schedule — ₦{amount}, already logged.", variables: ["group_name", "amount"] },
  "GS-05": { copy: "Your ₦{amount} contribution to {group_name} is in, right on schedule.", variables: ["amount", "group_name"] },
  "GS-06": { copy: "Your ₦{amount} contribution to {group_name} came in a little later than usual — it’s in, and you’re covered.", variables: ["amount", "group_name"] },
  "GS-07": { copy: "You’ve got a make-up window for {group_name}’s last cycle — contribute by {date} to stay on track.", variables: ["group_name", "date"] },
  "GS-08": { copy: "You’re caught up on {group_name} — ₦{amount} in, right back on track.", variables: ["group_name", "amount"] },
  "GS-09": { copy: "Your ₦{amount} contribution to {group_name} didn’t quite make it — try again before {date} and you’ll stay right on schedule.", variables: ["amount", "group_name", "date"] },
  "GS-10": { copy: "Your payout request for {group_name} is in — ₦{amount}, on its way to being processed.", variables: ["group_name", "amount"] },
  "GS-11": { copy: "Your payout from {group_name} just landed — ₦{amount}. Thank you for seeing the cycle through.", variables: ["group_name", "amount"] },
  "GS-12": { copy: "Your {group_name} payout of ₦{amount} didn’t quite go through — we’re already retrying, and you’ll hear from us shortly.", variables: ["group_name", "amount"] },
  "GS-13": { copy: "{group_name}’s payout is on hold: {shortfall_note}. It goes out automatically once the pool is fully funded — we’ll let you know the moment it’s ready.", variables: ["group_name", "shortfall_note"] },
  "GS-14": { copy: "{group_name} could use your attention — a few contributions have slipped. A quick check-in with the group could help.", variables: ["group_name"] },
  "GS-15": { copy: "{member_name} has left {group_name}. The group continues as planned.", variables: ["member_name", "group_name"] },
  "GS-16": { copy: "{group_name} has officially closed. Here’s a summary of everything the group achieved together.", variables: ["group_name"] },
  "GS-17": { copy: "{group_name} has been paused for review — nothing is lost, and you can reach support anytime for an update.", variables: ["group_name"] },
  "GS-18": { copy: "{group_name} is active again — everything is exactly as you left it.", variables: ["group_name"] },
  "GS-19": { copy: "We’ve got your Emergency Fund request for {group_name} — reviewing it now, and we’ll move quickly.", variables: ["group_name"] },
  "GS-20": { copy: "Your Emergency Fund request is approved — ₦{amount} is on its way. We’re glad we could help.", variables: ["amount"] },
  "GS-21": { copy: "Your Emergency Fund request wasn’t approved this time. Here’s why, and what you can try next.", variables: [] },
  "GS-22": { copy: "₦{amount} from your Emergency Fund request is now in your wallet.", variables: ["amount"] },
  "GS-23": { copy: "Your Emergency Fund payout of ₦{amount} is on its way.", variables: ["amount"] },
  "GS-24": { copy: "We had to reverse your Emergency Fund credit of ₦{amount}, because {reason}. We’re sorry for the disruption — here’s exactly what changed.", variables: ["amount", "reason"] },
  "GS-25": { copy: "{inviter_name} invited you to join {group_name}. Take a look.", variables: ["inviter_name", "group_name"] },
  "GS-26": { copy: "{group_name} starts {date} — your first contribution of ₦{amount} is due then.", variables: ["group_name", "date", "amount"] },
  "GS-27": { copy: "Your turn in {group_name} is coming up in {days} days — ₦{amount} heading your way.", variables: ["group_name", "days", "amount"] },
  "GS-28": { copy: "{member_name} just contributed to {group_name}. The circle keeps moving.", variables: ["member_name", "group_name"] },
  "GS-29": { copy: "{group_name} hit its target this cycle — every member contributed, right on time.", variables: ["group_name"] },
  "GS-30": { copy: "{group_name} just completed its full circle. From the first contribution to the last payout, everyone came through.", variables: ["group_name"] },
  "GS-31": { copy: "{member_name} just joined {group_name}. Welcome them in.", variables: ["member_name", "group_name"] },
  "GS-32": { copy: "{new_leader_name} is now leading {group_name}. The group continues, steady as ever.", variables: ["new_leader_name", "group_name"] },
  "GS-33": { copy: "It’s been {years} since {group_name} started. Look how far you’ve all come.", variables: ["years", "group_name"] },
  "GS-34": { copy: "There’s still time to catch up on {group_name} — every cycle has room to recover.", variables: ["group_name"] },
  "GS-35": { copy: "Your {group_name} contribution of ₦{amount} is due {date}. Plenty of time yet.", variables: ["group_name", "amount", "date"] },
  "GS-36": { copy: "Your {group_name} contribution is a few days overdue — you’ve still got until {date} to catch up.", variables: ["group_name", "date"] },
  "GS-37": { copy: "You’ve got a short grace period on your {group_name} contribution — just make sure it’s in by {date}.", variables: ["group_name", "date"] },
  "GS-38": { copy: "Your {group_name} payout is taking a bit longer than expected. Expect it by {date} — nothing has been lost.", variables: ["group_name", "date"] },
  "GS-39": { copy: "Your request to join {group_name} is with the group leader for approval.", variables: ["group_name"] },
  "GS-40": { copy: "Your request to join {group_name} was {decision}. {follow_up}", variables: ["group_name", "decision", "follow_up"] },
  "GS-41": { copy: "That’s your first contribution to {group_name} — ₦{amount}, logged. You’re officially in the cycle.", variables: ["group_name", "amount"] },
  "GS-42": { copy: "Your first payout just landed — ₦{amount}. Thank you for trusting the circle enough to see it through.", variables: ["amount"] },
  "GS-43": { copy: "New badge in {group_name}: {milestone}. Keep it up.", variables: ["group_name", "milestone"] },
  "GS-44": { copy: "Your group's Emergency Fund covered your missed contribution of ₦{amount} this cycle. You now owe ₦{amount} back to the group — it'll come out of a future payout automatically, or you can settle it early anytime.", variables: ["amount"] },
  "GS-45": { copy: "{group_name}'s Emergency Fund covered {count} missed contribution(s) this cycle, totaling ₦{amount}. Those members now owe the fund back.", variables: ["group_name", "count", "amount"] },
  "GS-46": { copy: "You still owe ₦{amount} to the Emergency Fund. It'll be deducted from your next payout automatically — or settle it early from the Emergency Fund screen.", variables: ["amount"] },
  "GS-47": { copy: "You've fully repaid your ₦{amount} Emergency Fund balance in {group_name}. Thank you for looking out for your group.", variables: ["amount", "group_name"] },
  "GS-48": { copy: "{group_name}'s Emergency Fund reserve is running low relative to what members currently owe it. Keep an eye on upcoming cycles.", variables: ["group_name"] },
  "GS-49": { copy: "{group_name} is moving to CHiUBA. Open the app to review your details and confirm they're correct.", variables: ["group_name"] },
  "GS-50": { copy: "Your question about {group_name}'s move to CHiUBA has been reviewed — open the app to see what's next.", variables: ["group_name"] },

  // ── C · Identity, Trust & Growth (IG) ────────────────────────────────────
  "IG-01": { copy: "Your verification details are in — we’re reviewing them now.", variables: [] },
  "IG-02": { copy: "You’re verified — your account is now {tier}, with higher limits unlocked.", variables: ["tier"] },
  "IG-03": { copy: "We couldn’t verify your details this time — {reason}. Fix that and resubmit whenever you’re ready.", variables: ["reason"] },
  "IG-04": { copy: "Your phone number is confirmed.", variables: [] },
  "IG-05": { copy: "Your account tier just changed to {tier} — new limits are live now.", variables: ["tier"] },
  "IG-06": { copy: "Your identity check is complete — everything matches.", variables: [] },
  "IG-07": { copy: "Your documents are safely on file.", variables: [] },
  "IG-08": { copy: "Your trust standing just moved to {band} — your history here is paying off.", variables: ["band"] },
  "IG-09": { copy: "A few things to tidy up to keep your standing strong — small, steady contributions do the most.", variables: [] },
  "IG-10": { copy: "{count} on-time contributions in a row — that’s a real streak.", variables: ["count"] },
  "IG-11": { copy: "You just completed your first full savings circle on CHiUBA. That’s proof this works for you.", variables: [] },

  // ── D · Safety & Reassurance (SR) ────────────────────────────────────────
  "SR-05": { copy: "We’ve paused your account for review. Your money is safe, and you can reach us anytime to ask about it.", variables: [] },
  "SR-06": { copy: "Your account is active again — everything is exactly as you left it.", variables: [] },
  "SR-07": { copy: "We double-checked a recent flag on your account — everything’s clear, no action needed.", variables: [] },
  "SR-09": { copy: "Your account was just accessed from a new device. All good if that was you — reach us if it wasn’t.", variables: [] },
  "SR-10": { copy: "Adding a PIN or fingerprint takes a minute and makes your account harder to access without you.", variables: [] },
  "SR-11": { copy: "A new device was just added to your account. Review or remove it anytime in Security settings.", variables: [] },
  "SR-12": { copy: "A device was removed from your account. Check Security settings if that wasn’t you.", variables: [] },
  "SR-13": { copy: "Your PIN just changed. If this wasn’t you, reach us immediately.", variables: [] },
  "SR-14": { copy: "Your password just changed. If this wasn’t you, reach us immediately.", variables: [] },
  "SR-15": { copy: "Fingerprint login is now {status} on your account.", variables: ["status"] },
  "SR-16": { copy: "There’s a new sign-in to your account from {location} — all good if that was you, reach us anytime if it wasn’t.", variables: ["location"] },
  "SR-17": { copy: "For your safety, please sign in again to continue.", variables: [] },
  "SR-18": { copy: "We’ve put a pause on your account while we double-check something. This isn’t permanent — reach us and we’ll walk you through it.", variables: [] },
  "SR-23": { copy: "Your phone number on Chiuba was just changed. If this wasn’t you, reach us immediately.", variables: [] },
  "SR-25": { copy: "Your Transaction PIN is set. You’ll use it to approve payments. If this wasn’t you, reach us immediately.", variables: [] },
  "SR-26": { copy: "Your Transaction PIN was just changed. If this wasn’t you, reach us immediately.", variables: [] },
  "SR-27": { copy: "Your Transaction PIN was just reset. If this wasn’t you, reach us immediately.", variables: [] },
  "SR-28": { copy: "The wrong Transaction PIN was entered several times, so we’ve paused payment approvals for a little while. If this wasn’t you, reach us immediately.", variables: [] },
  "SR-24": { copy: "The wrong PIN was entered several times, so we’ve paused PIN attempts for a little while. If this wasn’t you, reach us immediately.", variables: [] },
  "SR-19": { copy: "We need one more quick check to keep your account secure. It only takes a minute, and nothing is wrong.", variables: [] },

  // ── E · Support & Care (SC) ───────────────────────────────────────────────
  "SC-01": { copy: "Your support request is logged — reference #{ticket_id}. We typically respond within a few hours.", variables: ["ticket_id"] },
  "SC-02": { copy: "{agent_name} just replied to your support ticket #{ticket_id}.", variables: ["agent_name", "ticket_id"] },
  "SC-04": { copy: "Your ticket #{ticket_id} is now {status}.", variables: ["ticket_id", "status"] },
  "SC-05": { copy: "Your ticket #{ticket_id} is resolved. Thank you for your patience while we sorted it out.", variables: ["ticket_id"] },
  "SC-09": { copy: "Your ticket #{ticket_id} is taking a bit longer than usual — you haven’t been forgotten. Expect an update by {date}.", variables: ["ticket_id", "date"] },

  // ── F · Reliability & Trust — system-level (RT) ──────────────────────────
  "RT-01": { copy: "CHiUBA is undergoing scheduled maintenance until {time}. Some features may be temporarily unavailable.", variables: ["time"] },
  "RT-02": { copy: "We’re aware of an issue affecting {feature} and are working on it. We’ll update everyone once it’s resolved.", variables: ["feature"] },
  // RT-07/RT-08 — Ops/Admin alerts, not consumer copy. Plain and factual
  // rather than the warm consumer voice the rest of this file uses (Section
  // 7's own scope), since the recipient is an operator investigating a
  // real finding, not a customer being reassured. (Not RT-03/RT-05 — see
  // eventRegistry.ts's comment on why those pre-existing, near-identically-
  // named Internal entries were deliberately left untouched.)
  "RT-07": { copy: "Reconciliation run {run_id} found {critical_count} critical mismatch(es) — immediate investigation required.", variables: ["run_id", "critical_count"] },
  "RT-08": { copy: "Treasury liquidity is {health_status} (ratio {liquidity_ratio}) — immediate investigation required.", variables: ["health_status", "liquidity_ratio"] },

  // RT-09 — essential scheduled job failed (Ops/Admin, plain and factual).
  "RT-09": { copy: "Scheduled job {job_name} failed. Open Scheduled Jobs in the Operational Dashboard to investigate.", variables: ["job_name"] },

  // AI-02 — AI Operational Layer V1, Phase 2. Same Ops/Admin plain-copy
  // convention as RT-07/RT-08 above — the AI layer's own critical-severity
  // finding alert, never a consumer-facing message.
  "AI-02": { copy: "AI finding ({domain}, {finding_type}) flagged as critical — review in the Operational Dashboard.", variables: ["domain", "finding_type"] },

  // ── G · Relationship & Lifecycle (RL) ────────────────────────────────────
  "RL-01": { copy: "Welcome to CHiUBA, {first_name}. Your money, your groups, your community — all in one place.", variables: ["first_name"] },
  "RL-02": { copy: "Finish verifying your account to unlock transfers, group savings, and higher limits — it only takes a few minutes.", variables: [] },
  "RL-03": { copy: "We haven’t seen you in a while, {first_name}. Your wallet and groups are exactly as you left them, whenever you’re ready.", variables: ["first_name"] },
  "RL-04": { copy: "It’s been {milestone_label} since you joined CHiUBA — here’s to the next one.", variables: ["milestone_label"] },
  "RL-05": { copy: "Based on your savings history, you’re eligible for the Emergency Fund if you ever need it.", variables: [] },
  "RL-06": { copy: "We’re reviewing your Emergency Fund request now — we’ll update you as soon as we can.", variables: [] },
  "RL-07": { copy: "{referred_name} just made their first contribution after joining through you. Thank you for bringing them in.", variables: ["referred_name"] },
  "RL-10": { copy: "There’s something new on CHiUBA: {feature_name}. Here’s what it does.", variables: ["feature_name"] },
  "RL-11": { copy: "We’ve updated our terms. Here’s what’s changing and what it means for you.", variables: [] },
  "RL-12": { copy: "Happy birthday, {first_name}! Wishing you a year as good as your CHiUBA journey has been.", variables: ["first_name"] },

  // ── H · Savings Goals, Rewards & Referrals (RW) ──────────────────────────
  "RW-01": { copy: "You’re {percent}% of the way to your {goal_name} goal — ₦{amount} to go.", variables: ["percent", "goal_name", "amount"] },
  "RW-02": { copy: "You just hit your {goal_name} goal — ₦{amount} saved, exactly as planned.", variables: ["goal_name", "amount"] },
  "RW-03": { copy: "Your {goal_name} goal is set — ₦{amount} by {date}. Let’s get there.", variables: ["goal_name", "amount", "date"] },
  "RW-04": { copy: "Your invitation to {invitee_name} is on its way.", variables: ["invitee_name"] },
  "RW-05": { copy: "You just earned ₦{amount} for bringing {referred_name} to CHiUBA. Thank you for spreading the word.", variables: ["amount", "referred_name"] },
  "RW-06": { copy: "You earned ₦{amount} cashback on your {biller_name} payment.", variables: ["amount", "biller_name"] },
  "RW-07": { copy: "You just earned {reward_name} — a thank-you for sticking with CHiUBA.", variables: ["reward_name"] },
};

// Sanity check, run at import time — 148 total (131 frozen + GS-43 +
// GS-44..48 + GS-49/50 + RT-07/RT-08 + SR-20..23 + AI-01..03) − 20 Internal
// = 128 expected. Was hardcoded to 117 until GS-43's template was added
// here (2026-07-29) — eventRegistry.ts's own count moved 131→132 when
// GS-43 was added, but this file's assertion was never updated to match,
// which is exactly how its template went missing unnoticed: nothing here
// ever caught the drift, because 117 was still "correct" by this file's
// own (stale) check. Bumping both counts in lockstep here specifically to
// not repeat that mistake — now for AI Operational Layer V1 (SR-20..23,
// all 4 Internal, added no template here; AI-01/AI-03, Internal, added no
// template here; AI-02, non-Internal, added one template here).
const TEMPLATE_COUNT = Object.keys(NOTIFICATION_TEMPLATES).length;
if (TEMPLATE_COUNT !== 135) {
  throw new Error(
    `NOTIFICATION_TEMPLATES has ${TEMPLATE_COUNT} templates, expected 135 (154 events − 19 Internal; SR-23 became customer-facing, SR-24 and SR-25..28 were added, each with a template). ` +
    `Check for a typo'd key or a missing/duplicate entry.`
  );
}
