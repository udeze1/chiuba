// One definition of "this process is production", used by the readiness gate, env validation and the boot normaliser.
//
// Why: the safety gates used to key on `NODE_ENV === "production"` alone. A production deployment with NODE_ENV unset, "Production", " production" or another
// value (but APP_ENV=production) silently skipped every blocker. Production is now declared by EITHER variable, compared trimmed and case-insensitively. This only
// ever makes a boot STRICTER; development and test (neither variable says production) are untouched, and no existing production check was loosened.
//
// Residual limit (cannot be closed in code): a production deployment that sets neither variable to "production" is indistinguishable from development.
// docs/HOSTED_SETTINGS_CHECKLIST.md lists both variables as required hosted settings.

type EnvSource = Record<string, string | undefined>;
const norm = (v: string | undefined) => (v ?? "").trim().toLowerCase();

export function isProductionEnvironment(env: EnvSource = process.env): boolean {
  return norm(env.NODE_ENV) === "production" || norm(env.APP_ENV) === "production";
}

/**
 * Makes every NODE_ENV-keyed check in the codebase see "production" when production is declared by either variable (unset, "Production", " production ",
 * "development", anything else). Returns what it changed so the caller can log it. Never changes anything for a non-production process.
 */
export function normalizeProductionEnvironment(env: EnvSource = process.env): { changed: boolean; from: string | undefined } {
  if (!isProductionEnvironment(env) || env.NODE_ENV === "production") return { changed: false, from: env.NODE_ENV };
  const from = env.NODE_ENV;
  env.NODE_ENV = "production";
  return { changed: true, from };
}

/** NODE_ENV values the project recognises; anything else (with no APP_ENV=production) is worth a warning, not a refusal. */
export const KNOWN_NODE_ENVS = ["development", "test", "production"] as const;

/**
 * True when a process must NOT hand raw error text or a stack trace to a caller: production, and also a deployed staging or sandbox (a public URL in front of a real database).
 * Stricter than isProductionEnvironment only for APP_ENV=staging|sandbox; a developer machine (APP_ENV=development or unset) is unchanged.
 */
export function hidesErrorDetail(env: EnvSource = process.env): boolean {
  return isProductionEnvironment(env) || ["staging", "sandbox"].includes(norm(env.APP_ENV));
}
