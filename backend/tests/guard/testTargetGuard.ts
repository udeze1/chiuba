import fs from "node:fs";
import path from "node:path";

// A hard guard on WHERE tests and fixture-creating scripts may run. Tests that create users, accounts, groups and
// transactions must never touch production or the shared development project (they filled it with ~4,400 meaningless
// reconciliation findings). The rule is an ALLOW-LIST: a hosted Supabase project is only acceptable if it is named in
// approved-test-targets.json (committed, reviewed) AND the run says so explicitly (ALLOW_LIVE_TESTS=1). Everything else
// is refused. A local or dead address is always fine: nothing can leave the machine.

export type TargetConfig = { approvedProjectRefs: string[]; deniedProjectRefs: string[] };
export type TargetVerdict = { allowed: boolean; kind: "local" | "approved_test_project" | "refused"; reason: string };

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]", "0.0.0.0", "host.docker.internal"]);

export function loadTargetConfig(file = path.join(__dirname, "approved-test-targets.json")): TargetConfig {
  const raw = JSON.parse(fs.readFileSync(file, "utf8"));
  return { approvedProjectRefs: raw.approvedProjectRefs ?? [], deniedProjectRefs: raw.deniedProjectRefs ?? [] };
}

/** The project ref a Supabase JWT (service-role or anon key) was issued for, or null if the key is not a readable JWT. */
export function projectRefOfKey(key: string | undefined): string | null {
  if (!key) return null;
  const parts = key.split(".");
  if (parts.length !== 3) return null;
  try {
    const payload = JSON.parse(Buffer.from(parts[1].replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8"));
    return typeof payload.ref === "string" ? payload.ref : null;
  } catch { return null; }
}

export function evaluateTestTarget(env: Record<string, string | undefined>, config: TargetConfig): TargetVerdict {
  const refuse = (reason: string): TargetVerdict => ({ allowed: false, kind: "refused", reason });

  if (env.NODE_ENV === "production" || env.APP_ENV === "production") return refuse("NODE_ENV / APP_ENV is production: tests never run in a production environment");

  const rawUrl = env.SUPABASE_URL;
  if (!rawUrl) return refuse("SUPABASE_URL is not set: set it to a local or approved test project (or a dead address such as http://127.0.0.1:9 for isolated tests)");
  let url: URL;
  try { url = new URL(rawUrl); } catch { return refuse("SUPABASE_URL is not a valid URL"); }

  if (LOCAL_HOSTS.has(url.hostname) || url.hostname.endsWith(".invalid") || url.hostname.endsWith(".localhost")) {
    return { allowed: true, kind: "local", reason: `local address ${url.hostname}: nothing leaves this machine` };
  }

  const match = url.hostname.match(/^([a-z0-9]{20})\.supabase\.co$/);
  if (!match) return refuse(`${url.hostname} is not a recognised Supabase project address and is not local`);
  const ref = match[1];

  if (config.deniedProjectRefs.includes(ref)) return refuse(`project ${ref} is on the DENIED list (production or the shared development project): tests may not write fixtures there`);
  if (!config.approvedProjectRefs.includes(ref)) return refuse(`project ${ref} is not on the approved test-project list (tests/guard/approved-test-targets.json). Create a dedicated test project, get it approved, and list it there`);
  if (env.ALLOW_LIVE_TESTS !== "1") return refuse(`project ${ref} is approved for tests but ALLOW_LIVE_TESTS=1 was not set: live test runs must be asked for explicitly`);

  const keyRef = projectRefOfKey(env.SUPABASE_SERVICE_ROLE_KEY);
  if (keyRef && keyRef !== ref) return refuse(`SUPABASE_SERVICE_ROLE_KEY belongs to project ${keyRef} but SUPABASE_URL points at ${ref}: refusing a mismatched pair`);
  const anonRef = projectRefOfKey(env.SUPABASE_ANON_KEY);
  if (anonRef && anonRef !== ref) return refuse(`SUPABASE_ANON_KEY belongs to project ${anonRef} but SUPABASE_URL points at ${ref}`);
  return { allowed: true, kind: "approved_test_project", reason: `approved test project ${ref}` };
}

export class UnsafeTestTargetError extends Error {}

export function assertSafeTestTarget(env: Record<string, string | undefined> = process.env, config: TargetConfig = loadTargetConfig()): TargetVerdict {
  const verdict = evaluateTestTarget(env, config);
  if (!verdict.allowed) {
    throw new UnsafeTestTargetError(
      `REFUSING TO RUN: ${verdict.reason}.\n` +
      "This run would create test users, accounts and transactions. It is only allowed against a local address or a project listed in " +
      "backend/tests/guard/approved-test-targets.json with ALLOW_LIVE_TESTS=1. The isolated suite (npm test) needs no database at all.",
    );
  }
  return verdict;
}
