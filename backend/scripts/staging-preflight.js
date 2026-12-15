#!/usr/bin/env node
// STAGING PREFLIGHT (15 December 2026). Reads the CURRENT process environment and says whether it is a safe, consistent STAGING configuration.
// Prints variable NAMES and verdicts only, never a value (values are not even held in a variable that is printed). No network, no database, no provider.
// Run it with the staging variables loaded into the shell (never paste secrets into a chat). BLOCK = do not deploy; DECIDE = founder decision recorded as open.
"use strict";
const HEX64 = /^[0-9a-fA-F]{64}$/;
const DEV_REF = "pjvspgmciblnmmulkena";
function evaluate(env) {
  const block = [], decide = [], ok = [];
  const set = k => typeof env[k] === "string" && env[k].trim() !== "";
  const is = (k, v) => (env[k] ?? "").trim() === v;
  const need = (k, why) => (set(k) ? ok.push(k + " is set") : block.push(k + " is missing (" + why + ")"));
  const mustEmpty = (k, why) => (set(k) ? block.push(k + " must NOT be set in staging (" + why + ")") : ok.push(k + " is empty, as required"));
  const mustBe = (k, v, why) => (is(k, v) ? ok.push(k + "=" + v) : block.push(k + " must be exactly \"" + v + "\" (" + why + ")"));

  mustBe("NODE_ENV", "development", "a mock-mode staging cannot be NODE_ENV=production, which demands live provider credentials and refuses mocks");
  mustBe("APP_ENV", "staging", "keeps the mock OTP, mock funding and developer tools OFF and makes error responses hide detail");
  mustBe("SCHEDULER_ENABLED", "false", "the scheduler stays off in staging");
  mustBe("TRUST_PROXY", "1", "one load balancer in front; otherwise every customer shares one rate-limit bucket");
  if (set("OTP_MOCK_MODE") && !is("OTP_MOCK_MODE", "false")) block.push("OTP_MOCK_MODE must be \"false\" or unset (true is refused at boot outside APP_ENV=development)"); else ok.push("OTP_MOCK_MODE is off");
  for (const k of ["SMS_MOCK_MODE", "AUTH_EMAIL_MOCK_MODE", "EMAIL_MOCK_MODE", "PUSH_MOCK_MODE", "VFD_MOCK_MODE"]) mustBe(k, "true", "no real delivery or provider call in staging");
  for (const k of ["WHATSAPP_MOCK_MODE", "SANCTIONS_MOCK_MODE", "GEO_MOCK_MODE", "AI_MOCK_MODE"]) { if (is(k, "false")) block.push(k + " is \"false\": a live integration would run (unset means mock)"); else ok.push(k + " is mock (or unset)"); }
  for (const k of ["RATE_LIMIT_DEV_BYPASS", "DEV_TOOLS_ENABLED", "RECOVERY_EMAIL_CHANNEL_TEST", "PHONE_CHANGE_NATIVE_VERIFIED", "PRODUCTION_READINESS_ATTESTED"]) mustEmpty(k, "a development bypass or production attestation");
  for (const k of ["TERMII_API_KEY", "VFD_CLIENT_ID", "VFD_CLIENT_SECRET", "VFD_WEBHOOK_SECRET", "ANTHROPIC_API_KEY", "EXPO_ACCESS_TOKEN"]) mustEmpty(k, "a live-provider credential: with none present a real call is impossible even if a switch is flipped by mistake");
  if (set("AI_EXTERNAL_ESCALATION_ENABLED") && is("AI_EXTERNAL_ESCALATION_ENABLED", "true")) block.push("AI_EXTERNAL_ESCALATION_ENABLED=true would page people externally");
  need("SUPABASE_URL", "the database"); need("SUPABASE_SERVICE_ROLE_KEY", "the backend's database key");
  if (set("SUPABASE_URL")) { if ((env.SUPABASE_URL || "").includes(DEV_REF)) ok.push("SUPABASE_URL points at the Chiuba_dev project"); else block.push("SUPABASE_URL does not point at the Chiuba_dev project: staging must never use another project"); }
  if (!set("SUPABASE_PUBLISHABLE_KEY") && !set("SUPABASE_ANON_KEY")) block.push("SUPABASE_PUBLISHABLE_KEY (or SUPABASE_ANON_KEY) is missing: email change and caller-scoped calls need the public key"); else ok.push("a public Supabase key is set");
  for (const k of ["STATEMENT_ENCRYPTION_KEY", "SUPPORT_CONTENT_ENCRYPTION_KEY"]) { if (!set(k)) block.push(k + " is missing (64 hex characters; without it statements fail or support text is stored in plain)"); else if (!HEX64.test(env[k].trim())) block.push(k + " is not exactly 64 hexadecimal characters"); else ok.push(k + " is set and well-formed"); }
  if (!set("CORS_ALLOWED_ORIGINS")) decide.push("CORS_ALLOWED_ORIGINS is empty: only the native app and local origins work; set the ops dashboard origin if it will be used against staging");
  // Controls that are ON by default only when NODE_ENV=production: staging must opt in, or the controls under test are not the production ones.
  for (const [k, why] of [["ADMIN_REQUIRE_MFA", "admin sign-in without a second factor"], ["KYC_TIER_GATE_ENFORCED", "verified-identity money gate"], ["RECOVERY_CONTACT_REQUIRED", "recovery-contact requirement"]]) { if (is(k, "true")) ok.push(k + "=true"); else decide.push(k + " is not \"true\": " + why + " is OFF in staging (founder decision)"); }
  const th = Number(env.ADMIN_APPROVAL_THRESHOLD_NGN); if (set("ADMIN_APPROVAL_THRESHOLD_NGN") && Number.isFinite(th) && th > 0) ok.push("ADMIN_APPROVAL_THRESHOLD_NGN is a positive threshold"); else decide.push("ADMIN_APPROVAL_THRESHOLD_NGN is unset or 0: dual approval of large admin actions is OFF in staging (production default is 100000)");
  // Hooks: secrets are only needed when the matching mock switch is turned off; in staging they are optional and must not be real-delivery enablers.
  if (!set("SUPABASE_SEND_SMS_HOOK_SECRET") || !set("SUPABASE_SEND_EMAIL_HOOK_SECRET")) decide.push("a hook secret is empty: the matching hook answers 500 'not configured' until the dashboard hook exists and its secret is entered (expected before the hooks are created)");
  return { block, decide, ok };
}
module.exports = { evaluate };
if (require.main === module) {
  const r = evaluate(process.env);
  console.log("STAGING PREFLIGHT (names and verdicts only; no value printed)");
  for (const l of r.ok) console.log("  ok      " + l);
  for (const l of r.decide) console.log("  DECIDE  " + l);
  for (const l of r.block) console.log("  BLOCK   " + l);
  console.log(r.block.length ? "RESULT: BLOCKED (" + r.block.length + ")" : "RESULT: no blocking problem (" + r.decide.length + " open decision(s)). This is a configuration check, not a readiness claim.");
  process.exit(r.block.length ? 1 : 0);
}
