// ── Layer 19 — Environment Validation ─────────────────────────────────────────
//
// Called once at process startup BEFORE the HTTP server binds.
// If any required variable is missing, the process crashes immediately with a
// clear message — no silent partial startup that looks healthy but is broken.

import { otpModeConfigError } from "./otpMode";
import { identityHashBootIssue } from "./identityHash";
import { sanctionsReadiness } from "./sanctions";
import { parseTrustProxy } from "./trustProxy";
import { isProductionEnvironment } from "./productionEnvironment";


const REQUIRED: string[] = [
  "SUPABASE_URL",
  "SUPABASE_SERVICE_ROLE_KEY",
];

const OPTIONAL_WITH_DEFAULTS: Record<string, string> = {
  PORT:              "3000",
  NODE_ENV:          "development",
  CHIUBA_ORG_ID:     "chiuba-main",
  VFD_MOCK_MODE:     "true",
  // AI Operational Layer V1 — deliberately opt-in, same convention as
  // SMS_MOCK_MODE/EMAIL_MOCK_MODE below (not VFD's REQUIRED_IN_PRODUCTION):
  // production must be able to boot with the AI layer still in mock mode
  // indefinitely, since real model credentials are a separate, later,
  // explicitly-authorized rollout step (architecture doc Section 16, Phase
  // 7) — not a launch requirement.
  AI_MOCK_MODE:      "true",
  // AI Operational Layer V1, D1 (AI Finding Delivery) — dashboard-only by
  // default, per the current product decision. The AI Findings queue
  // (GET /admin/ai-findings, independent of the events/notification
  // pipeline) is always live and unaffected by this flag. This flag
  // controls ONLY whether a deterministically-critical AI finding
  // (aiEscalation.ts's shouldPageAdmins()) additionally triggers the
  // existing opsAlerts.ts push->sms->whatsapp fan-out RT-07/RT-08 already
  // use. Off by default; flip to "true" to restore external paging once
  // that product decision changes — no other code change needed. Does not
  // affect RT-07/RT-08 or any other notification in the platform.
  AI_EXTERNAL_ESCALATION_ENABLED: "false",
};

// Production-only requirements (enforced when NODE_ENV=production)
const REQUIRED_IN_PRODUCTION: string[] = [
  "VFD_BASE_URL",
  "VFD_CLIENT_ID",
  "VFD_CLIENT_SECRET",
  "VFD_WEBHOOK_SECRET",
  "SUPPORT_CONTENT_ENCRYPTION_KEY",   // support ticket text is encrypted at rest; sealSupportText() refuses to store plaintext in production
];

/**
 * Real SMS (SMS_MOCK_MODE=false) is also how OTP codes reach customers (Supabase "Send SMS" hook -> Termii), so it needs the whole chain, not only the Termii key:
 * the sender ID, the hook's signing secret, and the OTP expiry the SMS text states (it must equal the Supabase setting). Pure, so it can be tested.
 */
export function missingForRealSms(env: Record<string, string | undefined>): string[] {
  if (env.SMS_MOCK_MODE !== "false") return [];
  const out: string[] = [];
  if (!env.TERMII_API_KEY) out.push("TERMII_API_KEY (required because SMS_MOCK_MODE=false)");
  if (!env.TERMII_BASE_URL) out.push("TERMII_BASE_URL (required because SMS_MOCK_MODE=false: the account-specific base URL from the Termii dashboard; there is no default)");
  if (!env.TERMII_SENDER_ID) out.push("TERMII_SENDER_ID (required because SMS_MOCK_MODE=false; request and get it approved in Termii first)");
  else if (!/^[A-Za-z0-9]{3,11}$/.test(env.TERMII_SENDER_ID)) out.push("TERMII_SENDER_ID must be 3 to 11 letters or digits with no spaces (Termii rule)");
  if (!env.SUPABASE_SEND_SMS_HOOK_SECRET) out.push("SUPABASE_SEND_SMS_HOOK_SECRET (required because SMS_MOCK_MODE=false: OTP codes are delivered through the Send SMS hook)");
  const exp = Number(env.SMS_OTP_EXPIRY_MINUTES);
  if (!Number.isInteger(exp) || exp < 1 || exp > 1440) out.push("SMS_OTP_EXPIRY_MINUTES (required because SMS_MOCK_MODE=false: must equal the Supabase OTP expiry, in minutes)");
  return out;
}

/**
 * Real AUTHENTICATION email (AUTH_EMAIL_MOCK_MODE=false): Supabase's "Send Email" hook delivers Supabase's own code through Termii's Email Token API. Needs the Termii key, the OTP email
 * configuration id (a different dashboard object from the template email's), the hook's signing secret, and the Supabase OTP expiry the email states. Pure, so it can be tested.
 */
export function missingForRealAuthEmail(env: Record<string, string | undefined>): string[] {
  if (env.AUTH_EMAIL_MOCK_MODE !== "false") return [];
  const out: string[] = [];
  if (!env.TERMII_API_KEY) out.push("TERMII_API_KEY (required because AUTH_EMAIL_MOCK_MODE=false)");
  if (!env.TERMII_BASE_URL) out.push("TERMII_BASE_URL (required because AUTH_EMAIL_MOCK_MODE=false: the account-specific base URL from the Termii dashboard; there is no default)");
  if (!env.TERMII_EMAIL_OTP_CONFIGURATION_ID) out.push("TERMII_EMAIL_OTP_CONFIGURATION_ID (required because AUTH_EMAIL_MOCK_MODE=false: the OTP email configuration made on the Termii dashboard)");
  if (!env.SUPABASE_SEND_EMAIL_HOOK_SECRET) out.push("SUPABASE_SEND_EMAIL_HOOK_SECRET (required because AUTH_EMAIL_MOCK_MODE=false: Supabase signs every Send Email hook call with it)");
  return out;
}

/**
 * SMS hook duplicate-protection configuration (review finding 2, 16 Dec 2026). Pure, so it can be tested. The hook's ledger used to fall back to the per-process ledger silently whenever HOOK_LEDGER was anything but
 * "postgres", so a forgotten or mistyped variable weakened duplicate protection without a trace. Rules (exact values only; nothing is guessed):
 *  * live delivery (SMS_MOCK_MODE exactly "false"): HOOK_LEDGER must be "postgres" (shared ledger; needs the PROPOSED migration) or "memory" (per-process: one instance only, lost on restart); unset or any other value is FATAL;
 *    in PRODUCTION (NODE_ENV or APP_ENV says production) only "postgres" is allowed: "memory" is FATAL there and NOTHING overrides that (HOOK_LEDGER_SINGLE_INSTANCE, used in an earlier draft, is gone and authorises nothing);
 *    outside production "memory" is a warning (safe local development).
 *  * mock mode (the default, nothing is sent): never fatal, so local development and every existing test are unaffected; a typo or "postgres" is only WARNED about because the variable is ignored in mock mode.
 * Messages hold variable names, the migration name and a character count: never a value.
 */
export function hookLedgerIssues(env: Record<string, string | undefined>, production: boolean): { fatal: string[]; warnings: string[] } {
  const fatal: string[] = [], warnings: string[] = []; const v = env.HOOK_LEDGER; const known = v === "postgres" || v === "memory"; const live = env.SMS_MOCK_MODE === "false";
  if (!live) {
    if (v !== undefined && v !== "" && !known) warnings.push(`HOOK_LEDGER has an unrecognised value (${v.length} characters). It is ignored while SMS_MOCK_MODE is not "false", but live delivery will refuse to start until it is "postgres" or "memory".`);
    if (v === "postgres") warnings.push('HOOK_LEDGER=postgres is ignored while SMS_MOCK_MODE is not "false": the hook uses the per-process ledger and writes nothing to the database.');
    return { fatal, warnings };
  }
  if (!known) fatal.push('HOOK_LEDGER must be set explicitly because SMS_MOCK_MODE=false: "postgres" (shared ledger; needs migration 20261216100000 sms_hook_deliveries, currently PROPOSED and not applied)' + (production ? "; in production it must be postgres. " : ' or "memory" (per-process, outside production only: protects ONE instance and is lost on restart). ') + (v ? `It is set to an unrecognised value (${v.length} characters).` : "It is not set."));
  else if (v === "memory") {
    if (production) fatal.push("HOOK_LEDGER=memory is not allowed for live SMS in production: the shared PostgreSQL ledger is mandatory, and no other setting (including HOOK_LEDGER_SINGLE_INSTANCE) changes that. Use HOOK_LEDGER=postgres once the migration is approved and applied.");
    else warnings.push("HOOK_LEDGER=memory: duplicate protection covers this one process only (local development); a restart or a second instance can send the same webhook id twice.");
  }
  if (production && live && env.HOOK_LEDGER_SINGLE_INSTANCE !== undefined && env.HOOK_LEDGER_SINGLE_INSTANCE !== "") warnings.push("HOOK_LEDGER_SINGLE_INSTANCE is no longer used and authorises nothing.");
  return { fatal, warnings };
}

const ORG_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * R-01 (Day 107): the organisation contract. Every organisation-scoped administrator write (reversals, audit rows, support, analytics) stores CHIUBA_ORG_ID in a uuid column. The historical default
 * "chiuba-main" is NOT a uuid, so a deployment without the real organisation uuid answered HTTP 500 on every such write with a database parse error and no hint of the cause. This check is made on the RAW
 * environment, before any default is applied: production REQUIRES the value; any value that is set must be a uuid (a malformed value is refused in every environment); an unset value outside production is
 * allowed (local development) but warned about. No identifier is ever invented here.
 */
export function orgIdConfigIssue(env: Record<string, string | undefined>, production: boolean): { fatal: boolean; message: string } | null {
  const v = env.CHIUBA_ORG_ID;
  if (v === undefined || v === "") {
    return production
      ? { fatal: true, message: "CHIUBA_ORG_ID is required in production: set it to the organisation uuid (the org_id of the administrator roles). Without it every organisation-scoped administrator write fails." }
      : { fatal: false, message: "CHIUBA_ORG_ID is not set: organisation-scoped administrator writes (for example reversals) will fail with HTTP 500 against a database whose org_id columns are uuid. Set it to the organisation uuid." };
  }
  if (!ORG_UUID.test(v)) return { fatal: true, message: `CHIUBA_ORG_ID must be the organisation uuid (xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx); the configured value (${v.length} characters) is not a uuid.` };
  return null;
}

export function validateEnv(): void {
  const missing: string[] = [];

  for (const key of REQUIRED) {
    if (!process.env[key]) missing.push(key);
  }

  if (isProductionEnvironment()) {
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

  // Layer 18 security review — real gap found: this function already refuses
  // to boot production without VFD_WEBHOOK_SECRET set, but never checked that
  // mock mode is actually OFF. VFD_MOCK_MODE defaults to "true", and its only
  // existing check warns about the opposite direction (mock mode off outside
  // production) — nothing stopped a production deploy from silently running
  // with mock mode still on, which short-circuits webhook signature
  // verification to always return true (VFDPaymentProvider.ts) for every
  // inbound webhook. Same "crash loudly, don't half-boot" philosophy as the
  // missing-required-vars check above.
  if (isProductionEnvironment() && process.env.VFD_MOCK_MODE !== "false") {
    console.error("\n[ENV] ❌ VFD_MOCK_MODE must be explicitly \"false\" in production.");
    console.error("       Mock mode short-circuits webhook signature verification to always pass.");
    console.error("       Set VFD_MOCK_MODE=false and restart.\n");
    process.exit(1);
  }

  // Founder decision 2026-12-01: live KYC provider mode must not start without durable provider history. No fallback to memory; names only, no values.
  if (process.env.VFD_MOCK_MODE === "false" && (process.env.KYC_PROVIDER_HISTORY ?? "").trim().toLowerCase() !== "durable") {
    console.error("\n[ENV] ❌ Live KYC provider mode (VFD_MOCK_MODE=false) requires KYC_PROVIDER_HISTORY=durable.");
    console.error("       Durable provider-call history prevents lost attempts and duplicate paid calls after a restart.");
    console.error("       Set KYC_PROVIDER_HISTORY=durable (the kyc_provider_interactions table must exist) and restart.\n");
    process.exit(1);
  }

  // The mock OTP (000000), the mockOtp hint and registration auto-confirmation
  // are development-only. Refuse to boot a deployment whose OTP-related
  // environment is misconfigured or ambiguous (see otpMode.ts) — a sandbox or
  // production process must never come up with the bypass reachable.
  const otpProblem = otpModeConfigError();
  if (otpProblem) {
    console.error(`\n[ENV] ❌ ${otpProblem}`);
    console.error("       The mock OTP is development-only: OTP_MOCK_MODE=true requires APP_ENV=development.");
    console.error("       Fix the environment and restart.\n");
    process.exit(1);
  }

  // TRUST_PROXY decides which client IP the rate limiters see (see trustProxy.ts). A value that would let a caller choose its own
  // IP ("true") or that is not understood is refused rather than silently ignored.
  const trustProxy = parseTrustProxy(process.env.TRUST_PROXY);
  if (!trustProxy.ok) {
    console.error(`\n[ENV] ❌ ${trustProxy.reason}\n`);
    process.exit(1);
  }

  // Notification providers (Termii SMS/Email, Expo push) — deliberately
  // OPT-IN, unlike VFD's REQUIRED_IN_PRODUCTION above. VFD assumes
  // production always means live payments; that assumption doesn't hold
  // here, because Termii's Sender ID is still pending approval as of this
  // writing and production must be able to boot with SMS/EMAIL_MOCK_MODE
  // still "true" indefinitely. So: only demand real credentials for a
  // channel the moment someone actually flips that channel's own
  // *_MOCK_MODE to "false" — never just because NODE_ENV=production.
  missing.push(...missingForRealSms(process.env));
  missing.push(...missingForRealAuthEmail(process.env));
  if (process.env.EMAIL_MOCK_MODE === "false") {
    if (!process.env.TERMII_API_KEY)                  missing.push("TERMII_API_KEY (required because EMAIL_MOCK_MODE=false)");
    if (!process.env.TERMII_EMAIL_CONFIGURATION_ID)    missing.push("TERMII_EMAIL_CONFIGURATION_ID (required because EMAIL_MOCK_MODE=false)");
    if (!process.env.TERMII_EMAIL_TEMPLATE_ID)         missing.push("TERMII_EMAIL_TEMPLATE_ID (required because EMAIL_MOCK_MODE=false)");
  }
  if (process.env.AI_MOCK_MODE === "false") {
    if (!process.env.ANTHROPIC_API_KEY) missing.push("ANTHROPIC_API_KEY (required because AI_MOCK_MODE=false)");
  }
  // EXPO_ACCESS_TOKEN is deliberately not required even when PUSH_MOCK_MODE=false —
  // it's only needed if this Expo project has "Enhanced Security" (access-token-gated
  // push) turned on, which most projects don't. See notificationProviders.ts.
  if (missing.length > 0) {
    console.error("\n[ENV] ❌ Missing required environment variables:");
    missing.forEach(k => console.error(`       ${k}`));
    console.error("\n  Add these to your .env file and restart.\n");
    process.exit(1);
  }

  // Stage 3 Batch 5: the identity-hash key ring. Fail closed: an invalid ring never boots; production also requires an active, check-valued key and REQUIRE_KEYED. Names only, never key material.
  const hashIssue = identityHashBootIssue(process.env, isProductionEnvironment());
  if (hashIssue) {
    console.error("\n[ENV] ❌ Identity hashing is not configured safely:");
    hashIssue.problems.forEach(p => console.error(`       ${p}`));
    console.error("");
    process.exit(1);
  }

  // Stage 5 (F5-7): sanctions provider readiness. NOT a boot failure: the application can run safely without it (restricted mode): the mock is never used in production, a missing live provider makes
  // screening report "unavailable", and every sanctions-dependent clearance (onboarding, the Tier 1 grant) stays blocked. The report is loud so it cannot be missed.
  const sanctions = sanctionsReadiness(process.env);
  if (sanctions.production && !sanctions.ready) {
    console.error("\n[SANCTIONS] ⚠️  Production is running in RESTRICTED mode for sanctions-dependent verification:");
    sanctions.problems.forEach(p => console.error(`       ${p}`));
    console.error("       Sanctions screening is unavailable; no customer will be cleared until a live provider is registered and configured.\n");
  }

  const ledgerIssues = hookLedgerIssues(process.env, isProductionEnvironment());
  if (ledgerIssues.fatal.length > 0) { console.error("\n[ENV] ❌ SMS hook duplicate protection is not configured safely:"); ledgerIssues.fatal.forEach(m => console.error("       " + m)); console.error(""); process.exit(1); }
  ledgerIssues.warnings.forEach(m => console.warn("[ENV] ⚠️  " + m));

  const orgIssue = orgIdConfigIssue(process.env, isProductionEnvironment());
  if (orgIssue?.fatal) { console.error(`\n[ENV] ❌ ${orgIssue.message}\n`); process.exit(1); }
  if (orgIssue) console.warn(`[ENV] ⚠️  ${orgIssue.message}`);

  // Apply defaults for optional vars not set
  for (const [key, defaultValue] of Object.entries(OPTIONAL_WITH_DEFAULTS)) {
    if (!process.env[key]) process.env[key] = defaultValue;
  }

  // Warn about production risks in non-production
  if (!isProductionEnvironment()) {
    if (process.env.VFD_MOCK_MODE !== "true") {
      console.warn("[ENV] ⚠️  VFD_MOCK_MODE is false in a non-production environment");
    }
  }
}
