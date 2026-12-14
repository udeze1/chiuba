// What counts as "money moving through CHiUBA" (TPV). One definition, used by the
// daily analytics rollup (analytics.ts) and mirrored by the SQL function
// ops_tpv_types() that the Business view uses (a test keeps the two identical).
//
// Counted: the customer-facing money movements. Not counted: fees, fee
// reversals, refunds, reversals, rewards, Emergency Fund bookkeeping and
// suspense staging. Those are consequences of a movement (or internal
// bookkeeping), not new customer money moving, and counting them inflates the
// figure (in dev data they added ~20% on top of the real movements).
export const TPV_TYPES = ["deposit", "withdrawal", "transfer", "contribution", "payout", "airtime", "data", "bill"] as const;
export const isTpvType = (t: string): boolean => (TPV_TYPES as readonly string[]).includes(t);

// ── Activity categories (DR-TL2, Day 104). TPV above is MONEY VOLUME (each transaction counted once). The three sets below answer a different question, "who did what": they are mirrored by the SQL functions
// ops_customer_activity_types(), ops_group_activity_types() and ops_system_types() (a test keeps them identical to the database).
//   CUSTOMER-INITIATED: the customer started it. A group CONTRIBUTION is initiated by the customer, so it is here AND in the group series (an overlay: never summed into TPV or revenue, which count each transaction once).
//   GROUP PARTICIPATION: contributions made and payouts received. A payout RECEIVED is not a customer-initiated payment: it is only here.
//   SYSTEM-GENERATED: consequences and bookkeeping (fees, reversals, refunds, rewards, interest, suspense staging, Emergency Fund cover). Never customer activity.
export const CUSTOMER_ACTIVITY_TYPES = ["deposit", "withdrawal", "transfer", "contribution", "airtime", "data", "bill", "utility_payment"] as const;
export const GROUP_ACTIVITY_TYPES = ["contribution", "payout"] as const;
export const SYSTEM_TYPES = ["fee", "fee_reversal", "reversal", "refund", "reward", "interest", "suspense_credit", "emergency_fund_disbursement"] as const;
export const isCustomerActivityType = (t: string): boolean => (CUSTOMER_ACTIVITY_TYPES as readonly string[]).includes(t);
export const isGroupActivityType = (t: string): boolean => (GROUP_ACTIVITY_TYPES as readonly string[]).includes(t);
export const isSystemType = (t: string): boolean => (SYSTEM_TYPES as readonly string[]).includes(t);
/** The version written to user_metrics.activity_definition_version by computations that use the categories above (rows computed earlier stay at 1, the legacy TPV-based definition). */
export const ACTIVITY_DEFINITION_VERSION = 2;
