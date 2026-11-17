import { supabase } from "./supabase";
import { getChiubaOperatingAccount } from "./platformAccounts";

// Operating-account policy, application side (D-MF-29; supabase/proposed/20261113120000_operating_account_controls.sql).
//
// THE DATABASE IS THE AUTHORITY. `process_platform_expense` runs the discretionary-spending gate after it has locked the account rows, so two simultaneous requests cannot overspend together and no caller can
// skip it. Everything here is a PRE-CHECK and an EXPLANATION built from the same numbers (`operating_spend_context`): it lets a caller refuse early (before creating any claim row) and lets an operator read
// WHY optional spending is blocked. If the pre-check and the database ever disagree, the database wins.
//
// The floor and the monthly discretionary budget are founder decisions that have NOT been made: the floor is "not configured" (adequacy unknown) and the budget is 0. Unknown adequacy is never permission to spend.

export type SpendContext = {
  floor_configured: boolean; operating_floor_naira: number | null;
  budget_configured: boolean; monthly_discretionary_budget_naira: number;
  budget_timezone: string; month_start: string;
  operating_balance: number;
  pending_customer_obligations: { count: number; amount: number };
  reserved_discretionary: { count: number; amount: number };
  discretionary_spent_this_month: number;
  budget_remaining: number;
};

export type DiscretionaryReason = "ok" | "policy_unavailable" | "floor_not_configured" | "budget_not_configured" | "below_floor" | "budget_exceeded";
export type DiscretionaryDecision = { allowed: boolean; reason: DiscretionaryReason; message: string };

const naira = (n: number) => `₦${Math.round(n).toLocaleString("en-NG")}`;

/**
 * The same decision the database gate makes, in the same order. With no amount it answers the general question "is optional spending possible at all right now?", which is what an operator needs to see.
 * `policy_unavailable` means this database has no operating policy (the migration is not installed): the caller must not claim that spending is allowed or blocked by policy.
 */
export function describeDiscretionary(ctx: SpendContext | null, amount = 0): DiscretionaryDecision {
  if (!ctx) return { allowed: false, reason: "policy_unavailable", message: "The operating-account policy is not installed in this database, so optional spending cannot be assessed." };
  if (!ctx.floor_configured) return { allowed: false, reason: "floor_not_configured", message: "Optional spending is blocked: the operating floor has not been configured, so whether the company holds enough is unknown. Unknown is never treated as permission to spend." };
  if (!ctx.budget_configured) return { allowed: false, reason: "budget_not_configured", message: "Optional spending is blocked: the monthly discretionary budget is not configured (₦0). It stays blocked until the founder approves a budget." };
  const floor = Number(ctx.operating_floor_naira);
  const after = ctx.operating_balance - ctx.pending_customer_obligations.amount - ctx.reserved_discretionary.amount - amount;
  if (after < floor) {
    return { allowed: false, reason: "below_floor", message: `Optional spending is blocked: after pending customer obligations (${naira(ctx.pending_customer_obligations.amount)}) and reserved optional spending (${naira(ctx.reserved_discretionary.amount)})${amount ? ` and this ${naira(amount)}` : ""}, the company would hold ${naira(after)}, below the operating floor of ${naira(floor)}. Funding the operating account restores eligibility.` };
  }
  const month = ctx.discretionary_spent_this_month + ctx.reserved_discretionary.amount + amount;
  if (month > ctx.monthly_discretionary_budget_naira) {
    return { allowed: false, reason: "budget_exceeded", message: `Optional spending is blocked: this month's optional spending would reach ${naira(month)} against a budget of ${naira(ctx.monthly_discretionary_budget_naira)}. It resumes next month or when the founder raises the budget.` };
  }
  return { allowed: true, reason: "ok", message: `Optional spending is permitted: ${naira(ctx.budget_remaining)} of this month's budget remains and the operating floor is respected.` };
}

type Rpc = (fn: string, args?: Record<string, unknown>) => Promise<{ data: unknown; error: { message?: string; code?: string } | null }>;
const rpc: Rpc = (fn, args) => (supabase as unknown as { rpc: Rpc }).rpc(fn, args);
const MISSING = /PGRST202|42883|Could not find the function|does not exist/i;

/** The live numbers behind the gate, or null when this database has no operating policy (migration not installed) or it cannot be read. */
export async function getOperatingSpendContext(operatingAccountId?: string, excludeTransactionId?: string): Promise<SpendContext | null> {
  try {
    const id = operatingAccountId ?? (await getChiubaOperatingAccount())?.id;
    if (!id) return null;
    const { data, error } = await rpc("operating_spend_context", { p_operating_account_id: id, p_exclude_transaction_id: excludeTransactionId ?? null });
    if (error) { if (!MISSING.test(`${error.code ?? ""} ${error.message ?? ""}`)) console.error("[OPERATING POLICY] could not read the spend context:", error.message); return null; }
    return (data as SpendContext | null) ?? null;
  } catch (e) { console.error("[OPERATING POLICY] could not read the spend context:", e instanceof Error ? e.message : e); return null; }   // unreadable = unknown = optional spending stays blocked
}

/** Pre-check for an optional payment: refuse BEFORE creating any claim row. A policy that cannot be read blocks (fail closed). */
export async function checkDiscretionarySpend(amount: number): Promise<DiscretionaryDecision & { context: SpendContext | null }> {
  const context = await getOperatingSpendContext();
  return { ...describeDiscretionary(context, amount), context };
}

/** Recognises the database gate's refusal (SQLSTATE CG010, message prefix DISCRETIONARY_SPEND_BLOCKED: <reason>: <text>). */
export function parseDiscretionaryBlock(err: unknown): { blocked: boolean; reason?: DiscretionaryReason; message?: string } {
  const text = err instanceof Error ? err.message : typeof err === "string" ? err : "";
  const m = text.match(/DISCRETIONARY_SPEND_BLOCKED:\s*([a-z_]+):\s*([\s\S]*)$/);
  if (!m) return { blocked: false };
  return { blocked: true, reason: m[1] as DiscretionaryReason, message: m[2].trim() };
}
