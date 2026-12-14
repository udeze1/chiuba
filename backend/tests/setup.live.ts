import "dotenv/config";
import { assertSafeTestTarget } from "./guard/testTargetGuard";

// Setup for the LIVE (integration) suite, which creates real users, accounts and transactions in whatever project
// SUPABASE_URL names. The hard guard runs first: production, the shared development project and any project not on the
// approved list are refused before a single test file is loaded.
assertSafeTestTarget(process.env);

if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
  throw new Error("Missing SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY for the live suite.");
}
