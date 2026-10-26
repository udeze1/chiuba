import { createClient } from "@supabase/supabase-js";
import { createResilientFetch, readTimeoutFromEnv } from "./resilientFetch";
import { logger } from "./logger";

const supabaseUrl = process.env.SUPABASE_URL!;
const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;

if (!supabaseUrl || !supabaseServiceKey) {
  throw new Error("Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in environment");
}

// Reads (GET/HEAD) get a deadline and up to two retries on a dropped connection or a gateway 502/503/504; writes and RPCs are
// passed through exactly as before (see resilientFetch.ts for why).
const resilientFetch = createResilientFetch({
  readTimeoutMs: readTimeoutFromEnv(process.env.SUPABASE_READ_TIMEOUT_MS),
  onRetry: ({ attempt, reason }) => logger.warn("Database read retried", { attempt, reason }),
});

// Service role client — full access, used only in backend
// Never expose this key to the mobile app
export const supabase = createClient(supabaseUrl, supabaseServiceKey, {
  auth: {
    autoRefreshToken: false,
    persistSession: false,
  },
  global: { fetch: resilientFetch },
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
    global: { fetch: resilientFetch },
  });
}
