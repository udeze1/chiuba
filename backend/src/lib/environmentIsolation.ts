// Environment isolation: the rules that keep the Developer Edition and
// Production from touching each other.
//
// One codebase serves every environment. What makes an environment what it is
// is configuration, and this file is the single place that says which
// configurations are allowed together. Everything here is a pure function of
// the environment variables, so it is unit-tested and also checked at boot
// (index.ts) before the server accepts a request.
//
//   Developer Edition  APP_ENV=development
//     - may only talk to a Supabase project registered below as a developer
//       project (or a local one), never to an unknown or production project;
//     - may never move real money: the payment provider must be in mock mode,
//       or pointed at the provider's own sandbox host;
//     - is the only environment where the developer tools (DEV_TOOLS_ENABLED)
//       can exist.
//   Production         APP_ENV=production
//     - may never use a developer project, developer tools, or the rate-limit
//       bypass.
//   sandbox / staging  never get developer tools.
//
// Adding a developer Supabase project is a code change to DEVELOPER_SUPABASE_REFS
// below, so it is reviewed, not an environment variable anyone can set.

// Supabase project refs that are Developer Edition databases (the ref is the
// first label of https://<ref>.supabase.co). The first and so far only one is
// "Chiuba-dev" (see docs/INFRASTRUCTURE_ARCHITECTURE.md). A production project
// must NEVER be added here. The second entry is "Chiuba DevTest" (created 2026-12-24), the isolated
// development/testing project used for device tests; it is a developer database and is refused in production.
export const DEVELOPER_SUPABASE_REFS: readonly string[] = ["pjvspgmciblnmmulkena", "iacvderjztnbexywauie"];

// FD-13: projects that are listed above only because they are developer databases TODAY but are reserved to become production.
// A development-mode process may boot against one only by a deliberate, per-process acknowledgement (ACK_RESERVED_PROJECT=<exact ref>),
// and never with developer tools. Normal device and mock-OTP testing uses the DevTest project and needs no acknowledgement.
export const RESERVED_FUTURE_PRODUCTION_SUPABASE_REFS: readonly string[] = ["pjvspgmciblnmmulkena"];

// Hosts of the payment provider that are its own sandbox, where no real money moves.
export const PROVIDER_SANDBOX_HOSTS: readonly string[] = ["api-devapps.vfdbank.systems"];

import { isProductionEnvironment } from "./productionEnvironment";

export type AppEnv = "development" | "sandbox" | "staging" | "production";
export const APP_ENVS: readonly AppEnv[] = ["development", "sandbox", "staging", "production"];

export type EnvSource = Record<string, string | undefined>;

export function supabaseProjectRef(url: string | undefined): string | null {
  if (!url) return null;
  try {
    const host = new URL(url).hostname;
    const m = /^([a-z0-9]{20})\.supabase\.(co|in)$/i.exec(host);
    return m ? m[1].toLowerCase() : null;
  } catch {
    return null;
  }
}

function isLocalSupabase(url: string | undefined): boolean {
  try {
    const host = new URL(url ?? "").hostname;
    return host === "localhost" || host === "127.0.0.1" || host === "host.docker.internal";
  } catch {
    return false;
  }
}

export function hostOf(url: string | undefined): string | null {
  try { return new URL(url ?? "").hostname.toLowerCase(); } catch { return null; }
}

export function appEnvOf(env: EnvSource): AppEnv | null {
  const v = env.APP_ENV;
  return (APP_ENVS as readonly string[]).includes(v ?? "") ? (v as AppEnv) : null;
}

export interface IsolationResult { errors: string[]; warnings: string[] }

export function evaluateIsolation(env: EnvSource): IsolationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  // A process running with NODE_ENV=production is production for isolation purposes even if
  // APP_ENV was left unset, so the production rules can never be skipped by omitting it.
  const declared = appEnvOf(env);
  const appEnv: AppEnv | null = declared ?? (isProductionEnvironment(env) ? "production" : null);
  const ref = supabaseProjectRef(env.SUPABASE_URL);
  const isDeveloperProject = ref !== null && DEVELOPER_SUPABASE_REFS.includes(ref);
  const devTools = env.DEV_TOOLS_ENABLED === "true";

  // Developer tools exist only in the Developer Edition.
  if (devTools && declared !== "development") {
    errors.push(`DEV_TOOLS_ENABLED=true is only allowed when APP_ENV=development (APP_ENV is ${declared ? `"${declared}"` : "not set"}). Developer tools can create test money and rewrite cycle dates; they must never run anywhere else.`);
  }
  if (devTools && env.NODE_ENV === "production") {
    errors.push("DEV_TOOLS_ENABLED=true is not allowed when NODE_ENV=production.");
  }

  if (appEnv === "development") {
    // Which database. Only a registered developer project or a local one.
    if (!isDeveloperProject && !isLocalSupabase(env.SUPABASE_URL)) {
      errors.push(
        `APP_ENV=development but SUPABASE_URL${ref ? ` (project ${ref})` : ""} is not a registered developer database. ` +
        "The Developer Edition may only use a project listed in DEVELOPER_SUPABASE_REFS (backend/src/lib/environmentIsolation.ts) or a local Supabase. " +
        "This stops a development process from being pointed at a production database by mistake."
      );
    }
    // FD-13: a registered developer project that is reserved to become production needs a deliberate acknowledgement, and never developer tools.
    if (ref !== null && RESERVED_FUTURE_PRODUCTION_SUPABASE_REFS.includes(ref)) {
      if ((env.ACK_RESERVED_PROJECT ?? "").trim().toLowerCase() !== ref) {
        errors.push(
          `APP_ENV=development but SUPABASE_URL is project ${ref}, which is reserved to become the production database. Use the DevTest project for development and device testing. ` +
          "A deliberate one-off run against the reserved project needs ACK_RESERVED_PROJECT set to exactly that project ref."
        );
      } else if (devTools) {
        errors.push(`DEV_TOOLS_ENABLED=true is never allowed against the reserved project ${ref}, even when acknowledged: the developer tools create test money and rewrite cycle dates.`);
      } else {
        warnings.push(`ACK_RESERVED_PROJECT acknowledged: this Developer Edition process is writing test data into ${ref}, the project reserved for production.`);
      }
    }
    // Which money. Mock, or the provider's own sandbox, never a live endpoint.
    const mock = env.VFD_MOCK_MODE !== "false";   // unset counts as mock (env.ts defaults it to "true")
    if (!mock) {
      const host = hostOf(env.VFD_BASE_URL);
      if (!host || !PROVIDER_SANDBOX_HOSTS.includes(host)) {
        errors.push(
          `APP_ENV=development with VFD_MOCK_MODE=false requires VFD_BASE_URL to be the provider's sandbox host (${PROVIDER_SANDBOX_HOSTS.join(", ")}); got ${host ? `"${host}"` : "nothing"}. ` +
          "The Developer Edition must never be able to initiate a real payment."
        );
      }
    }
    // Messages to real people are not money, so this warns rather than blocks.
    for (const [key, label] of [["SMS_MOCK_MODE", "SMS"], ["EMAIL_MOCK_MODE", "email"], ["PUSH_MOCK_MODE", "push"]] as const) {
      if (env[key] === "false") warnings.push(`${key}=false: the Developer Edition will send real ${label} messages to real recipients.`);
    }
  }

  if (appEnv === "production") {
    if (isDeveloperProject) errors.push(`APP_ENV=production but SUPABASE_URL is a registered developer database (${ref}). Production must use its own, separate project.`);
    if (isLocalSupabase(env.SUPABASE_URL)) errors.push("APP_ENV=production but SUPABASE_URL is a local database.");
    if (env.RATE_LIMIT_DEV_BYPASS === "true") errors.push("RATE_LIMIT_DEV_BYPASS=true must not be set in production.");
    if (env.OTP_MOCK_MODE === "true") errors.push("OTP_MOCK_MODE=true must not be set in production.");
    if (env.VFD_MOCK_MODE !== "false") errors.push("VFD_MOCK_MODE must be \"false\" in production.");
    for (const key of ["SMS_MOCK_MODE", "EMAIL_MOCK_MODE", "PUSH_MOCK_MODE"]) {
      if (env[key] === "true") warnings.push(`${key}=true in production: that channel will not really deliver.`);
    }
  }

  return { errors, warnings };
}

// True only when this process is a correctly isolated Developer Edition that has
// switched its developer tools on. The tools' routes are mounted only when this
// is true, and every tool re-checks it on each request.
export function developerToolsAllowed(env: EnvSource = process.env): boolean {
  return appEnvOf(env) === "development" && env.NODE_ENV !== "production" && env.DEV_TOOLS_ENABLED === "true" && evaluateIsolation(env).errors.length === 0;
}

// Called once at boot, before the server binds. Refuses to start on a forbidden combination.
export function enforceEnvironmentIsolation(env: EnvSource = process.env, exit: (code: number) => never = (c) => process.exit(c)): void {
  const { errors, warnings } = evaluateIsolation(env);
  for (const w of warnings) console.warn(`[ENV ISOLATION] warning: ${w}`);
  if (errors.length > 0) {
    console.error("\n[ENV ISOLATION] ❌ Refusing to start: this configuration mixes environments.\n");
    for (const e of errors) console.error(`  - ${e}`);
    console.error("\n  See docs/DEVELOPER_EDITION.md.\n");
    exit(1);
  }
}

export function environmentSummary(env: EnvSource = process.env) {
  const appEnv = appEnvOf(env);
  return {
    appEnv: appEnv ?? "unspecified",
    edition: appEnv === "development" ? "developer" : appEnv === "production" ? "production" : appEnv ?? "unspecified",
    nodeEnv: env.NODE_ENV ?? "unspecified",
    databaseProject: supabaseProjectRef(env.SUPABASE_URL) ?? (isLocalSupabase(env.SUPABASE_URL) ? "local" : "unknown"),
    databaseIsDeveloperProject: (supabaseProjectRef(env.SUPABASE_URL) ?? "") !== "" && DEVELOPER_SUPABASE_REFS.includes(supabaseProjectRef(env.SUPABASE_URL)!),
    paymentProvider: env.VFD_MOCK_MODE === "false" ? "live-endpoint" : "mock",
    developerTools: developerToolsAllowed(env),
  };
}
