import "dotenv/config";
import { assertSafeTestTarget } from "./testTargetGuard";

// Imported FIRST by every script that creates test fixtures (users, accounts, groups, transactions). Refuses to continue
// unless SUPABASE_URL is a local address or an approved test project (with ALLOW_LIVE_TESTS=1). See testTargetGuard.ts.
assertSafeTestTarget(process.env);
