import fs from "node:fs";
import path from "node:path";
import { supabaseProjectRef } from "../../src/lib/environmentIsolation";
import { projectRefOfKey } from "./testTargetGuard";

// Narrow, additive companion to testTargetGuard.ts. It does NOT weaken the guard: assertScriptTarget / evaluateTestTarget are untouched and still refuse the shared development project for everything else.
// An entry in approved-script-exceptions.json lets exactly one named script reach exactly one named project, for a stated non-fixture purpose, with dry-run and apply approved SEPARATELY.

export type ScriptException = { script: string; projectRef: string; purpose: string; creates_fixtures: boolean; allowedWriteTables: string[]; dryRunApproved: boolean; applyApproved: boolean; approvedBy: string; approvedOn: string };
export type ExceptionVerdict = { allowed: boolean; mode: "dry_run" | "apply" | "refused"; reason: string; entry?: ScriptException };

export function loadExceptions(file = path.join(__dirname, "approved-script-exceptions.json")): ScriptException[] { return JSON.parse(fs.readFileSync(file, "utf8")).exceptions ?? []; }

const norm = (p: string) => p.replace(/\\/g, "/");
/** `script` is the caller's own file path (pass __filename); it is reduced to a path relative to backend/ and must EQUAL an entry exactly. */
export function evaluateScriptException(script: string, env: Record<string, string | undefined>, wantApply: boolean, entries: ScriptException[] = loadExceptions()): ExceptionVerdict {
  const refuse = (reason: string): ExceptionVerdict => ({ allowed: false, mode: "refused", reason });
  const backendRoot = norm(path.resolve(__dirname, "..", ".."));
  const rel = norm(path.resolve(script)).replace(backendRoot + "/", "");
  const entry = entries.find(e => e.script === rel);
  if (!entry) return refuse(`no exception is registered for ${rel}`);
  if (entry.creates_fixtures) return refuse("an exception can never cover a fixture-creating script");
  if (env.NODE_ENV === "production" || env.APP_ENV === "production") return refuse("production environment");
  const ref = supabaseProjectRef(env.SUPABASE_URL);
  if (!ref || ref !== entry.projectRef) return refuse(`SUPABASE_URL project (${ref ?? "none"}) is not the project this exception names`);
  if (env.ALLOW_LIVE_TESTS !== "1") return refuse("ALLOW_LIVE_TESTS=1 was not set: a live run must be asked for explicitly");
  if (env.VFD_MOCK_MODE !== "true") return refuse("VFD_MOCK_MODE must be true");
  const keyRef = projectRefOfKey(env.SUPABASE_SERVICE_ROLE_KEY);
  if (keyRef && keyRef !== ref) return refuse("service key belongs to a different project than SUPABASE_URL");
  if (wantApply) { if (!entry.applyApproved) return refuse("apply is NOT approved for this script (dry run only): application needs separate founder approval"); return { allowed: true, mode: "apply", reason: "apply approved", entry }; }
  if (!entry.dryRunApproved) return refuse("dry run is not approved");
  return { allowed: true, mode: "dry_run", reason: "dry run approved", entry };
}

export class ScriptExceptionRefused extends Error {}
export function assertScriptException(script: string, wantApply = false, env: Record<string, string | undefined> = process.env): ExceptionVerdict {
  const v = evaluateScriptException(script, env, wantApply);
  if (!v.allowed) throw new ScriptExceptionRefused(`REFUSING TO RUN: ${v.reason}`);
  return v;
}
