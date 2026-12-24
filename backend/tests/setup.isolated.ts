// Setup for the ISOLATED suite. These tests mock or fake every external service, so nothing here may ever reach a real
// database: whatever the developer's .env says, the Supabase address is forced to a dead local port and the keys are
// placeholders. A test that forgot to mock something fails with "connection refused" instead of writing to a shared
// project. dotenv is deliberately NOT loaded.
process.env.SUPABASE_URL = "http://127.0.0.1:9";
process.env.SUPABASE_SERVICE_ROLE_KEY = "isolated-suite-placeholder-key";
process.env.SUPABASE_ANON_KEY = "isolated-suite-placeholder-key";

import { assertSafeTestTarget } from "./guard/testTargetGuard";
assertSafeTestTarget(process.env);
