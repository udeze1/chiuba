import { supabase } from "./supabase";

// Moved out of routes/groups.ts so both the route file and
// lib/payoutEngine.ts (the automatic-payout scheduled job needs the same
// account lookups the leader-triggered route always used) can import them
// without groups.ts and payoutEngine.ts importing from each other.
// groups.ts re-exports these unchanged, so existing imports elsewhere
// (e.g. admin.ts's `from "./groups"`) keep working with no changes there.

export async function getUserAccount(userId: string) {
  const { data } = await supabase
    .from("accounts")
    .select("id, account_number, balance, account_status")
    .eq("owner_id", userId)
    .eq("owner_type", "user")
    .eq("account_status", "active")
    .single();
  return data ?? null;
}

export async function getGroupPoolAccount(groupId: string) {
  const { data } = await supabase
    .from("accounts")
    .select("id, balance, account_number")
    .eq("owner_id", groupId)
    .eq("owner_type", "group")
    .eq("account_type", "group_pool")
    .eq("account_status", "active")
    .single();
  return data ?? null;
}

export function generateGroupAccountNumber(): string {
  return "8" + Math.floor(Math.random() * 9_000_000_000 + 1_000_000_000).toString();
}

export async function getGroupEmergencyFundAccount(groupId: string) {
  const { data } = await supabase
    .from("accounts")
    .select("id, balance, account_number")
    .eq("owner_id", groupId)
    .eq("owner_type", "group")
    .eq("account_type", "group_emergency_fund")
    .eq("account_status", "active")
    .single();
  return data ?? null;
}

// 3% of every contribution funds the group's Emergency Fund, which exists to
// cover payout shortfalls caused by defaulting members — not a member-facing
// request. See docs/GROUP_MANAGEMENT_MODEL.md and the emergency fund section
// of the Group Savings production-readiness pass for the full model.
export const EMERGENCY_FUND_CONTRIBUTION_RATE = 0.03;
