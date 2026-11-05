// Single source of truth for Group Savings MVP business-rule tuning —
// every value here is deliberately a config constant, not something scattered
// inline across routes/rules files, so it can be retuned without a redesign.
//
// Keyed by the real 5-band Trust Model (trust.ts's TrustBand) — there is no
// "Legend" band; Elder is the top band.

export const GROUP_CONTRIBUTION_LIMITS: Record<"trusted" | "respected" | "elder", number> = {
  trusted:   300_000,
  respected: 650_000,
  elder:     1_000_000,
};

// Only these three bands may create a group at all — Emerging/Known are
// blocked outright (enforced today via rules.ts's trust-score gate, which
// already lands exactly on the Trusted threshold).
export const BANDS_ALLOWED_TO_CREATE_GROUP = Object.keys(GROUP_CONTRIBUTION_LIMITS) as (keyof typeof GROUP_CONTRIBUTION_LIMITS)[];

export const MIN_GROUP_CONTRIBUTION = 500; // ₦500 — was ₦100

// Group size — also backed by a real DB CHECK constraint on groups.max_members
// (see the group_savings migration), not just this application-level copy.
export const MIN_GROUP_MEMBERS = 5;
export const MAX_GROUP_MEMBERS = 20;

// Launch admission policy: members are admitted ONLY by an authorized leader's
// invitation (which the invitee explicitly accepts) or by an approved
// migration. Self-service joining by invite code (POST /groups/join) and
// join requests (POST /groups/join-request + approval) are disabled. Flipping
// this one flag back to true re-enables those paths with no rebuild; they
// still run every admission rule when enabled.
export const ENABLE_PUBLIC_GROUP_JOINING = false;

// The leader-invitation subsystem (invite a person, they see it in the app and
// accept or decline). Gates the invite routes and the invitation-link routes.
export const ENABLE_GROUP_INVITATIONS = false;

// Same-group renewal: a completed group can run another rotation (lib/groupRenewal.ts).
// OFF until the group_rotations migration has been applied and tested and the
// scoring change that keeps a renewed member's completed circle has been approved.
export const ENABLE_GROUP_RENEWAL = false;

// Leader invitation links. A link is a random token (stored only as a hash). A group has
// ONE active link at a time, which its leader can share with many people; it expires 24
// hours after it is created and is replaced (the old one stops working) whenever the
// leader generates a new one. Opening it only creates a pending invitation for the
// signed-in account; each person still accepts explicitly, and a "use" of the link is a
// successful admission, not a view.
export const INVITATION_LINK = {
  TTL_HOURS: 24,
  // Most admissions one link can ever produce. This is also the upper bound the
  // group_invitation_links table accepts (max_uses between 1 and 50). The cap for a given
  // link is the group's free capacity when the link is created, never more than this.
  MAX_ADMISSIONS_CEILING: 50,
};

// Group Health is fully calculated and immediately recalculated (not just
// nightly) on every join/leave/leadership-transfer/contribution/miss/
// removal — see the various triggerGroupHealth()/triggerGroupBehavior()
// call sites across groups.ts, groupCycles.ts, and groupMembership.ts. The
// nightly scheduler run is a reconciliation pass only, not the primary
// path to a fresh score.
//
// ENFORCE_ON_ACTIVATION policy history (see docs/PRODUCT_DECISIONS.md's
// "Group Health" entry for the full record): started false (MVP) → briefly
// set true (Contribution & Group Rules item 6) → reverted back to false by
// explicit updated MVP/Early-Launch decision. For MVP/Early Launch, Group
// Health must NOT block group creation, activation, or continuation — it
// stays fully operational and informational only. The sole activation
// requirement is MIN_GROUP_MEMBERS (5). Flip this one flag to `true` after
// launch to re-enable the MIN_HEALTH_SCORE activation gate — no redesign
// either way, the check itself already exists in rules.ts's group_activate
// rule. MIN_HEALTH_SCORE is separately still reused live as the group-
// health floor for Early Payout eligibility (rules.ts's early_payout rule)
// — that gate is intentionally independent of this flag and stays enforced
// regardless, since Early Payout was always meant to be a live MVP feature.
export const GROUP_HEALTH_CONFIG = {
  ENFORCE_ON_ACTIVATION: false,
  MIN_HEALTH_SCORE: 60,
};

// MVP: flat, platform-wide caps — replaces (not merely supplements) trust.ts's
// old per-band group_limit — group limits are no longer a Trust Engine
// output at all, just this one flat platform rule.
export const GROUP_LIMITS = {
  MAX_ACTIVE_GROUPS_PER_USER: 2,
  MAX_GROUPS_LED_BY_USER: 2,
};

// Early Payout (Trust Engine is the sole eligibility source — rules.ts's
// early_payout rule reads trust_engine.early_payout + severe_violation/
// in_recovery_mode + this group's own health score against
// GROUP_HEALTH_CONFIG.MIN_HEALTH_SCORE above). This one constant is the only
// piece of eligibility that's inherently per-group-history rather than a
// Trust Engine output — a Trusted-band member who just joined this specific
// group hasn't proven anything here yet.
export const MIN_ON_TIME_CONTRIBUTIONS_FOR_EARLY_PAYOUT = 2;

// Paid Early Access — infrastructure only, disabled. See
// docs/post-launch/paid-early-access.md for the full plan (fee amount,
// destination account, refund policy — all still open questions). No route
// charges real money while this is false; the ranking/data-model pieces
// exist so payment can be plugged in later with no redesign.
export const ENABLE_PAID_EARLY_ACCESS = false;

// Emergency Fund Debt Attribution & Recovery — every tunable number for the
// EF-usage penalties/reminders/reliance threshold lives here, one place to
// retune without touching trust.ts/groupBehavior.ts/groupHealth.ts/
// emergencyFundDebt.ts's own logic. Trust's penalty is a one-time,
// never-reversed cost (see trust.ts); Group Behaviour's is window-scoped
// permanent history; Group Health's is the only one of the three that lifts
// once the underlying debt is actually repaid (it reflects the group's live
// risk exposure, not personal history — a confirmed, deliberate product
// decision, not an oversight).
export const EMERGENCY_FUND_DEBT_CONFIG = {
  TRUST_PENALTY_PER_EVENT: 0.05,
  TRUST_PENALTY_MAX_CUMULATIVE: 0.20,
  GROUP_BEHAVIOR_PENALTY_PER_EVENT: 0.05,
  GROUP_BEHAVIOR_PENALTY_CAP: 0.15,
  GROUP_HEALTH_PENALTY_CAP: 0.15,
  RISK_REMINDER_COOLDOWN_DAYS: 7,
  EF_RELIANCE_FLAG_THRESHOLD: 3, // lifetime EF-debt events before the repeated-reliance flag fires
};
