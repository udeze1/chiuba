import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { ACTIVATION_SWITCHES } from "../../src/lib/productionReadinessGate";
import { RESOLVER_SWITCH_ENV, RESOLVER_OBSERVE_ENV } from "../../src/lib/obligationAssessment";
import { ACTIVATION_MECHANISM_SWITCH, EVALUATION_LOG_SWITCH } from "../../src/lib/intelligenceActivation";
import { TRUST_THREE_STATE_SWITCH } from "../../src/lib/trustThreeState";

// docs/launch/CHIUBA_LAUNCH_TRIGGER_REGISTER.md is the launch-control document. This test keeps it TRUE: every activation mechanism in the code must be in the register, the production approval list must
// match the real switch definitions, audit records must never be read by a decision path, and nothing in the code may set a switch. Source-level: no database.
const ROOT = path.join(__dirname, "..", "..", "..");
const SRC = path.join(ROOT, "backend", "src");
const REGISTER = fs.readFileSync(path.join(ROOT, "docs", "launch", "CHIUBA_LAUNCH_TRIGGER_REGISTER.md"), "utf8");
const walk = (d: string, out: string[] = []) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (["node_modules", "dist"].includes(e.name)) continue; const p = path.join(d, e.name); if (e.isDirectory()) walk(p, out); else if (/\.ts$/.test(e.name)) out.push(p); } return out; };
const FILES = walk(SRC); const text = (f: string) => fs.readFileSync(f, "utf8"); const rel = (f: string) => path.relative(SRC, f).split(path.sep).join("/");

describe("the approval list in the production gate matches the real switches", () => {
  it("contains every consumer switch, observation, auto-activation, Trust enforcement, snapshots, explanations, evaluation log and AI escalation", () => {
    for (const v of Object.values(RESOLVER_SWITCH_ENV)) expect(ACTIVATION_SWITCHES, v).toContain(v);
    for (const v of [RESOLVER_OBSERVE_ENV, ACTIVATION_MECHANISM_SWITCH, EVALUATION_LOG_SWITCH, TRUST_THREE_STATE_SWITCH, "ENABLE_DECISION_SNAPSHOTS", "ENABLE_DECISION_EXPLANATIONS", "AI_EXTERNAL_ESCALATION_ENABLED"]) expect(ACTIVATION_SWITCHES, v).toContain(v);
  });
  it("no environment variable named like an activation switch exists in the source without being in the list (a new switch cannot be added silently)", () => {
    const names = new Set<string>();
    for (const f of FILES) for (const m of text(f).matchAll(/process\.env\.([A-Z][A-Z0-9_]+)|env\[\s*["']([A-Z][A-Z0-9_]+)["']\s*\]/g)) names.add(m[1] ?? m[2]);
    const operational = new Set(["SCHEDULER_ENABLED", "DEV_TOOLS_ENABLED"]);   // availability controls, documented separately in the register
    const switchLike = [...names].filter(n => /^(ENABLE_|OBLIGATION_RESOLVER_|INTELLIGENCE_|TRUST_THREE_STATE|AI_EXTERNAL)/.test(n) || /_ENABLED$/.test(n)).filter(n => !operational.has(n));
    expect(switchLike.filter(n => !ACTIVATION_SWITCHES.includes(n)), "switch-like variables missing from ACTIVATION_SWITCHES").toEqual([]);
  });
});

describe("the register documents every mechanism in the code", () => {
  const mentions = (token: string) => REGISTER.includes(token);
  it("has the launch-day instruction, prominently", () => {
    expect(REGISTER).toContain("Before opening Chiuba to real customers, review every entry in this document and explicitly approve each permitted activation. No automatic activation is assumed to be authorised.");
    expect(REGISTER.indexOf("LAUNCH-DAY INSTRUCTION")).toBeLessThan(REGISTER.indexOf("## 0."));
  });
  it("lists every activation switch, the control variables, and every provider mock mode", () => {
    for (const k of [...ACTIVATION_SWITCHES, "LAUNCH_ACTIVATIONS_APPROVED", "PRODUCTION_READINESS_ATTESTED", "SCHEDULER_ENABLED", "RATE_LIMIT_DEV_BYPASS", "DEV_TOOLS_ENABLED", "CORS_ALLOWED_ORIGINS", "AI_MOCK_MODE"]) expect(mentions(k), k).toBe(true);
    const mocks = new Set<string>(); for (const f of FILES) for (const m of text(f).matchAll(/process\.env\.([A-Z]+_MOCK_MODE)/g)) mocks.add(m[1]);
    for (const k of mocks) expect(mentions(k), k).toBe(true);
  });
  it("lists every code-level feature flag (ENABLE_* constants in the group-savings configuration)", () => {
    const flags = [...text(path.join(SRC, "config", "groupSavingsConfig.ts")).matchAll(/export const (ENABLE_[A-Z_]+)\s*=/g)].map(m => m[1]);
    expect(flags.length).toBeGreaterThanOrEqual(4); for (const k of flags) expect(mentions(k), k).toBe(true);
  });
  it("lists every named scheduled job", () => {
    const jobs = [...text(path.join(SRC, "lib", "scheduler.ts")).matchAll(/name:\s*"([a-z0-9_]+)"/g)].map(m => m[1]); expect(jobs.length).toBeGreaterThanOrEqual(45);
    for (const j of new Set(jobs)) expect(mentions(j), j).toBe(true);
  });
  it("lists every database trigger function in the schema baseline", () => {
    const baseline = fs.readdirSync(path.join(ROOT, "supabase", "baseline")).filter(f => /^chiuba_schema_baseline_.*\.sql$/.test(f)).sort().pop()!;
    const fns = new Set([...fs.readFileSync(path.join(ROOT, "supabase", "baseline", baseline), "utf8").matchAll(/EXECUTE FUNCTION (?:public\.)?([a-z_0-9]+)\(/gi)].map(m => m[1])); expect(fns.size).toBeGreaterThanOrEqual(25);
    for (const fn of fns) expect(REGISTER.includes(fn) || (fn.startsWith("fn_") && REGISTER.includes("fn_*_history")), fn).toBe(true);
  });
  it("is referenced from PRODUCTION_READINESS.md", () => { expect(fs.readFileSync(path.join(ROOT, "docs", "PRODUCTION_READINESS.md"), "utf8")).toContain("docs/launch/CHIUBA_LAUNCH_TRIGGER_REGISTER.md"); });
});

describe("nothing activates itself", () => {
  it("no code sets any environment variable except the process time zone", () => {
    const hits: string[] = []; for (const f of FILES) for (const m of text(f).matchAll(/process\.env\.([A-Z0-9_]+)\s*=[^=]/g)) hits.push(`${rel(f)}:${m[1]}`);
    expect(hits).toEqual(["index.ts:TZ"]);
  });
  it("registration, login and the auth routes never touch the activation machinery", () => {
    const auth = text(path.join(SRC, "routes", "auth.ts")); expect(/intelligenceActivation|evaluateAll|onEvidenceEvent|consumerActive|isResolverActive|RESOLVER_SWITCH_ENV/.test(auth)).toBe(false);
  });
  it("only the documented files import the activation mechanism", () => {
    const importers = FILES.filter(f => /from\s+["'][./]*(?:lib\/)?intelligenceActivation["']/.test(text(f))).map(rel).sort();
    expect(importers).toEqual(["lib/groupCycles.ts", "routes/admin.ts"]);
  });
  it("the example environment files switch nothing on", () => {
    for (const f of ["backend/.env.example", "backend/.env.production.example", "backend/.env.development.example", ".env.example"]) {
      const p = path.join(ROOT, f); if (!fs.existsSync(p)) continue; const t = fs.readFileSync(p, "utf8");
      for (const k of ACTIVATION_SWITCHES) expect(new RegExp("^\\s*" + k + "\\s*=\\s*true\\s*$", "m").test(t), f + " " + k).toBe(false);
    }
  });
});

describe("audit records are evidence, not activation: decision paths never read them", () => {
  const READERS: Record<string, string[]> = {
    decision_snapshots: ["lib/decisionSnapshotMonitor.ts", "lib/decisionSnapshots.ts"],
    decision_snapshot_candidates: ["lib/decisionSnapshots.ts"], decision_snapshot_links: ["lib/decisionSnapshots.ts"], decision_snapshot_failures: ["lib/decisionSnapshotMonitor.ts"],
    intelligence_activation_evaluations: ["lib/intelligenceActivation.ts"], financial_identity_dual_runs: ["lib/identityDualRunStore.ts"], trust_engine_history: ["routes/adminOps.ts"],
    intelligence_activation_log: ["lib/intelligenceActivation.ts"],
  };
  for (const [table, allowed] of Object.entries(READERS)) {
    it(`${table} is referenced only by ${allowed.join(", ")}`, () => {
      const refs = FILES.filter(f => new RegExp("[\"'`]" + table + "[\"'`]").test(text(f))).map(rel).sort(); expect(refs).toEqual([...allowed].sort());
    });
  }
  it("the money and eligibility decision code (rules, payout engine, groups, wallet, utilities) never names an audit table", () => {
    const decision = ["lib/rules.ts", "lib/payoutEngine.ts", "routes/groups.ts", "routes/wallet.ts", "routes/utilities.ts", "lib/payoutRanking.ts", "lib/groupMembership.ts"];
    const audit = Object.keys(READERS).filter(t => t !== "trust_engine_history");
    for (const f of decision) for (const t of audit) expect(new RegExp("[\"'`]" + t + "[\"'`]").test(text(path.join(SRC, f))), f + " reads " + t).toBe(false);
  });
});
