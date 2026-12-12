import { supabase } from "./supabase";
import { getSpendability } from "./spendability";
import { hasRecordedSanctionsMatch } from "./fraud";

// Held-withdrawal release RE-CHECK (FG-01 / FG-06; founder-APPROVED 10 December 2026, code only). A staff release used to need only a permission: it did not look at the customer's current restrictions, and it read the account
// without the active filter. Immediately before a release is claimed (no reserve, no claim, no debit has happened yet) the customer is checked against every CURRENT hard stop. ANY unreadable check REFUSES (fail closed).
// A refusal leaves the withdrawal exactly as it was (held), records why, and moves no money.
// SANCTIONS: the match test is lib/fraud.ts hasRecordedSanctionsMatch (a sanctions_checks row OR a sanctions_match fraud flag; null when unreadable). It is not duplicated here: screening writes the fraud flag even when the check row could not be saved.
// NOT provided here: the ledger-level frozen-account guard (a database migration, decision D-MF-35, not applied); a debit that does not go through this function is not covered. The emergency-freeze table is deliberately NOT read:
// that freeze is not installed, so reading its table would refuse every release; its check is added together with its installation.

/** The AML case statuses that mean the case is still UNDECIDED. This is the SAME definition the staff AML routes use (routes/admin.ts, AML_UNDECIDED); a test keeps the two equal. 'cleared' and 'closed' are decided. */
export const AML_UNDECIDED_STATUSES = ["open", "investigating", "escalated"] as const;

export type ReleaseHardStop =
  | "risk_restricted" | "liveness_required" | "verification_required" | "spendability_unavailable"
  | "account_not_active" | "account_unreadable" | "kyc_hold" | "kyc_unreadable"
  | "sanctions_match" | "sanctions_unreadable" | "aml_case_open" | "aml_unreadable";

export const RELEASE_REFUSAL_TEXT: Record<ReleaseHardStop, string> = {
  risk_restricted: "the account is currently restricted for review",
  liveness_required: "identity verification (selfie check) is not complete",
  verification_required: "identity verification is not complete",
  spendability_unavailable: "the account's restrictions could not be checked",
  account_not_active: "the account is not active (frozen, closed or missing)",
  account_unreadable: "the account could not be read",
  kyc_hold: "the account is on a sanctions or identity hold",
  kyc_unreadable: "the identity record could not be read",
  sanctions_match: "a sanctions match is recorded for this customer",
  sanctions_unreadable: "the sanctions record could not be read",
  aml_case_open: "an AML case for this customer is still open",
  aml_unreadable: "the AML case record could not be read",
};

/** The first current hard stop for this customer, or null when none stands. Never throws: a failure to check is itself a hard stop. */
export async function findReleaseHardStop(userId: string, accountId: string): Promise<ReleaseHardStop | null> {
  try {
    const [spend, account, kyc, sanctions, aml] = await Promise.all([
      getSpendability(userId),
      supabase.from("accounts").select("id, account_status").eq("id", accountId).eq("owner_id", userId).maybeSingle(),
      supabase.from("kyc_profiles").select("kyc_status").eq("user_id", userId).maybeSingle(),
      hasRecordedSanctionsMatch(userId),      // the AUTHORITATIVE check (lib/fraud.ts): a sanctions_checks row OR a sanctions_match fraud flag; true = match, null = could not be read, false = none
      supabase.from("aml_cases").select("id").eq("user_id", userId).in("case_status", [...AML_UNDECIDED_STATUSES]).limit(1),
    ]);
    if (!spend.spendable) return spend.reason === "unavailable" ? "spendability_unavailable" : spend.reason === "risk_restricted" ? "risk_restricted" : spend.reason === "liveness_required" ? "liveness_required" : "verification_required";
    if (account.error) return "account_unreadable";
    if (!account.data || (account.data as { account_status?: string }).account_status !== "active") return "account_not_active";
    if (kyc.error) return "kyc_unreadable";
    if ((kyc.data as { kyc_status?: string } | null)?.kyc_status === "sanctions_review") return "kyc_hold";
    if (sanctions === true) return "sanctions_match";
    if (sanctions !== false) return "sanctions_unreadable";        // null (unreadable or unknown) refuses: fail closed
    if (aml.error) return "aml_unreadable";
    if ((aml.data ?? []).length > 0) return "aml_case_open";
    return null;
  } catch (err) {
    console.error("[RELEASE] hard-stop check failed:", err instanceof Error ? err.message : err);
    return "spendability_unavailable";
  }
}
