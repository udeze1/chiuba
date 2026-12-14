import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { pinResetSafeguard, APPROVED_CONTACT_CHANNELS } from "../../src/lib/pinResetSafeguard";
// The production refusal for unusable recovery has its own test (boot-config); it is switched off here so these tests reach the checks they are about.
beforeEach(() => { pinResetSafeguard.reviewOnly = false; APPROVED_CONTACT_CHANNELS.splice(0, APPROVED_CONTACT_CHANNELS.length, "test_channel"); });

// What the server refuses to boot with, and what it only warns about, in production. The real validateEnv() and
// runProductionReadinessGate() run in-process with process.exit intercepted, so each refusal is observed without starting a server.
// Nothing here connects to anything, and no real secret is used (every value is a placeholder made up for the test).

import { validateEnv } from "../../src/lib/env";
import { runProductionReadinessGate, ACTIVATION_SWITCHES, unapprovedActivations } from "../../src/lib/productionReadinessGate";
import { isProductionEnvironment, normalizeProductionEnvironment } from "../../src/lib/productionEnvironment";
import { keyCheckValue } from "../../src/lib/identityHash";

const HEX64 = "a".repeat(64);
// Stage 3 Batch 5: production now needs a valid, check-valued keyed identity-hash ring. These are placeholders made up for the test, never a real key.
const HASH_KEY = "b".repeat(64); const HASH_KCV = keyCheckValue(Buffer.from(HASH_KEY, "hex"), 2);
const ALL_IDS = [
  "separate-prod-supabase-project", "service-role-key-rotated", "schema-regenerated", "supabase-auth-sms-provider-enabled",
  "rls-reverified-on-prod-project", "vfd-credentials-tested-live", "database-backups-verified", "uptime-monitor-configured", "decision-snapshots-verified", "rollback-tag-created",
];

class Exit extends Error { constructor(public code: number | undefined) { super(`exit ${code}`); } }
let printed: string[];

/** A complete, valid production environment made of placeholders; each test overrides one thing. */
function productionEnv(over: Record<string, string | undefined> = {}) {
  const env: Record<string, string | undefined> = {
    NODE_ENV: "production", APP_ENV: "production", CHIUBA_ORG_ID: "11111111-2222-4333-8444-555555555555",   // R-01 (Day 107): production now requires the organisation uuid
    SUPABASE_URL: "https://abcdefghijklmnopqrst.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "placeholder-not-a-key",
    VFD_MOCK_MODE: "false", KYC_PROVIDER_HISTORY: "durable", VFD_BASE_URL: "https://vfd.example.test", VFD_CLIENT_ID: "placeholder", VFD_CLIENT_SECRET: "placeholder", VFD_WEBHOOK_SECRET: "placeholder",
    SUPPORT_CONTENT_ENCRYPTION_KEY: HEX64, STATEMENT_ENCRYPTION_KEY: HEX64, PIN_PEPPER_V1: HEX64, PIN_PEPPER_CURRENT: "1",
    OTP_MOCK_MODE: undefined, SMS_MOCK_MODE: undefined, EMAIL_MOCK_MODE: undefined, AI_MOCK_MODE: undefined, TRUST_PROXY: undefined, RATE_LIMIT_DEV_BYPASS: undefined,
    IDENTITY_HASH_ACTIVE_VERSION: "2", IDENTITY_HASH_PEPPER_V2: HASH_KEY, IDENTITY_HASH_KCV_V2: HASH_KCV, IDENTITY_HASH_REQUIRE_KEYED: "true", IDENTITY_HASH_PEPPER_V3: undefined, IDENTITY_HASH_KCV_V3: undefined,
    PRODUCTION_READINESS_ATTESTED: ALL_IDS.join(","), DEV_TOOLS_ENABLED: undefined, ENABLE_DECISION_SNAPSHOTS: "true",
    // the founder rule: an activation switch that is on must ALSO be approved by name. Only the snapshot recorder is on (a standing release requirement) and it is approved; every other switch is unset.
    LAUNCH_ACTIVATIONS_APPROVED: "ENABLE_DECISION_SNAPSHOTS", ...Object.fromEntries(ACTIVATION_SWITCHES.filter(k => k !== "ENABLE_DECISION_SNAPSHOTS").map(k => [k, undefined])),
    ...over,
  };
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v as string);
  for (const [k, v] of Object.entries(env)) if (v === undefined) delete process.env[k];
}

beforeEach(() => {
  printed = [];
  vi.spyOn(process, "exit").mockImplementation(((code?: number) => { throw new Exit(code); }) as never);
  for (const m of ["error", "warn", "log"] as const) vi.spyOn(console, m).mockImplementation((...a: unknown[]) => { printed.push(a.join(" ")); });
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

const refusal = (fn: () => void) => { try { fn(); } catch (e) { if (e instanceof Exit) return { code: e.code, out: printed.join("\n") }; throw e; } return null; };

describe("validateEnv in production", () => {
  it("a complete, valid environment boots", () => {
    productionEnv();
    expect(refusal(validateEnv)).toBeNull();
    expect(printed.join("\n")).not.toMatch(/STATEMENT_ENCRYPTION_KEY/);
  });

  it("TRUST_PROXY=true is refused (any caller could choose the IP the rate limiter sees)", () => {
    productionEnv({ TRUST_PROXY: "true" });
    const r = refusal(validateEnv);
    expect(r?.code).toBe(1);
    expect(r?.out).toMatch(/TRUST_PROXY/);
  });

  it.each(["1", "2", "loopback", "10.0.0.0/8"])("TRUST_PROXY=%s is accepted", (v) => {
    productionEnv({ TRUST_PROXY: v });
    expect(refusal(validateEnv)).toBeNull();
  });

  it("a malformed TRUST_PROXY is refused in development too (a typo must not silently disable the setting)", () => {
    productionEnv({ NODE_ENV: "development", APP_ENV: "development", TRUST_PROXY: "banana", VFD_MOCK_MODE: "true" });
    expect(refusal(validateEnv)?.code).toBe(1);
  });

  it("live KYC provider mode REQUIRES KYC_PROVIDER_HISTORY=durable (founder decision 2026-12-01): refused when unset, in memory, or misspelled, in production", () => {
    for (const v of [undefined, "", "memory", "true", "durable-ish"]) { productionEnv({ KYC_PROVIDER_HISTORY: v }); const r = refusal(validateEnv); expect(r?.code, String(v)).toBe(1); expect(r?.out).toMatch(/KYC_PROVIDER_HISTORY=durable/); }
  });
  it("live mode refuses to boot without the durable switch in a NON-production environment too (no silent in-memory live mode)", () => {
    productionEnv({ NODE_ENV: "development", APP_ENV: "development", KYC_PROVIDER_HISTORY: undefined, VFD_MOCK_MODE: "false" }); const r = refusal(validateEnv); expect(r?.code).toBe(1); expect(r?.out).toMatch(/KYC_PROVIDER_HISTORY=durable/);
  });
  it("durable switch set: the KYC history check does not refuse; mock mode never needs it", () => {
    productionEnv({ KYC_PROVIDER_HISTORY: "durable" }); expect(refusal(validateEnv)?.out ?? "").not.toMatch(/requires KYC_PROVIDER_HISTORY/);
    productionEnv({ NODE_ENV: "development", APP_ENV: "development", KYC_PROVIDER_HISTORY: undefined, VFD_MOCK_MODE: "true" }); expect(refusal(validateEnv)?.out ?? "").not.toMatch(/requires KYC_PROVIDER_HISTORY/);
  });
  it("VFD_MOCK_MODE must stay explicitly false in production (existing protection, unchanged)", () => {
    productionEnv({ VFD_MOCK_MODE: "true" });
    expect(refusal(validateEnv)?.code).toBe(1);
  });
});

describe("production readiness gate", () => {
  it("a malformed SUPPORT_CONTENT_ENCRYPTION_KEY is refused at boot, not at the first support ticket (the value is never printed)", () => {
    productionEnv({ SUPPORT_CONTENT_ENCRYPTION_KEY: "too-short" });
    const r = refusal(runProductionReadinessGate);
    expect(r?.code).toBe(1);
    expect(r?.out).toMatch(/SUPPORT_CONTENT_ENCRYPTION_KEY/);
    expect(r?.out).not.toContain("too-short");
  });

  it("production refuses to boot without a usable account-PIN pepper (every money route would otherwise answer 'unavailable'), and never prints the secret", () => {
    productionEnv({ PIN_PEPPER_V1: undefined });
    expect(refusal(runProductionReadinessGate)?.out).toMatch(/account PIN pepper is not usable: no PIN_PEPPER_V<n> secret is set/);
    printed = [];
    productionEnv({ PIN_PEPPER_V1: "short", PIN_PEPPER_CURRENT: "1" });
    const out = refusal(runProductionReadinessGate)?.out ?? "";
    expect(out).toMatch(/at least 32/); expect(out).not.toContain("short");
    printed = [];
    productionEnv({ PIN_PEPPER_CURRENT: undefined });
    expect(refusal(runProductionReadinessGate)?.out).toMatch(/PIN_PEPPER_CURRENT/);
    printed = [];
    productionEnv();
    expect(refusal(runProductionReadinessGate)).toBeNull();
  });
  it("a malformed STATEMENT_ENCRYPTION_KEY is refused; a missing one only warns; a correct one is silent", () => {
    productionEnv({ STATEMENT_ENCRYPTION_KEY: "z".repeat(64) });
    expect(refusal(runProductionReadinessGate)?.out).toMatch(/STATEMENT_ENCRYPTION_KEY/);
    printed = [];
    productionEnv({ STATEMENT_ENCRYPTION_KEY: undefined });
    expect(refusal(runProductionReadinessGate)).toBeNull();
    expect(printed.join("\n")).toMatch(/STATEMENT_ENCRYPTION_KEY is not set/);
    printed = [];
    productionEnv();
    expect(refusal(runProductionReadinessGate)).toBeNull();
    expect(printed.join("\n")).not.toMatch(/STATEMENT_ENCRYPTION_KEY is not set/);
  });

  it("the key checks do not apply outside production", () => {
    productionEnv({ NODE_ENV: "development", APP_ENV: "development", STATEMENT_ENCRYPTION_KEY: "short", SUPPORT_CONTENT_ENCRYPTION_KEY: "short" });
    expect(refusal(runProductionReadinessGate)).toBeNull();
  });

  it("passes with every attested item, and lists them in the boot log", () => {
    productionEnv();
    expect(refusal(runProductionReadinessGate)).toBeNull();
    const out = printed.join("\n");
    expect(out).toMatch(/database-backups-verified/);
    expect(out).toMatch(/uptime-monitor-configured/);
  });

  it("refuses when backups or the uptime monitor have not been attested, naming exactly what is missing", () => {
    productionEnv({ PRODUCTION_READINESS_ATTESTED: ALL_IDS.filter(i => i !== "database-backups-verified" && i !== "uptime-monitor-configured").join(",") });
    const r = refusal(runProductionReadinessGate);
    expect(r?.code).toBe(1);
    expect(r?.out).toMatch(/\[ \] database-backups-verified/);
    expect(r?.out).toMatch(/\[ \] uptime-monitor-configured/);
    expect(r?.out).not.toMatch(/\[ \] rollback-tag-created/);
  });

  it("DECISION SNAPSHOTS release gate: a production boot is refused when the switch is off, unset or not exactly true", () => {
    for (const v of [undefined, "false", "1", "TRUE", ""]) {
      productionEnv({ ENABLE_DECISION_SNAPSHOTS: v });
      const r = refusal(runProductionReadinessGate);
      expect(r?.code, `value ${JSON.stringify(v)}`).toBe(1); expect(r?.out).toMatch(/ENABLE_DECISION_SNAPSHOTS is not "true"/); expect(r?.out).toMatch(/Mandatory Pre-Release/);
    }
  });

  it("DECISION SNAPSHOTS release gate: the verification must also be attested (decision-snapshots-verified), named in the refusal", () => {
    productionEnv({ PRODUCTION_READINESS_ATTESTED: ALL_IDS.filter(i => i !== "decision-snapshots-verified").join(",") });
    const r = refusal(runProductionReadinessGate);
    expect(r?.code).toBe(1); expect(r?.out).toMatch(/\[ \] decision-snapshots-verified/);
  });

  it("DECISION SNAPSHOTS release gate: development is untouched (no switch, no attestation needed)", () => {
    productionEnv({ NODE_ENV: "development", APP_ENV: "development", ENABLE_DECISION_SNAPSHOTS: undefined, PRODUCTION_READINESS_ATTESTED: "" });
    expect(refusal(runProductionReadinessGate)).toBeNull();
  });

  it("refuses the old seven-item list: an environment attested before these two items existed must re-attest", () => {
    productionEnv({ PRODUCTION_READINESS_ATTESTED: ALL_IDS.slice(0, 6).concat("rollback-tag-created").join(",") });
    expect(refusal(runProductionReadinessGate)?.code).toBe(1);
  });

  it("TRANSACTION AUTHORISATION: a production boot is refused when TRANSACTION_AUTH_ENFORCED=false (payments would need no Transaction PIN / biometric); unset or 'true' boots", () => {
    productionEnv({ TRANSACTION_AUTH_ENFORCED: "false" });
    const r = refusal(runProductionReadinessGate);
    expect(r?.code).toBe(1); expect(r?.out).toMatch(/TRANSACTION_AUTH_ENFORCED/);
    productionEnv({ TRANSACTION_AUTH_ENFORCED: "true" }); expect(refusal(runProductionReadinessGate)).toBeNull();
    productionEnv({ TRANSACTION_AUTH_ENFORCED: undefined }); expect(refusal(runProductionReadinessGate)).toBeNull();
  });
  it("TRANSACTION AUTHORISATION: development may turn it off (the switch exists only there)", () => {
    productionEnv({ NODE_ENV: "development", APP_ENV: "development", TRANSACTION_AUTH_ENFORCED: "false" });
    expect(refusal(runProductionReadinessGate)).toBeNull();
  });
  it("still refuses the shared development database (existing protection, unchanged)", () => {
    productionEnv({ SUPABASE_URL: "https://pjvspgmciblnmmulkena.supabase.co" });
    expect(refusal(runProductionReadinessGate)?.out).toMatch(/known development project/);
  });

  it("does nothing outside production", () => {
    productionEnv({ NODE_ENV: "development", APP_ENV: "development", PRODUCTION_READINESS_ATTESTED: "" });
    expect(refusal(runProductionReadinessGate)).toBeNull();
    expect(printed).toEqual([]);
  });
});

// Stage 2 remediation: production is declared by NODE_ENV OR APP_ENV (trimmed, case-insensitive), so a wrong NODE_ENV can no longer skip the safety checks.
describe("production is declared by either NODE_ENV or APP_ENV", () => {
  const WRONG_NODE_ENVS: (string | undefined)[] = [undefined, "", "Production", "PRODUCTION", " production ", "development", "test", "staging", "prod"];

  it.each(WRONG_NODE_ENVS)("APP_ENV=production with NODE_ENV=%j: the readiness gate STILL refuses an unsafe configuration", (nodeEnv) => {
    productionEnv({ NODE_ENV: nodeEnv, ENABLE_DECISION_SNAPSHOTS: undefined });
    const r = refusal(runProductionReadinessGate);
    expect(r?.code).toBe(1); expect(r?.out).toMatch(/ENABLE_DECISION_SNAPSHOTS is not "true"/);
  });

  it.each(WRONG_NODE_ENVS)("APP_ENV=production with NODE_ENV=%j: every attested blocker is still enforced", (nodeEnv) => {
    productionEnv({ NODE_ENV: nodeEnv, PRODUCTION_READINESS_ATTESTED: "" });
    const r = refusal(runProductionReadinessGate);
    expect(r?.code).toBe(1); expect(r?.out).toMatch(/\[ \] decision-snapshots-verified/);
  });

  it.each(WRONG_NODE_ENVS)("APP_ENV=production with NODE_ENV=%j: env validation still demands the production-only settings (VFD_MOCK_MODE=false)", (nodeEnv) => {
    productionEnv({ NODE_ENV: nodeEnv, VFD_MOCK_MODE: "true" });
    const r = refusal(validateEnv);
    expect(r?.code).toBe(1); expect(r?.out).toMatch(/VFD_MOCK_MODE must be explicitly "false" in production/);
  });

  it.each([undefined, "Production", " production "])("NODE_ENV=%j alone (no APP_ENV) is production too", (nodeEnv) => {
    productionEnv({ NODE_ENV: nodeEnv ?? "PRODUCTION", APP_ENV: undefined, ENABLE_DECISION_SNAPSHOTS: undefined });
    expect(refusal(runProductionReadinessGate)?.code).toBe(1);
  });

  it("a complete, valid production configuration still boots with a mis-declared NODE_ENV (nothing was made stricter than the real gate)", () => {
    productionEnv({ NODE_ENV: "Production" });
    expect(refusal(runProductionReadinessGate)).toBeNull();
  });

  it("development and test are untouched: neither variable says production, so no gate, no refusal, nothing changed", () => {
    for (const env of [{ NODE_ENV: "development", APP_ENV: "development" }, { NODE_ENV: "test", APP_ENV: undefined }, { NODE_ENV: undefined, APP_ENV: undefined }, { NODE_ENV: "development", APP_ENV: "staging" }, { NODE_ENV: "development", APP_ENV: "sandbox" }]) {
      productionEnv({ ...env, ENABLE_DECISION_SNAPSHOTS: undefined, PRODUCTION_READINESS_ATTESTED: "", VFD_MOCK_MODE: "true" });
      expect(refusal(runProductionReadinessGate)).toBeNull();
      expect(isProductionEnvironment()).toBe(false);
    }
  });

  it("the boot normaliser makes every NODE_ENV-keyed check see production, and never touches a non-production process", () => {
    const prod: Record<string, string | undefined> = { NODE_ENV: "development", APP_ENV: "Production" };
    expect(normalizeProductionEnvironment(prod)).toEqual({ changed: true, from: "development" }); expect(prod.NODE_ENV).toBe("production");
    const unset: Record<string, string | undefined> = { APP_ENV: "production" };
    expect(normalizeProductionEnvironment(unset)).toEqual({ changed: true, from: undefined }); expect(unset.NODE_ENV).toBe("production");
    const already: Record<string, string | undefined> = { NODE_ENV: "production" };
    expect(normalizeProductionEnvironment(already).changed).toBe(false);
    for (const dev of [{ NODE_ENV: "development" }, { NODE_ENV: "test", APP_ENV: "development" }, {}, { NODE_ENV: "staging", APP_ENV: "staging" }]) {
      const e: Record<string, string | undefined> = { ...dev }; const before = JSON.stringify(e);
      expect(normalizeProductionEnvironment(e).changed).toBe(false); expect(JSON.stringify(e)).toBe(before);
    }
  });

  it("index.ts loads the normaliser right after dotenv and before anything else reads the environment", () => {
    const fs = require("node:fs"); const path = require("node:path");
    const src: string = fs.readFileSync(path.join(__dirname, "..", "..", "src", "index.ts"), "utf8");
    const lines = src.split(/\r?\n/).filter(l => l.startsWith("import "));
    expect(lines[0]).toContain("dotenv/config"); expect(lines[1]).toContain("lib/bootEnvironment");
  });
});

describe("activation approval: nothing may be on in production without an individual, named approval (Trigger Register)", () => {
  it("every activation switch that is on but not approved refuses the boot, naming it", () => {
    for (const k of ACTIVATION_SWITCHES.filter(x => x !== "ENABLE_DECISION_SNAPSHOTS")) {
      productionEnv({ [k]: "true" }); const r = refusal(runProductionReadinessGate);
      expect(r?.code, k).toBe(1); expect(r?.out, k).toMatch(new RegExp("LAUNCH_ACTIVATIONS_APPROVED[\\s\\S]*" + k)); vi.unstubAllEnvs();
    }
  });
  it("the snapshot recorder (required in production) also needs its named approval", () => {
    productionEnv({ LAUNCH_ACTIVATIONS_APPROVED: undefined }); const r = refusal(runProductionReadinessGate);
    expect(r?.code).toBe(1); expect(r?.out).toMatch(/ENABLE_DECISION_SNAPSHOTS/);
  });
  it("naming a switch approves it, with whitespace tolerated; naming one never approves another", () => {
    productionEnv({ INTELLIGENCE_AUTO_ACTIVATION: "true", LAUNCH_ACTIVATIONS_APPROVED: " ENABLE_DECISION_SNAPSHOTS , INTELLIGENCE_AUTO_ACTIVATION " }); expect(refusal(runProductionReadinessGate)).toBeNull(); vi.unstubAllEnvs();
    productionEnv({ INTELLIGENCE_AUTO_ACTIVATION: "true", OBLIGATION_RESOLVER_RANKING: "true", LAUNCH_ACTIVATIONS_APPROVED: "ENABLE_DECISION_SNAPSHOTS,INTELLIGENCE_AUTO_ACTIVATION" });
    const r = refusal(runProductionReadinessGate); expect(r?.out).toMatch(/OBLIGATION_RESOLVER_RANKING/); expect(r?.out).not.toMatch(/ INTELLIGENCE_AUTO_ACTIVATION\n/);
  });
  it("approval is not activation: a name in the approval list with the switch unset (or false) is simply off and boots", () => {
    productionEnv({ LAUNCH_ACTIVATIONS_APPROVED: ACTIVATION_SWITCHES.join(",") }); expect(refusal(runProductionReadinessGate)).toBeNull(); vi.unstubAllEnvs();
    productionEnv({ LAUNCH_ACTIVATIONS_APPROVED: undefined, OBLIGATION_RESOLVER_RANKING: "false", ENABLE_DECISION_SNAPSHOTS: "true" }); expect(unapprovedActivations(process.env)).toEqual(["ENABLE_DECISION_SNAPSHOTS"]);
  });
  it("the pure function: only the string \"true\" counts as on", () => {
    expect(unapprovedActivations({ TRUST_THREE_STATE_ENFORCEMENT: "TRUE" })).toEqual([]); expect(unapprovedActivations({ TRUST_THREE_STATE_ENFORCEMENT: "1" })).toEqual([]);
    expect(unapprovedActivations({ TRUST_THREE_STATE_ENFORCEMENT: "true" })).toEqual(["TRUST_THREE_STATE_ENFORCEMENT"]); expect(unapprovedActivations({})).toEqual([]);
  });
  it("consent withdrawal cannot be switched on in production without being named (counsel-blocked)", () => {
    expect(unapprovedActivations({ CONSENT_WITHDRAWAL_ENABLED: "true" })).toEqual(["CONSENT_WITHDRAWAL_ENABLED"]);
    expect(unapprovedActivations({ CONSENT_WITHDRAWAL_ENABLED: "true", LAUNCH_ACTIVATIONS_APPROVED: "CONSENT_WITHDRAWAL_ENABLED" })).toEqual([]);
    productionEnv({ LAUNCH_ACTIVATIONS_APPROVED: undefined, CONSENT_WITHDRAWAL_ENABLED: "true" }); expect(refusal(runProductionReadinessGate)?.out).toMatch(/CONSENT_WITHDRAWAL_ENABLED/);
  });
  it("SOURCE GUARD: a failing live-identity start-up check goes through the lifecycle shutdown (crash record and drain), not a bare exit", async () => {
    const fs = await import("node:fs"); const path = await import("node:path");
    const src = fs.readFileSync(path.resolve(__dirname, "../../src/index.ts"), "utf8"); const i = src.indexOf('import("./lib/kyc/providerCall")'); const block = src.slice(i, src.indexOf("app.listen(PORT", i));
    expect(block).toMatch(/\.catch\([\s\S]*lifecycle\.beginShutdown\("unhandled_rejection", 1, err\)/);
    expect(block.slice(block.indexOf(".catch("))).not.toMatch(/process\.exit/);
  });
  it("production REFUSES to start while account recovery is unusable, and no setting overrides it", () => {
    productionEnv(); expect(refusal(runProductionReadinessGate)).toBeNull(); vi.unstubAllEnvs();
    pinResetSafeguard.reviewOnly = true; productionEnv({ LAUNCH_ACTIVATIONS_APPROVED: ACTIVATION_SWITCHES.join(",") });
    expect(refusal(runProductionReadinessGate)?.out).toMatch(/Account recovery is unusable/);
  });
  it("production also refuses with the safeguard off but no accepted confirmation channel", () => { APPROVED_CONTACT_CHANNELS.splice(0, 9); productionEnv({ LAUNCH_ACTIVATIONS_APPROVED: ACTIVATION_SWITCHES.join(",") }); expect(refusal(runProductionReadinessGate)?.out).toMatch(/Account recovery is unusable/); });
  it("the safeguard ships ON", async () => { const fs = await import("node:fs"); const path = await import("node:path"); expect(fs.readFileSync(path.resolve(__dirname, "../../src/lib/pinResetSafeguard.ts"), "utf8")).toMatch(/pinResetSafeguard = \{ reviewOnly: true \}/); });
  it("outside production the check is a no-op (development is never blocked)", () => {
    vi.stubEnv("NODE_ENV", "development"); vi.stubEnv("APP_ENV", "development"); vi.stubEnv("INTELLIGENCE_AUTO_ACTIVATION", "true"); expect(refusal(runProductionReadinessGate)).toBeNull();
  });
});

describe("identity-hash key ring at boot (Batch 5): fail closed, no secret printed, no startup write", () => {
  it("production boots with a valid active key, its key check value and REQUIRE_KEYED", () => { productionEnv(); expect(refusal(validateEnv)).toBeNull(); });
  it.each([
    ["no key configured at all", { IDENTITY_HASH_ACTIVE_VERSION: undefined, IDENTITY_HASH_PEPPER_V2: undefined, IDENTITY_HASH_KCV_V2: undefined }, /no active keyed version/],
    ["active version set but its key is missing", { IDENTITY_HASH_PEPPER_V2: undefined }, /no valid key is configured for that version/],
    ["key too short or not hex/base64", { IDENTITY_HASH_PEPPER_V2: "abc" }, /not a hex or base64 value/],
    ["key does not reproduce its key check value", { IDENTITY_HASH_KCV_V2: "0000000000000000" }, /key check value/],
    ["key check value missing in production", { IDENTITY_HASH_KCV_V2: undefined }, /key check value. is required in production/],
    ["REQUIRE_KEYED not true (a downgrade path)", { IDENTITY_HASH_REQUIRE_KEYED: undefined }, /IDENTITY_HASH_REQUIRE_KEYED must be/],
    ["active version below 2 (reserved for the legacy hash)", { IDENTITY_HASH_ACTIVE_VERSION: "1" }, /integer of 2 or more/],
  ])("production refuses: %s", (_label, over, pattern) => {
    productionEnv(over as Record<string, string | undefined>); const r = refusal(validateEnv);
    expect(r?.code).toBe(1); expect(r?.out).toMatch(pattern); expect(r?.out).toMatch(/Identity hashing is not configured safely/);
    expect(r?.out).not.toContain(HASH_KEY); expect(r?.out).not.toContain(HASH_KCV);          // names and reasons only, never key material
  });
  it("outside production an absent key is allowed (legacy hashing, today everywhere) but an INVALID key never boots", () => {
    productionEnv({ NODE_ENV: "test", APP_ENV: "development", IDENTITY_HASH_ACTIVE_VERSION: undefined, IDENTITY_HASH_PEPPER_V2: undefined, IDENTITY_HASH_KCV_V2: undefined, IDENTITY_HASH_REQUIRE_KEYED: undefined, VFD_MOCK_MODE: "true" });
    expect(refusal(validateEnv)).toBeNull();
    productionEnv({ NODE_ENV: "test", APP_ENV: "development", IDENTITY_HASH_PEPPER_V2: "abc", VFD_MOCK_MODE: "true" }); expect(refusal(validateEnv)?.code).toBe(1);
  });
  it("the check is pure: no database or network call and no write at boot (source guard)", () => {
    const fs = require("node:fs") as typeof import("node:fs"); const src = fs.readFileSync(require("node:path").join(__dirname, "..", "..", "src", "lib", "identityHash.ts"), "utf8");
    const body = src.slice(src.indexOf("export function identityHashBootIssue"), src.indexOf("let cached: Keyring"));
    expect(["supabase", "fetch(", ".insert(", ".update(", ".rpc(", "writeFile"].filter(w => body.includes(w))).toEqual([]);
  });
});
