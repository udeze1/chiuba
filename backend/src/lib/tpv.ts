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
