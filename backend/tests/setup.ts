import "dotenv/config";

// Fails loudly and immediately if the test env isn't configured, instead of
// letting every test fail one at a time with a confusing Supabase error.
if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
  throw new Error(
    "Missing SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY — tests run as real integration " +
    "tests against a live Supabase project (see tests/helpers/testUser.ts), not against mocks."
  );
}
