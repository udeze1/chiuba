import { describe, it, expect, vi, beforeEach, afterEach, beforeAll, afterAll } from "vitest";
import { pinResetSafeguard, APPROVED_CONTACT_CHANNELS } from "../../src/lib/pinResetSafeguard";
// The production refusal for unusable recovery has its own test (boot-config); it is switched off here so these tests reach the checks they are about.
beforeEach(() => { pinResetSafeguard.reviewOnly = false; APPROVED_CONTACT_CHANNELS.splice(0, APPROVED_CONTACT_CHANNELS.length, "test_channel"); });
import express from "express";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";

// The production-side configuration of the invitation link: the boot gate, the offline repository check, the hosting-rule generator and
// the post-deployment verifier. ISOLATED: real code throughout; nothing connects to anything except a local test server.
//
// What this proves: a production boot is refused for malformed link settings (and, once invitations are on, for missing ones); the
// repository check fails on a wrong domain, a missing Universal-Link / App-Link declaration or a misspelling; the generated hosting rules
// route exactly the three path families to a validated backend and nothing else; and the verifier passes a correct deployment and fails a
// wrong one for the right reason.
// What it CANNOT prove: that chiuba.com is deployed, that the stores or signing keys are right, or that any phone opens the app.

// Whatever these tests do to the environment, the process's environment is put back EXACTLY as it was when the file started, so nothing here
// can leak into another test file that runs in the same process (the guard test, for one, checks the isolated suite's dead database address).
const ENV_AT_START = { ...process.env };
afterAll(() => {
  for (const k of Object.keys(process.env)) if (!(k in ENV_AT_START)) delete process.env[k];
  Object.assign(process.env, ENV_AT_START);
});

const nodeRequire = createRequire(__filename);
const ROOT = path.resolve(__dirname, "..", "..", "..");
const { check } = nodeRequire(path.join(ROOT, "scripts", "check-invite-link-config.js"));
const { renderRules, validateBackend } = nodeRequire(path.join(ROOT, "scripts", "render-hosting-rules.js"));
const { verify } = nodeRequire(path.join(ROOT, "scripts", "verify-invite-routing.js"));

import { runProductionReadinessGate } from "../../src/lib/productionReadinessGate";
import { linkConfigReadiness, loadLinkPlatformConfig } from "../../src/lib/inviteRouting";
import invitePublic from "../../src/routes/invitePublic";

const HEX64 = "a".repeat(64);
const FP = Array.from({ length: 32 }, (_, i) => (i * 11 % 256).toString(16).padStart(2, "0").toUpperCase()).join(":");
const FULL_LINK_ENV = {
  IOS_APP_STORE_URL: "https://apps.apple.com/ng/app/chiuba/id1234567890",
  ANDROID_PLAY_STORE_URL: "https://play.google.com/store/apps/details?id=app.chiuba.dev",
  APPLE_TEAM_ID: "ABCDE12345", IOS_BUNDLE_IDS: "app.chiuba.dev", ANDROID_PACKAGE_NAMES: "app.chiuba.dev", ANDROID_SHA256_FINGERPRINTS: FP,
};
const LINK_KEYS = Object.keys(FULL_LINK_ENV);
const ALL_IDS = [
  "separate-prod-supabase-project", "service-role-key-rotated", "schema-regenerated", "supabase-auth-sms-provider-enabled",
  "rls-reverified-on-prod-project", "vfd-credentials-tested-live", "database-backups-verified", "uptime-monitor-configured", "decision-snapshots-verified", "rollback-tag-created",
];

describe("what is missing or wrong, as a list", () => {
  it("nothing configured: all six values are missing and nothing is malformed", () => {
    expect(linkConfigReadiness(loadLinkPlatformConfig({}))).toEqual({
      problems: [],
      missing: ["IOS_APP_STORE_URL", "ANDROID_PLAY_STORE_URL", "APPLE_TEAM_ID", "IOS_BUNDLE_IDS", "ANDROID_PACKAGE_NAMES", "ANDROID_SHA256_FINGERPRINTS"],
    });
  });
  it("everything valid: nothing missing, nothing malformed", () => {
    expect(linkConfigReadiness(loadLinkPlatformConfig(FULL_LINK_ENV))).toEqual({ problems: [], missing: [] });
  });
  it("a malformed value is reported as a problem AND as missing (it is ignored, so it does not count)", () => {
    const r = linkConfigReadiness(loadLinkPlatformConfig({ ...FULL_LINK_ENV, ANDROID_SHA256_FINGERPRINTS: "AA:BB" }));
    expect(r.problems.length).toBe(1); expect(r.missing).toEqual(["ANDROID_SHA256_FINGERPRINTS"]);
  });
});

describe("the production boot gate", () => {
  class Exit extends Error { constructor(public code: number | undefined) { super(`exit ${code}`); } }
  let printed: string[];

  function productionEnv(over: Record<string, string | undefined> = {}) {
    const env: Record<string, string | undefined> = {
      NODE_ENV: "production", APP_ENV: "production",
      SUPABASE_URL: "https://abcdefghijklmnopqrst.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "placeholder-not-a-key",
      VFD_MOCK_MODE: "false", SUPPORT_CONTENT_ENCRYPTION_KEY: HEX64, STATEMENT_ENCRYPTION_KEY: HEX64, PIN_PEPPER_V1: HEX64, PIN_PEPPER_CURRENT: "1",
      RATE_LIMIT_DEV_BYPASS: undefined, PRODUCTION_READINESS_ATTESTED: ALL_IDS.join(","), ENABLE_DECISION_SNAPSHOTS: "true", LAUNCH_ACTIVATIONS_APPROVED: "ENABLE_DECISION_SNAPSHOTS",   // the production gate requires Decision Snapshots on, attested, and approved by name (activation approval backstop)
      ...Object.fromEntries(LINK_KEYS.map(k => [k, undefined])),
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
  afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); vi.resetModules(); vi.doUnmock("../../src/config/groupSavingsConfig"); });
  const out = () => printed.join("\n");

  it("invitations OFF (as shipped), no link settings at all: boots, and says plainly which are not set", () => {
    productionEnv();
    expect(() => runProductionReadinessGate()).not.toThrow();
    expect(out()).toMatch(/Invitation-link settings not set \(invitations are off\)/);
    for (const name of ["IOS_APP_STORE_URL", "ANDROID_PLAY_STORE_URL", "APPLE_TEAM_ID", "IOS_BUNDLE_IDS", "ANDROID_PACKAGE_NAMES", "ANDROID_SHA256_FINGERPRINTS"]) expect(out()).toContain(name);
  });

  it("invitations OFF, complete valid settings: boots with no link warning", () => {
    productionEnv(FULL_LINK_ENV);
    expect(() => runProductionReadinessGate()).not.toThrow();
    expect(out()).not.toMatch(/Invitation-link settings/);
  });

  it.each([
    ["a signing fingerprint that is malformed", { ANDROID_SHA256_FINGERPRINTS: "not-a-fingerprint-AA:BB" }, "not-a-fingerprint"],
    ["a store address that is not an official store", { IOS_APP_STORE_URL: "https://evil.example.com/app" }, "evil.example.com"],
    ["a Play address with no package", { ANDROID_PLAY_STORE_URL: "https://play.google.com/store/apps" }, "ANDROID_PLAY_STORE_URL ignored"],
    ["an Apple team id of the wrong length", { APPLE_TEAM_ID: "short" }, "APPLE_TEAM_ID ignored"],
  ])("refuses to boot with %s, even with invitations off, and never prints the bad value", (_label, env, mustNotAppearAsValue) => {
    productionEnv({ ...FULL_LINK_ENV, ...env });
    expect(() => runProductionReadinessGate()).toThrow(Exit);
    expect(out()).toMatch(/present but malformed/);
    if (!/ignored$/.test(mustNotAppearAsValue)) expect(out().split("\n").filter(l => l.includes(mustNotAppearAsValue) && !/ignored/.test(l))).toEqual([]);
  });

  it("invitations ON: refuses to boot until every link setting is there, naming each missing one", async () => {
    vi.resetModules();
    vi.doMock("../../src/config/groupSavingsConfig", async (orig) => ({ ...(await orig<typeof import("../../src/config/groupSavingsConfig")>()), ENABLE_GROUP_INVITATIONS: true }));
    const gate = await import("../../src/lib/productionReadinessGate");
    productionEnv({ IOS_APP_STORE_URL: FULL_LINK_ENV.IOS_APP_STORE_URL, APPLE_TEAM_ID: FULL_LINK_ENV.APPLE_TEAM_ID });
    expect(() => gate.runProductionReadinessGate()).toThrow(Exit);
    expect(out()).toMatch(/Group invitations are switched on, but these invitation-link settings are not set/);
    for (const name of ["ANDROID_PLAY_STORE_URL", "IOS_BUNDLE_IDS", "ANDROID_PACKAGE_NAMES", "ANDROID_SHA256_FINGERPRINTS"]) expect(out()).toContain(name);
    expect(out()).not.toMatch(/IOS_APP_STORE_URL\s*$/m);                                 // the ones that ARE set are not listed
  });

  it("invitations ON with a complete configuration: boots", async () => {
    vi.resetModules();
    vi.doMock("../../src/config/groupSavingsConfig", async (orig) => ({ ...(await orig<typeof import("../../src/config/groupSavingsConfig")>()), ENABLE_GROUP_INVITATIONS: true }));
    const gate = await import("../../src/lib/productionReadinessGate");
    { const sg = await import("../../src/lib/pinResetSafeguard"); sg.pinResetSafeguard.reviewOnly = false; sg.APPROVED_CONTACT_CHANNELS.splice(0, 9, "test_channel"); }      // fresh modules: switch the unusable-recovery refusal off again (tested in boot-config)
    productionEnv(FULL_LINK_ENV);
    expect(() => gate.runProductionReadinessGate()).not.toThrow();
  });

  it("outside production the gate does nothing at all", () => {
    productionEnv({ NODE_ENV: "development", APP_ENV: "development", IOS_APP_STORE_URL: "https://evil.example.com/x" });
    expect(() => runProductionReadinessGate()).not.toThrow();
    expect(printed).toEqual([]);
  });
});

describe("the offline repository check", () => {
  it("passes on the repository as it is, and reports the two production identifiers as pending decisions (not errors)", () => {
    const r = check(ROOT);
    expect(r.errors).toEqual([]);
    expect(r.warnings.join(" ")).toMatch(/ios\.bundleIdentifier/); expect(r.warnings.join(" ")).toMatch(/android\.package/);
    expect(r.warnings).toHaveLength(2);
  });

  /** A throwaway copy of just the files the check reads, so a broken variant never touches the real repository. */
  function scratch(mutate: (dir: string) => void): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "chiuba-linkcheck-"));
    for (const rel of ["app.json", "app.config.js", ".env.example", "src/lib/linkConfig.ts", "backend/src/index.ts"]) {
      fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
      fs.copyFileSync(path.join(ROOT, rel), path.join(dir, rel));
    }
    mutate(dir);
    return dir;
  }
  const rewrite = (dir: string, rel: string, fn: (t: string) => string) => fs.writeFileSync(path.join(dir, rel), fn(fs.readFileSync(path.join(dir, rel), "utf8")));
  const errorsFor = (mutate: (dir: string) => void) => { const d = scratch(mutate); try { return check(d).errors as string[]; } finally { fs.rmSync(d, { recursive: true, force: true }); } };

  it("fails when the default link address is the old placeholder domain, and says so in the source too", () => {
    const e = errorsFor(d => rewrite(d, "src/lib/linkConfig.ts", t => t.replace("https://chiuba.com", "https://chiuba.app")));
    expect(e.some(x => /default APP_BASE_URL must be exactly/.test(x))).toBe(true);
    expect(e.some(x => /wrong spelling of the domain/.test(x))).toBe(true);
  });
  it("fails on a misspelt domain anywhere in source", () => {
    const e = errorsFor(d => { fs.mkdirSync(path.join(d, "src"), { recursive: true }); fs.writeFileSync(path.join(d, "src", "x.ts"), 'export const u = "https://chuba.com/invite";'); });
    expect(e.some(x => /src\/x\.ts: contains a wrong spelling/.test(x))).toBe(true);
  });
  it("fails when the iOS Universal Link declaration is missing", () => {
    const e = errorsFor(d => rewrite(d, "app.json", t => t.replace('"associatedDomains": ["applinks:chiuba.com"]', '"associatedDomains": []')));
    expect(e.some(x => /associatedDomains must include/.test(x))).toBe(true);
  });
  it("fails when the Android App Link declaration is wrong (not verified, wrong path, or wrong host)", () => {
    for (const [from, to] of [['"autoVerify": true', '"autoVerify": false'], ['"pathPrefix": "/invite"', '"pathPrefix": "/join"'], ['"host": "chiuba.com"', '"host": "chiuba.app"']]) {
      const e = errorsFor(d => rewrite(d, "app.json", t => t.replace(from, to)));
      expect(e.some(x => /android\.intentFilters needs/.test(x))).toBe(true);
    }
  });
  it("fails when the public invitation routes are not mounted on the server", () => {
    const e = errorsFor(d => rewrite(d, "backend/src/index.ts", t => t.replace(/invitePublicRoutes/g, "somethingElse")));
    expect(e.some(x => /public invitation routes are not mounted/.test(x))).toBe(true);
  });
});

describe("the generated hosting rules", () => {
  const BACKEND = "https://api.example-backend.test";
  it("Netlify: exactly the three path families, proxied to the backend, nothing else", () => {
    const { file, content } = renderRules({ host: "netlify", backend: BACKEND });
    expect(file).toBe("_redirects");
    expect(content.trim().split("\n")).toEqual([
      "/invite/*  https://api.example-backend.test/invite/:splat  200!",
      "/.well-known/apple-app-site-association  https://api.example-backend.test/.well-known/apple-app-site-association  200!",
      "/.well-known/assetlinks.json  https://api.example-backend.test/.well-known/assetlinks.json  200!",
    ]);
  });
  it("Vercel: exactly the same three rewrites in vercel.json", () => {
    const { file, content } = renderRules({ host: "vercel", backend: BACKEND });
    expect(file).toBe("vercel.json");
    expect(JSON.parse(content)).toEqual({ rewrites: [
      { source: "/invite/:path*", destination: "https://api.example-backend.test/invite/:path*" },
      { source: "/.well-known/apple-app-site-association", destination: "https://api.example-backend.test/.well-known/apple-app-site-association" },
      { source: "/.well-known/assetlinks.json", destination: "https://api.example-backend.test/.well-known/assetlinks.json" },
    ] });
  });
  it.each([
    ["http://api.example.test", /https/], ["https://user:pw@api.example.test", /credentials/], ["https://api.example.test/some/path", /bare origin/],
    ["https://api.example.test/?x=1", /bare origin/], ["https://localhost", /public host/], ["https://10.0.0.5", /public host/],
    ["https://chiuba.com", /loop/], ["https://www.chiuba.com", /loop/], ["not a url", /not a valid address/], ["", /not a valid address/],
  ])("refuses the backend address %s", (bad, why) => { expect(() => validateBackend(bad)).toThrow(why); });
  it("refuses an unknown host and refuses to guess a missing backend", () => {
    expect(() => renderRules({ host: "apache", backend: BACKEND })).toThrow(/must be "netlify" or "vercel"/);
    expect(() => renderRules({ host: "vercel", backend: undefined })).toThrow();
  });
});

describe("the post-deployment verifier", () => {
  let server: Server; let base: string;
  const saved: Record<string, string | undefined> = {};
  beforeAll(async () => {
    const app = express(); app.use(invitePublic);
    await new Promise<void>(r => { server = app.listen(0, r as () => void); });
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => { await new Promise(r => server.close(r)); });
  beforeEach(() => { for (const k of LINK_KEYS) { saved[k] ??= process.env[k]; delete process.env[k]; } });
  afterEach(() => { for (const k of LINK_KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } });

  it("passes a correctly configured deployment on every check", async () => {
    Object.assign(process.env, FULL_LINK_ENV);
    const rs = await verify(base);
    expect(rs.filter((r: { ok: boolean }) => !r.ok)).toEqual([]);
    expect(rs.length).toBe(12);                                             // 3 + 3 for the two association files, 2 for each of the 3 devices
  });

  it("fails an unconfigured deployment, and for the right reasons: no association files, and phones are not sent to the stores", async () => {
    const rs: { name: string; ok: boolean }[] = await verify(base);
    const failed = rs.filter(r => !r.ok).map(r => r.name);
    expect(failed.some(n => /apple-app-site-association is served directly/.test(n))).toBe(true);
    expect(failed.some(n => /assetlinks\.json is served directly/.test(n))).toBe(true);
    expect(failed.some(n => /^iPhone: goes to an official App Store/.test(n))).toBe(true);
    expect(failed.some(n => /^Android: goes to Google Play/.test(n))).toBe(true);
    expect(rs.find(r => /^Desktop: goes to the website home/.test(r.name))!.ok).toBe(true);   // the safe fallback still works
  });

  it("fails a deployment whose redirect shows a page (a body) instead of redirecting bare", async () => {
    const app = express();
    app.get("/invite/:t", (_req, res) => res.status(302).set("Location", "https://chiuba.com/").send("<html>Redirecting</html>"));
    const s: Server = await new Promise(r => { const x = app.listen(0, () => r(x)); });
    try {
      const rs: { name: string; ok: boolean }[] = await verify(`http://127.0.0.1:${(s.address() as AddressInfo).port}`);
      expect(rs.filter(r => /a bare redirect \(302, no page\)/.test(r.name)).every(r => !r.ok)).toBe(true);
    } finally { await new Promise(r => s.close(r)); }
  });

  it("fails a deployment whose association file is served through a redirect", async () => {
    const app = express();
    app.get("/.well-known/apple-app-site-association", (_req, res) => res.redirect(301, "/elsewhere"));
    const s: Server = await new Promise(r => { const x = app.listen(0, () => r(x)); });
    try {
      const rs: { name: string; ok: boolean }[] = await verify(`http://127.0.0.1:${(s.address() as AddressInfo).port}`);
      expect(rs.find(r => /apple-app-site-association is served directly/.test(r.name))!.ok).toBe(false);
    } finally { await new Promise(r => s.close(r)); }
  });
});
