import { supabase } from "./supabase";
import { writeAuditLog } from "./compliance";

// Founder (8 December 2026, conditional interim control; counsel review required before live use): a PIN use after a lost-phone recovery request INVALIDATES that request.
// The request is closed at the moment of use, in one row update. The database's approve / begin / finish functions lock the same row and act only on 'pending' or 'approved', so a use and an
// approval cannot both win. A request opened after the use is a different row and is not affected.
// A lookup or write error THROWS: the PIN or payment confirmation is then not accepted, rather than leaving a request alive.
export async function invalidateLostNumberRequests(userId: string): Promise<void> {
  const { data, error } = await supabase.from("account_recovery_cases")
    .update({ status: "expired", decision_reason: "Closed automatically: the account's PIN was used after this request." })
    .eq("user_id", userId).eq("kind", "lost_number").in("status", ["pending", "approved"]).select("id");
  if (error) throw new Error(`recovery request could not be closed: ${error.message}`);
  for (const c of (data ?? []) as { id: string }[]) {
    await writeAuditLog({ action: "lost_number_request_invalidated_by_pin_use", userId, entityId: c.id, entityType: "account_recovery_case", metadata: {} })
      .catch(e => console.error("[LOST_NUMBER] invalidation not audited:", (e as Error).message));      // the request stays closed either way
  }
}
