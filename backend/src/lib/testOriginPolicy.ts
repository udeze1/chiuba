import { supabase } from "./supabase";
import { isProductionEnvironment } from "./productionEnvironment";

// Test-origin marker, application side (docs/evidence/money_movement_closure/test_origin_marker_design_2026-11-12.md).
//
// The rule that production must not accept test-origin accounts or instructions is enforced IN THE DATABASE: a one-row policy (default DENY, unreachable by every API role) is consulted by the triggers on
// profiles and transactions. This file is the second, independent check: a production process that finds the policy OPEN refuses to run. It never changes the policy and never reads test data.
//
// Backward compatible: a database without the marker migration has no `test_origin_allowed()` function; that is reported as "not installed" and is not an error (Chiuba-dev today).

export type RpcAnswer = { data: unknown; error: { message?: string; code?: string } | null };
export type TestOriginPolicyVerdict = { ok: boolean; installed: boolean; message: string };

const FUNCTION_MISSING = /PGRST202|42883|Could not find the function|does not exist/i;

export function evaluateTestOriginPolicy(opts: { production: boolean; answer: RpcAnswer }): TestOriginPolicyVerdict {
  const { production, answer } = opts;
  if (answer.error) {
    const text = `${answer.error.code ?? ""} ${answer.error.message ?? ""}`;
    if (FUNCTION_MISSING.test(text)) return { ok: true, installed: false, message: "the test-origin marker is not installed in this database (nothing to check)" };
    // Could not be determined. The database triggers still enforce the rule, so this check does not block a boot on a transient error; it says so loudly.
    return { ok: true, installed: true, message: `the test-origin policy could not be read (${answer.error.message ?? "unknown error"}); the database triggers still enforce it` };
  }
  if (answer.data === true) {
    return production
      ? { ok: false, installed: true, message: "REFUSING TO RUN: this is a production process and the database test-origin policy is OPEN (allow_test_origin = true). Test-origin accounts and instructions must be refused in production. A database administrator must close it." }
      : { ok: true, installed: true, message: "test-origin accounts are allowed by the database policy (non-production)" };
  }
  return { ok: true, installed: true, message: "the database test-origin policy is closed (default deny)" };
}

/** Production boot check. Throws only when production AND the policy is open. Outside production it does nothing. */
export async function assertTestOriginClosedInProduction(): Promise<TestOriginPolicyVerdict | null> {
  if (!isProductionEnvironment()) return null;
  const answer = (await (supabase as unknown as { rpc: (fn: string) => Promise<RpcAnswer> }).rpc("test_origin_allowed")) as RpcAnswer;
  const verdict = evaluateTestOriginPolicy({ production: true, answer });
  if (!verdict.ok) throw new Error(verdict.message);
  return verdict;
}
