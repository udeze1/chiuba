import { supabase } from "./supabase";

// The atomic duplicate-contribution claim (routes/groups.ts, POST /groups/contribute), kept separate so that its three possible outcomes
// can be told apart and tested:
//   "claimed"   the conditional UPDATE matched the row: this request owns the cycle and may move money.
//   "duplicate" the query SUCCEEDED and matched zero rows: someone else already holds the claim or the cycle is paid. The only case that
//               may be reported to the member as "already contributed".
//   "error"     the query itself failed (a timeout or cancellation, a lost connection, a database error from any trigger). Nothing is known
//               about whether the member has paid, so it must never be reported as a duplicate: the caller answers 503 and the member retries.
// The claim happens BEFORE any money moves, so on "duplicate" and "error" nothing has been taken.

export type ClaimOutcome = "claimed" | "duplicate" | "error";

export function classifyClaimResult(result: { data: Array<{ id: string }> | null; error: unknown }): ClaimOutcome {
  if (result.error) return "error";
  if (!result.data) return "error";               // no data and no error is not a successful query: do not treat it as "someone else paid"
  return result.data.length > 0 ? "claimed" : "duplicate";
}

export async function claimCycleContribution(p: { contributionId: string; transactionId: string; nowIso: string }): Promise<ClaimOutcome> {
  let result: { data: Array<{ id: string }> | null; error: unknown };
  try {
    result = await supabase
      .from("group_cycle_contributions")
      .update({ transaction_id: p.transactionId, updated_at: p.nowIso })
      .eq("id", p.contributionId)
      .is("transaction_id", null)
      .in("status", ["pending", "missed"])
      .select("id") as any;
  } catch (e) {
    result = { data: null, error: e };            // a thrown failure (network) is an error too
  }
  if (result.error) console.error("[groups/contribute] duplicate-protection claim failed:", (result.error as { message?: string })?.message ?? result.error);
  return classifyClaimResult(result);
}

export function claimFailureResponse(outcome: "duplicate" | "error", ctx: { cycle: number; groupName: string }): { status: number; body: Record<string, unknown> } {
  if (outcome === "duplicate") {
    return {
      status: 409,
      body: { error: `You've already contributed for cycle ${ctx.cycle} of ${ctx.groupName} — this second payment was not taken.`, alreadyContributed: true },
    };
  }
  return {
    status: 503,
    body: { error: "We couldn't start this contribution just now and nothing was taken. Please try again in a moment.", code: "CONTRIBUTION_TEMPORARILY_UNAVAILABLE" },
  };
}
