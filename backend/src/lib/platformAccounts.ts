import { supabase } from "./supabase";

// Accessors for CHiUBA's own two platform-level ledger accounts — same
// "single-row lookup by account_type" shape as groupAccounts.ts's
// getGroupPoolAccount()/getGroupEmergencyFundAccount(), scoped here instead
// since these aren't group-owned. See docs/archive/ACCOUNT_ARCHITECTURE_AUDIT.md
// for why each one exists.

export async function getChiubaOperatingAccount() {
  const { data } = await supabase
    .from("accounts")
    .select("id, balance, account_number")
    .eq("account_type", "chiuba_operating")
    .eq("account_status", "active")
    .single();
  return data ?? null;
}

export async function getMfbMirrorAccount() {
  const { data } = await supabase
    .from("accounts")
    .select("id, balance, account_number")
    .eq("account_type", "mfb_mirror")
    .eq("account_status", "active")
    .single();
  return data ?? null;
}

// The pre-existing suspense account (owner_type='system', account_type=
// 'suspense') — was dormant test scaffolding until the Suspense Account Flow
// pass wired it in. See webhooks.ts's handleInboundCredit() for the one real
// flow that lands money here, and admin.ts's /admin/suspense endpoints for
// how it gets resolved out.
export async function getSuspenseAccount() {
  const { data } = await supabase
    .from("accounts")
    .select("id, balance, account_number")
    .eq("account_type", "suspense")
    .eq("account_status", "active")
    .single();
  return data ?? null;
}
