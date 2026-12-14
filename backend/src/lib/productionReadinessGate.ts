// ── Production Readiness Gate ────────────────────────────────────────────────
//
// Phase 9 of the Onboarding Remediation / production-infrastructure plan.
// Purpose (the plan's own words): "CHiUBA should not accidentally ship an
// unfinished financial system because we forgot something." Not bureaucracy —
// a last line of defense against booting a real, money-moving deployment on
// top of a checklist item that was never actually resolved.
//
// Runs once, at boot, called from index.ts right after validateEnv() (Layer
// 19) and before any other import executes. Layered strictly ON TOP of
// validateEnv() — it never duplicates or re-implements what that function
// already enforces (required vars present, VFD_MOCK_MODE explicitly "false"
// in production, VFD_WEBHOOK_SECRET required). This file only adds checks
// validateEnv() structurally cannot express.
//
// A complete no-op outside production — every check below is skipped
// entirely when NODE_ENV !== "production", so this can never interfere with
// normal development (Phase 9's own requirement).
//
// Two categories of check, and they are NOT the same kind of thing:
//
// 1. AUTOMATED — verifiable directly from config at boot. These fail loudly
//    (process.exit(1)) with no way to override them, same discipline as
//    validateEnv().
//
// 2. ATTESTED — real go-live blockers (see docs/PRODUCTION_READINESS.md §22)
//    that CANNOT be verified from inside this process: whether a genuinely
//    separate production Supabase project is in use (vs. the known dev one),
//    whether the service-role key was actually rotated, whether Supabase
//    Auth's SMS provider is really enabled with real credentials, whether
//    VFD credentials have been tested against a live call and not just typed
//    into an env var, whether RLS was independently re-verified on this
//    specific project. No amount of code can check "did a human actually do
//    this." Rather than silently trusting NODE_ENV=production to mean all of
//    that happened, or building a fake check that can't actually verify
//    anything, each item requires an explicit, individually-named entry in
//    PRODUCTION_READINESS_ATTESTED — a deliberate, visible commitment, not a
//    rubber stamp. Missing even one blocks boot, and the full list — pass or
//    fail — is always printed, so it reads as a real checklist in the boot
//    log, not a boolean nobody looks at again.

// The one Supabase project this codebase has ever had, self-described as
// dev-tier by its own name ("Chiuba-dev" — docs/INFRASTRUCTURE_ARCHITECTURE.md
// §1). Hardcoded, not pattern-matched, deliberately: guessing at "looks like
// a dev URL" would be fragile and either miss real mistakes or false-positive
// on a legitimate new project. This one specific, known-bad value is a
// zero-false-positive safety net against the single worst mistake this gate
// can prevent — production accidentally pointed at the shared dev database,
// alongside every mock-mode test account this project's history has ever
// created (docs/PRODUCTION_READINESS.md §5).
// Pure and side-effect-free on import (a constants file and a function library), so they do not disturb the "before any other import" rule.
import { ENABLE_GROUP_INVITATIONS } from "../config/groupSavingsConfig";
import { linkConfigReadiness, loadLinkPlatformConfig } from "./inviteRouting";

import { pepperProblem } from "./pinVerifier";

const KNOWN_DEV_SUPABASE_URL = "https://pjvspgmciblnmmulkena.supabase.co";

type AttestationItem = { id: string; description: string };

// Kept in sync with docs/PRODUCTION_READINESS.md §22 — each entry here is a
// 🔴/🟠 item from that list which this codebase has no way to verify itself.
const REQUIRED_ATTESTATIONS: AttestationItem[] = [
  {
    id: "separate-prod-supabase-project",
    description: "SUPABASE_URL points at a genuinely separate production project, not the known dev one (belt-and-suspenders with the automated check above)",
  },
  {
    id: "service-role-key-rotated",
    description: "SUPABASE_SERVICE_ROLE_KEY was freshly rotated for this launch, not reused from development",
  },
  {
    id: "schema-regenerated",
    description: "schema.ts was regenerated against this production project's final schema",
  },
  {
    id: "supabase-auth-sms-provider-enabled",
    description: "Supabase Auth's own SMS provider (e.g. Twilio) is enabled with real, paid credentials — real OTP delivery will actually work, not just pass validation",
  },
  {
    id: "rls-reverified-on-prod-project",
    description: "RLS has been independently re-verified enabled on THIS specific Supabase project (RLS state does not carry over via migration replay — docs/PRODUCTION_READINESS.md §10)",
  },
  {
    id: "vfd-credentials-tested-live",
    description: "VFD credentials have been tested against a real live/sandbox call, not just typed into an env var — presence alone doesn't mean they're correct",
  },
  {
    id: "database-backups-verified",
    description: "Automated backups are enabled on THIS production project (daily backups, and point-in-time recovery if the plan offers it) AND a restore has actually been tested from one (docs/BACKUP_AND_RECOVERY_RUNBOOK.md)",
  },
  {
    id: "uptime-monitor-configured",
    description: "An external uptime monitor checks GET /health at least every minute and alerts a named person, and the host restarts the process on GET /health/live (docs/PRODUCTION_RELIABILITY_2026-10-27.md)",
  },
  {
    id: "decision-snapshots-verified",
    description: "Decision Snapshots release verification is complete (docs/CHiUBA_REAL_DEVICE_TESTING.md, \"Decision Snapshots — Mandatory Pre-Release Verification\"): migration 20261101100000 confirmed on THIS production database, the application decision paths tested with the switch on, the Trust gap check scheduled and running, retention/explanation-access decisions resolved, and ENABLE_DECISION_SNAPSHOTS=true in this release configuration",
  },
  {
    id: "rollback-tag-created",
    description: "A git tag/checkpoint has been created at this exact deploy commit, so this release can be identified and rolled back to if needed",
  },
];

import { isProductionEnvironment } from "./productionEnvironment";
import { pinResetSafeguard, APPROVED_CONTACT_CHANNELS } from "./pinResetSafeguard";

// ── Activation approval (docs/launch/CHIUBA_LAUNCH_TRIGGER_REGISTER.md) ─────────────────────────────────────────────────────────────────────────────────────────
// Founder rule: no feature, intelligence consumer, financial-decision mechanism or optional capability may switch itself on because users started using Chiuba, and "no automatic activation is assumed to be
// authorised". User activity may create evidence and records; it never grants permission. In production, therefore, ANY of the switches below that is "true" must ALSO be named in
// LAUNCH_ACTIVATIONS_APPROVED (comma-separated switch names): a deliberate, visible, individually named approval, exactly like PRODUCTION_READINESS_ATTESTED. A switch that is on without that name refuses the boot.
// Naming a switch here never turns it on: approval and activation are separate acts (the switch itself must still be set). The list is hard-coded to keep this file import-light; a test ties it to the real switch definitions.
export const ACTIVATION_SWITCHES: readonly string[] = [
  "INTELLIGENCE_AUTO_ACTIVATION",
  "OBLIGATION_RESOLVER_REMOVAL", "OBLIGATION_RESOLVER_RANKING", "OBLIGATION_RESOLVER_GROUP_BEHAVIOR", "OBLIGATION_RESOLVER_GROUP_HEALTH", "OBLIGATION_RESOLVER_PROMOTION", "OBLIGATION_RESOLVER_EARLY_PAYOUT",
  "OBLIGATION_RESOLVER_OBSERVE", "TRUST_THREE_STATE_ENFORCEMENT",
  "ENABLE_DECISION_SNAPSHOTS", "ENABLE_DECISION_EXPLANATIONS", "INTELLIGENCE_EVALUATION_LOG", "AI_EXTERNAL_ESCALATION_ENABLED",
  "CONSENT_WITHDRAWAL_ENABLED",                                       // B2-04: counsel-blocked consent withdrawal route (routes/consentRights.ts); OFF by default
  "OUTWARD_FEE_RETRY_ENABLED", "SUSPENSE_EXTERNAL_REFUND_ENABLED",
  "STR_RECONCILIATION_ENABLED",                                        // W46: scheduled missed-STR-draft reconciliation; OFF by default; cadence and recipient are founder decision D-W44-1
  "EMERGENCY_FUND_ENABLED",                                           // V1 scope: the Emergency Fund is NOT part of V1; OFF by default and never on in production without the founder's explicit approval   // R-01 (Day 107): fee retry (Day 104) and the corrected external suspense refund; both OFF by default, and in production neither may be on unless named in LAUNCH_ACTIVATIONS_APPROVED
];
/** The activation switches that are ON but not individually approved. Pure. */
export function unapprovedActivations(env: Record<string, string | undefined> = process.env): string[] {
  const approved = new Set((env.LAUNCH_ACTIVATIONS_APPROVED ?? "").split(",").map(x => x.trim()).filter(Boolean));
  return ACTIVATION_SWITCHES.filter(k => env[k] === "true" && !approved.has(k));
}

function fail(lines: string[]): never {
  console.error("\n[READINESS GATE] ❌ Production boot refused.\n");
  lines.forEach(l => console.error(`  ${l}`));
  console.error("\n  See docs/PRODUCTION_READINESS.md for the full checklist.\n");
  process.exit(1);
}

export function runProductionReadinessGate(): void {
  // Production is declared by NODE_ENV OR APP_ENV (trimmed, case-insensitive): an unset, miscapitalised or different NODE_ENV can no longer skip the gate.
  if (!isProductionEnvironment()) return; // zero interference with development and test

  // ── Automated check: refuse the one known-catastrophic misconfiguration ──
  if (process.env.SUPABASE_URL === KNOWN_DEV_SUPABASE_URL) {
    fail([
      "SUPABASE_URL is the known development project — production must not run",
      "against the same database as every dev/test session this project has",
      "ever had (docs/PRODUCTION_READINESS.md §5, §7). Point it at a real,",
      "separate production Supabase project.",
    ]);
  }

  // ── Automated check: rate-limit dev bypass must never reach production ──
  // Phase 10 — rateLimiter.ts's isDevBypassActive() already hard-gates on
  // NODE_ENV !== "production" and can never be defeated by this flag alone.
  // This is defense in depth on top of that, not instead of it: refuse to
  // even boot if RATE_LIMIT_DEV_BYPASS was left "true" in a production
  // environment at all, since that's a real misconfiguration signal
  // regardless of whether the flag itself would have been honored.
  if (process.env.RATE_LIMIT_DEV_BYPASS === "true") {
    fail([
      "RATE_LIMIT_DEV_BYPASS is set to \"true\" in a production environment.",
      "This flag exists only to ease repeated manual testing in development —",
      "rateLimiter.ts's own bypass check already refuses to honor it in",
      "production, but its presence here means this environment's variables",
      "were not cleanly separated from a dev configuration. Remove it before",
      "deploying to production.",
    ]);
  }

  // ── Automated check: no activation switch may be on without an individual, named approval (the founder's launch rule) ──
  const unapproved = unapprovedActivations(process.env);
  if (unapproved.length > 0) {
    fail([
      "These activation switches are \"true\" but not approved by name in LAUNCH_ACTIVATIONS_APPROVED:",
      ...unapproved.map(k => `  ${k}`),
      "",
      "No feature, intelligence consumer or financial-decision mechanism may switch itself on because users arrive. Review each entry in",
      "docs/launch/CHIUBA_LAUNCH_TRIGGER_REGISTER.md, and only after the founder has explicitly approved a permitted activation, name it in",
      "LAUNCH_ACTIVATIONS_APPROVED. Otherwise remove the switch (default off). Approval is never assumed.",
    ]);
  }

  // ── Automated check: transaction authorisation must be enforced in production ──
  if (process.env.TRANSACTION_AUTH_ENFORCED === "false") {
    fail([
      "TRANSACTION_AUTH_ENFORCED is \"false\" in a production environment.",
      "That switch exists only for development: with it off, payments would not require the Transaction PIN or biometric authorisation. Remove it.",
    ]);
  }

  // ── Automated check: the account-PIN pepper must exist (otherwise every money route would answer "unavailable") ──
  const pepperIssue = pepperProblem(process.env);
  if (pepperIssue) {
    fail([
      `The account PIN pepper is not usable: ${pepperIssue}.`,
      "Set PIN_PEPPER_V1 (32+ random bytes) and PIN_PEPPER_CURRENT=1 in the production secret manager, never in the database or the app.",
    ]);
  }

  // ── Automated check: the two at-rest encryption keys must be well formed ──
  // They are used only when a statement is generated or a support ticket is written, so a wrong-length key would otherwise pass
  // the boot and fail in front of a customer. SUPPORT_CONTENT_ENCRYPTION_KEY is required (validateEnv); STATEMENT_ENCRYPTION_KEY
  // may be absent (a deployment can launch without Download Statement) but is reported, and refused if present and malformed.
  // The values are never printed.
  const badKeys = ["SUPPORT_CONTENT_ENCRYPTION_KEY", "STATEMENT_ENCRYPTION_KEY"].filter(k => process.env[k] && !/^[0-9a-fA-F]{64}$/.test(process.env[k]!));
  if (badKeys.length > 0) {
    fail(["These keys must be exactly 64 hexadecimal characters (32 bytes):", ...badKeys.map(k => `  ${k}`)]);
  }
  if (!process.env.STATEMENT_ENCRYPTION_KEY) {
    console.warn("[READINESS GATE] ⚠️  STATEMENT_ENCRYPTION_KEY is not set: Download Statement requests will fail until it is (64 hex characters).");
  }

  // ── Automated check: invitation-link platform settings (lib/inviteRouting.ts) ──
  // A value that is present but malformed is ignored by the redirect and the association files, which would quietly switch part of the
  // invitation journey off, so it refuses the boot. A value that is simply absent is only a problem once invitations are switched on:
  // then the journey needs the store addresses, the Apple team id, the bundle ids, the Android package names and the signing
  // fingerprints, and boot is refused until they are all there. With invitations off, absence is just reported. Values are never printed.
  const linkReadiness = linkConfigReadiness(loadLinkPlatformConfig());
  if (linkReadiness.problems.length > 0) {
    fail(["These invitation-link settings are present but malformed (they would be ignored):", ...linkReadiness.problems.map(p => `  ${p}`)]);
  }
  if (linkReadiness.missing.length > 0) {
    if (ENABLE_GROUP_INVITATIONS) {
      fail(["Group invitations are switched on, but these invitation-link settings are not set:", ...linkReadiness.missing.map(m => `  ${m}`)]);
    }
    console.warn(`[READINESS GATE] ⚠️  Invitation-link settings not set (invitations are off): ${linkReadiness.missing.join(", ")}`);
  }

  // ── Automated check: Decision Snapshots must be ON in a production release (register D-S2-09; docs/CHiUBA_REAL_DEVICE_TESTING.md) ──
  // Activation is a mandatory, explicit release-gate action. A production boot with the switch off (or unset) would silently ship without decision
  // records, which the release rule forbids, so it refuses to boot. This only ever applies when NODE_ENV=production; development is untouched.
  if (process.env.ENABLE_DECISION_SNAPSHOTS !== "true") {
    fail([
      "ENABLE_DECISION_SNAPSHOTS is not \"true\" in a production environment.",
      "Decision Snapshots are a mandatory release requirement (docs/CHiUBA_REAL_DEVICE_TESTING.md, \"Decision Snapshots — Mandatory Pre-Release",
      "Verification\"). Complete that verification, confirm migration 20261101100000 is on this production database, and enable the switch through the",
      "approved release procedure. A release must not ship without it, and must not silently ship with it off.",
    ]);
  }

  // ── Attested checks: real blockers this process cannot verify itself ────
  const attestedRaw = process.env.PRODUCTION_READINESS_ATTESTED ?? "";
  const attested = new Set(
    attestedRaw.split(",").map(s => s.trim()).filter(Boolean)
  );
  const missing = REQUIRED_ATTESTATIONS.filter(item => !attested.has(item.id));

  if (missing.length > 0) {
    fail([
      "The following production-readiness items have not been attested via",
      "PRODUCTION_READINESS_ATTESTED (a comma-separated list of item ids).",
      "Each one is a real go-live blocker this codebase cannot verify on its",
      "own — only a human can confirm it actually happened:",
      "",
      ...missing.map(item => `  [ ] ${item.id} — ${item.description}`),
      "",
      "Set PRODUCTION_READINESS_ATTESTED once every item above is genuinely",
      "true, not before. Adding an id you haven't actually verified defeats",
      "the entire point of this gate.",
    ]);
  }

  // Founder decision 8 December 2026: production must not run while account recovery is unusable. No environment variable or attestation overrides this.
  if (pinResetSafeguard.reviewOnly || APPROVED_CONTACT_CHANNELS.length === 0) {
    fail([
      "Account recovery is unusable: every forgotten-PIN reset goes to review and no review can be approved",
      "(lib/pinResetSafeguard.ts). A tested recovery route and the founder's decision are required before",
      "production may start.",
    ]);
  }

  // Always printed on a successful production boot — a visible, standing
  // record in the boot log of exactly what this deploy is vouching for,
  // not a boolean nobody looks at again.
  console.log("\n[READINESS GATE] ✅ Production readiness gate passed.");
  console.log("  Attested for this deploy:");
  REQUIRED_ATTESTATIONS.forEach(item => console.log(`  [x] ${item.id} — ${item.description}`));
  console.log("");
}
