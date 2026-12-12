// KYC fixtures for the LIVE suites (A-11, 2026-11-30): a test customer's KYC state is set through the one approved decision function, never by writing
// profiles / kyc_profiles directly. That keeps the fixtures valid after the direct-write lock (20261118100500) and exercises the same path production uses.
// Requires CHIUBA_ORG_ID (a uuid) in the environment, as the live suites already do. The actor of a fixture decision is the test user itself.
import { supabase } from "../../src/lib/supabase";

let n = 0;
async function decide(userId: string, action: "approve" | "sanctions_hold", tier: number | null) {
  const org = process.env.CHIUBA_ORG_ID ?? "";
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabase as any).rpc("apply_kyc_decision", {
    p_user_id: userId, p_action: action, p_tier: tier, p_actor: action === "approve" ? userId : null, p_org_id: org, p_notes: null,
    p_idempotency_key: `test-fixture-${action}-${userId}-${Date.now()}-${n++}`,
  });
  if (error) throw new Error(`KYC fixture decision failed: ${error.message}`);
  return data;
}

/** Tier 1, status `approved`, both tables, one audit row. Eligible under D-K13. */
export const verifyTestUserKyc = (userId: string) => decide(userId, "approve", 1);
/** Status `sanctions_review`, tier unchanged, both tables: a customer who is NOT eligible. */
export const holdTestUserKyc = (userId: string) => decide(userId, "sanctions_hold", null);
