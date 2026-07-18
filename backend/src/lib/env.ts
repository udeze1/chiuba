// ── Layer 19 — Environment Validation ─────────────────────────────────────────
//
// Called once at process startup BEFORE the HTTP server binds.
// If any required variable is missing, the process crashes immediately with a
// clear message — no silent partial startup that looks healthy but is broken.

const REQUIRED: string[] = [
  "SUPABASE_URL",
  "SUPABASE_SERVICE_ROLE_KEY",
];

const OPTIONAL_WITH_DEFAULTS: Record<string, string> = {
  PORT:              "3000",
  NODE_ENV:          "development",
  CHIUBA_ORG_ID:     "chiuba-main",
  VFD_MOCK_MODE:     "true",
};

// Production-only requirements (enforced when NODE_ENV=production)
const REQUIRED_IN_PRODUCTION: string[] = [
  "VFD_BASE_URL",
  "VFD_CLIENT_ID",
  "VFD_CLIENT_SECRET",
  "VFD_WEBHOOK_SECRET",
];

export function validateEnv(): void {
  const missing: string[] = [];

  for (const key of REQUIRED) {
    if (!process.env[key]) missing.push(key);
  }

  if (process.env.NODE_ENV === "production") {
    for (const key of REQUIRED_IN_PRODUCTION) {
      if (!process.env[key]) missing.push(key);
    }
  }

  if (missing.length > 0) {
    console.error("\n[ENV] ❌ Missing required environment variables:");
    missing.forEach(k => console.error(`       ${k}`));
    console.error("\n  Add these to your .env file and restart.\n");
    process.exit(1);
  }

  // Apply defaults for optional vars not set
  for (const [key, defaultValue] of Object.entries(OPTIONAL_WITH_DEFAULTS)) {
    if (!process.env[key]) process.env[key] = defaultValue;
  }

  // Warn about production risks in non-production
  if (process.env.NODE_ENV !== "production") {
    if (process.env.VFD_MOCK_MODE !== "true") {
      console.warn("[ENV] ⚠️  VFD_MOCK_MODE is false in a non-production environment");
    }
  }
}
