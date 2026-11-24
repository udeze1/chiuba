import { supabase } from "./supabase";
import { emitEvent } from "./events";

// A4 (Day 78): a payout to a member whose wallet is restricted (frozen, closed or any other non-active status) is HELD, durably and visibly, BEFORE any money-moving step.
// Decision (founder, Day 78): hold; never skip the member or move them to the end of the rotation. The member keeps their position and entitlement.
//
// WHAT "HELD" MEANS HERE: executeGroupPayout returns before it claims Emergency Fund coverage, tops the pool up, creates a payout transaction, posts to the ledger or touches the rotation
// (cycle, payout_collected). Nothing is consumed, so a scheduler retry is harmless. One `group_payout_holds` row per (group, cycle) while held (a partial unique index makes a second
// concurrent hold impossible); the row is the durable hold event and the only place the single notification is decided: it is sent only by the caller that created the row.
// RELEASE: there is no manual override. The hold ends only when the recipient's account is active again, detected on the next payout attempt; the row is then marked released
// (conditional update, so concurrent releases record it once) and the payout continues through the existing atomic, idempotent payout path, which pays at most once.
// SOURCE OF STATUS: accounts.account_status only (the authoritative column; D1/M6a will make profiles derive from it). No second source is read.
// A missing wallet is NOT a hold: it keeps the existing "Recipient wallet not found" answer.

export type PayoutHoldDecision =
  | { held: false; released?: boolean }
  | { held: true; reason: "account_frozen" | "account_closed" | "account_restricted"; accountStatus: string; holdRecorded: boolean; notified: boolean };

const reasonFor = (status: string) => (status === "frozen" ? "account_frozen" : status === "closed" ? "account_closed" : "account_restricted") as "account_frozen" | "account_closed" | "account_restricted";

export async function evaluatePayoutHold(p: { groupId: string; groupName: string; cycle: number; recipientUserId: string }): Promise<PayoutHoldDecision> {
  const { data: accounts, error } = await supabase.from("accounts").select("id, account_status").eq("owner_id", p.recipientUserId).eq("owner_type", "user");
  if (error) {
    // Fail closed: if the status cannot be read, do not pay. The caller treats this as held-without-record.
    console.error(`[PAYOUT_HOLD] could not read the recipient's account status (${error.message}); the payout is held for this run`);
    return { held: true, reason: "account_restricted", accountStatus: "unknown", holdRecorded: false, notified: false };
  }
  if (!accounts || accounts.length === 0) return { held: false };            // no wallet: the existing "Recipient wallet not found" path decides
  const restricted = accounts.find((a: { account_status: string }) => a.account_status !== "active");
  if (!restricted) {
    // active: release a hold recorded earlier for THIS cycle, once (conditional update), then let the payout proceed.
    const { data: released } = await supabase.from("group_payout_holds").update({ status: "released", released_at: new Date().toISOString(), release_note: "recipient account active again" })
      .eq("group_id", p.groupId).eq("cycle_number", p.cycle).eq("status", "held").select("id");
    return { held: false, released: (released ?? []).length > 0 };
  }
  const status = String(restricted.account_status);
  const reason = reasonFor(status);
  const ins = await supabase.from("group_payout_holds").insert({
    group_id: p.groupId, cycle_number: p.cycle, recipient_user_id: p.recipientUserId, account_id: restricted.id, reason, account_status: status, status: "held",
  }).select("id").single();
  if (ins.error) {
    if ((ins.error as { code?: string }).code === "23505") return { held: true, reason, accountStatus: status, holdRecorded: true, notified: false };   // already held: no second notification
    console.error(`[PAYOUT_HOLD] the hold could not be recorded (${ins.error.message}); the payout stays held and no notification is sent (it could not be de-duplicated)`);
    return { held: true, reason, accountStatus: status, holdRecorded: false, notified: false };
  }
  // This caller created the hold: it alone sends the one notification. GS-38 (payout_delayed) is the existing canonical event; no date is promised (expectedBy omitted) because the release depends on the account restriction ending.
  let notified = false;
  try {
    await emitEvent({ eventType: "payout_delayed", aggregateId: p.recipientUserId, aggregateType: "user", payload: { groupId: p.groupId, groupName: p.groupName, cycle: p.cycle, reason: "recipient_account_restricted", holdId: (ins.data as { id: string }).id }, source: "groups" });
    notified = true;
    await supabase.from("group_payout_holds").update({ notified_at: new Date().toISOString() }).eq("id", (ins.data as { id: string }).id);
  } catch (e) { console.error("[EVENTS] payout hold notification failed:", (e as Error).message); }
  return { held: true, reason, accountStatus: status, holdRecorded: true, notified };
}

export const PAYOUT_HELD_MESSAGE = "This payout is on hold because the recipient's account is restricted. The member keeps their place in the rotation and the payout is released automatically when the restriction ends. Nothing was paid or claimed.";
