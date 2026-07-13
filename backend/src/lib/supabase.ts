import { createClient } from "@supabase/supabase-js";

const supabaseUrl = process.env.SUPABASE_URL!;
const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;

if (!supabaseUrl || !supabaseServiceKey) {
  throw new Error("Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in environment");
}

// Service role client — full access, used only in backend
// Never expose this key to the mobile app
export const supabase = createClient(supabaseUrl, supabaseServiceKey, {
  auth: {
    autoRefreshToken: false,
    persistSession: false,
  },
});

// Throwaway client for user-context auth operations (signInWithPassword,
// signInWithOtp, verifyOtp, refreshSession). These calls set the calling
// client's internal session — calling them on the shared `supabase` singleton
// above would silently swap it from the service-role key to that one user's
// session for every subsequent query made through it, server-wide, until the
// process restarts (discovered 2026-07-13: an ops admin login left the shared
// client running as a regular user, which then failed RLS checks on unrelated
// tables including a background cron job's own lock table). Call this fresh
// for each auth operation so the mutation is scoped to a client nobody else holds.
export function createAuthClient() {
  return createClient(supabaseUrl, supabaseServiceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}
