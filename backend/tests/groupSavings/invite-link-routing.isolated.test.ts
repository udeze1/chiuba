import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import express from "express";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";

// What happens to https://chiuba.com/invite/<token> when the Chiuba app does not take the link. ISOLATED: the real routing decisions, the
// real public routes and the real request logger; no database, no network beyond a local test server.
//
// What this proves: the redirect goes to the right store for the right device, carries the invitation to Android through the Play
// `referrer`, never echoes the token anywhere else, can only ever go to an official store address from configuration (never an address
// supplied in the request), shows no page, and keeps the token out of the logs. The association files are served only when complete.
// What it cannot prove: that chiuba.com is routed to this server, that the stores accept these addresses, or that a phone opens the app.

// Whatever these tests do to the environment, the process's environment is put back EXACTLY as it was when the file started, so nothing here
// can leak into another test file that runs in the same process (the guard test, for one, checks the isolated suite's dead database address).
const ENV_AT_START = { ...process.env };
afterAll(() => {
  for (const k of Object.keys(process.env)) if (!(k in ENV_AT_START)) delete process.env[k];
  Object.assign(process.env, ENV_AT_START);
});

const logged: string[] = [];
vi.mock("../../src/lib/logger", () => ({
  logger: { info: (m: string) => logged.push(m), warn: (m: string) => logged.push(m), error: (m: string) => logged.push(m), debug: (m: string) => logged.push(m) },
}));

import {
  classifyPlatform, isPlausibleToken, loadLinkPlatformConfig, inviteRedirectTarget, buildAppleAppSiteAssociation, buildAssetLinks, INSTALL_REFERRER_PARAM,
} from "../../src/lib/inviteRouting";
import invitePublic from "../../src/routes/invitePublic";
import { requestId, requestLogger, loggablePath } from "../../src/middleware/requestLogger";

const TOKEN = "Zm9vYmFyYmF6cXV4MTIzNDU2Nzg5MDEyMzQ1Njc4OTAxMjM";
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";
const IPAD = "Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";
const PIXEL = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36";
const DESKTOP = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";
const FP1 = Array.from({ length: 32 }, (_, i) => (i * 7 % 256).toString(16).padStart(2, "0").toUpperCase()).join(":");

const FULL_ENV = {
  IOS_APP_STORE_URL: "https://apps.apple.com/ng/app/chiuba/id1234567890",
  ANDROID_PLAY_STORE_URL: "https://play.google.com/store/apps/details?id=app.chiuba.dev",
  APPLE_TEAM_ID: "ABCDE12345",
  IOS_BUNDLE_IDS: "app.chiuba.dev",
  ANDROID_PACKAGE_NAMES: "app.chiuba.dev",
  ANDROID_SHA256_FINGERPRINTS: FP1,
};

describe("which device is which", () => {
  it.each([[IPHONE, "ios"], [IPAD, "ios"], [PIXEL, "android"], [DESKTOP, "other"], [undefined, "other"], ["", "other"]])("%s -> %s", (ua, expected) => {
    expect(classifyPlatform(ua as string | undefined)).toBe(expected);
  });
});

describe("configuration comes only from the environment and is validated", () => {
  it("a complete, valid configuration is accepted exactly", () => {
    const c = loadLinkPlatformConfig(FULL_ENV);
    expect(c).toMatchObject({ iosStoreUrl: FULL_ENV.IOS_APP_STORE_URL, appleTeamId: "ABCDE12345", iosBundleIds: ["app.chiuba.dev"], androidPackages: ["app.chiuba.dev"], androidFingerprints: [FP1], webUrl: "https://chiuba.com/" });
    expect(c.problems).toEqual([]);
    expect(new URL(c.androidStoreUrl!).searchParams.get("id")).toBe("app.chiuba.dev");
  });

  it("with nothing configured every value is empty and the website is the safe fallback", () => {
    expect(loadLinkPlatformConfig({})).toMatchObject({ iosStoreUrl: null, androidStoreUrl: null, appleTeamId: null, iosBundleIds: [], androidPackages: [], androidFingerprints: [], webUrl: "https://chiuba.com/" });
  });

  it("anything that is not an official store address is ignored (so configuration cannot create an open redirect)", () => {
    const c = loadLinkPlatformConfig({
      IOS_APP_STORE_URL: "https://evil.example.com/app", ANDROID_PLAY_STORE_URL: "http://play.google.com/store/apps/details?id=a.b",
    });
    expect(c.iosStoreUrl).toBeNull(); expect(c.androidStoreUrl).toBeNull();
    expect(c.problems.join(" ")).toMatch(/IOS_APP_STORE_URL ignored/); expect(c.problems.join(" ")).toMatch(/ANDROID_PLAY_STORE_URL ignored/);
    expect(loadLinkPlatformConfig({ ANDROID_PLAY_STORE_URL: "https://play.google.com/store/apps" }).androidStoreUrl).toBeNull();   // no id=
  });

  it("malformed team ids, bundle ids, package names and fingerprints are ignored, not guessed at", () => {
    const c = loadLinkPlatformConfig({
      APPLE_TEAM_ID: "short", IOS_BUNDLE_IDS: "not a bundle,app.ok.id", ANDROID_PACKAGE_NAMES: "1bad.pkg,app.ok.pkg",
      ANDROID_SHA256_FINGERPRINTS: `AA:BB,${FP1.toLowerCase()}`,
    });
    expect(c.appleTeamId).toBeNull();
    expect(c.iosBundleIds).toEqual(["app.ok.id"]);
    expect(c.androidPackages).toEqual(["app.ok.pkg"]);
    expect(c.androidFingerprints).toEqual([FP1]);                               // a lower-case fingerprint is normalised, a short one dropped
    expect(c.problems.length).toBeGreaterThanOrEqual(4);
  });

  it("PUBLIC_WEB_URL can only be an https address", () => {
    expect(loadLinkPlatformConfig({ PUBLIC_WEB_URL: "http://chiuba.com" }).webUrl).toBe("https://chiuba.com/");
    expect(loadLinkPlatformConfig({ PUBLIC_WEB_URL: "https://staging.chiuba.com/x/y" }).webUrl).toBe("https://staging.chiuba.com/");
  });
});

describe("where a browser is sent", () => {
  const config = loadLinkPlatformConfig(FULL_ENV);

  it("an iPhone or iPad goes straight to the App Store listing, and the token is not in that address", () => {
    for (const ua of [IPHONE, IPAD]) {
      const to = inviteRedirectTarget({ userAgent: ua, token: TOKEN, config });
      expect(to).toBe(FULL_ENV.IOS_APP_STORE_URL);
      expect(to).not.toContain(TOKEN);
    }
  });

  it("an Android phone goes straight to the Play Store listing with the invitation in the install referrer", () => {
    const to = new URL(inviteRedirectTarget({ userAgent: PIXEL, token: TOKEN, config }));
    expect(`${to.origin}${to.pathname}`).toBe("https://play.google.com/store/apps/details");
    expect(to.searchParams.get("id")).toBe("app.chiuba.dev");
    expect(to.searchParams.get("referrer")).toBe(`${INSTALL_REFERRER_PARAM}=${TOKEN}`);
    expect(to.searchParams.get("referrer")!.length).toBeLessThanOrEqual(1024);   // the Play limit
  });

  it("any other device, or a store that is not configured yet, goes to the website home, never to a store, never with the token", () => {
    expect(inviteRedirectTarget({ userAgent: DESKTOP, token: TOKEN, config })).toBe("https://chiuba.com/");
    const bare = loadLinkPlatformConfig({});
    for (const ua of [IPHONE, PIXEL]) expect(inviteRedirectTarget({ userAgent: ua, token: TOKEN, config: bare })).toBe("https://chiuba.com/");
    expect(inviteRedirectTarget({ userAgent: PIXEL, token: TOKEN, config: loadLinkPlatformConfig({ IOS_APP_STORE_URL: FULL_ENV.IOS_APP_STORE_URL }) })).toBe("https://chiuba.com/");
  });

  it("a malformed token is never echoed anywhere: it sends the person to the website home", () => {
    for (const bad of ["short", "has space and more padding here", "../../etc/passwd", "a".repeat(201), "https://evil.example.com/xxxxxxxxxxxxxxxxxxxxxx", undefined, 42]) {
      expect(isPlausibleToken(bad)).toBe(false);
      expect(inviteRedirectTarget({ userAgent: PIXEL, token: bad, config })).toBe("https://chiuba.com/");
    }
    expect(isPlausibleToken(TOKEN)).toBe(true);
  });
});

describe("the association files", () => {
  it("apple-app-site-association: absent until the team id AND a bundle id are known; then it opens only /invite/*", () => {
    expect(buildAppleAppSiteAssociation(loadLinkPlatformConfig({ APPLE_TEAM_ID: "ABCDE12345" }))).toBeNull();
    expect(buildAppleAppSiteAssociation(loadLinkPlatformConfig({ IOS_BUNDLE_IDS: "app.chiuba.dev" }))).toBeNull();
    expect(buildAppleAppSiteAssociation(loadLinkPlatformConfig({ ...FULL_ENV, IOS_BUNDLE_IDS: "app.chiuba.dev,app.chiuba" }))).toEqual({
      applinks: { details: [{ appIDs: ["ABCDE12345.app.chiuba.dev", "ABCDE12345.app.chiuba"], components: [{ "/": "/invite/*" }] }] },
    });
  });

  it("assetlinks.json: absent until a package AND a signing fingerprint are known; then one statement per package", () => {
    expect(buildAssetLinks(loadLinkPlatformConfig({ ANDROID_PACKAGE_NAMES: "app.chiuba.dev" }))).toBeNull();
    expect(buildAssetLinks(loadLinkPlatformConfig({ ANDROID_SHA256_FINGERPRINTS: FP1 }))).toBeNull();
    expect(buildAssetLinks(loadLinkPlatformConfig({ ...FULL_ENV, ANDROID_PACKAGE_NAMES: "app.chiuba.dev,app.chiuba" }))).toEqual([
      { relation: ["delegate_permission/common.handle_all_urls"], target: { namespace: "android_app", package_name: "app.chiuba.dev", sha256_cert_fingerprints: [FP1] } },
      { relation: ["delegate_permission/common.handle_all_urls"], target: { namespace: "android_app", package_name: "app.chiuba", sha256_cert_fingerprints: [FP1] } },
    ]);
  });
});

describe("the public routes", () => {
  let server: Server; let base: string;
  const saved: Record<string, string | undefined> = {};
  const KEYS = Object.keys(FULL_ENV).concat(["PUBLIC_WEB_URL"]);
  beforeAll(async () => {
    const app = express(); app.use(requestId); app.use(requestLogger); app.use(invitePublic);
    await new Promise<void>(r => { server = app.listen(0, r as () => void); });
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => { await new Promise(r => server.close(r)); });
  beforeEach(() => { logged.length = 0; for (const k of KEYS) { saved[k] ??= process.env[k]; delete process.env[k]; } });
  const configure = (env: Record<string, string>) => Object.assign(process.env, env);
  const get = (path: string, ua?: string) => fetch(base + path, { redirect: "manual", headers: ua ? { "user-agent": ua } : {} });

  it("an iPhone is redirected (302, no body, not cached) to the App Store", async () => {
    configure(FULL_ENV);
    const res = await get(`/invite/${TOKEN}`, IPHONE);
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe(FULL_ENV.IOS_APP_STORE_URL);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("referrer-policy")).toBe("no-referrer");
    expect(await res.text()).toBe("");                                          // nothing is rendered for the person
  });

  it("an Android phone is redirected to Google Play carrying the invitation", async () => {
    configure(FULL_ENV);
    const res = await get(`/invite/${TOKEN}`, PIXEL);
    expect(res.status).toBe(302);
    expect(new URL(res.headers.get("location")!).searchParams.get("referrer")).toBe(`${INSTALL_REFERRER_PARAM}=${TOKEN}`);
  });

  it("with no store configured, or a desktop browser, the redirect is the website home and the token goes nowhere", async () => {
    const bare = await get(`/invite/${TOKEN}`, IPHONE);
    expect(bare.headers.get("location")).toBe("https://chiuba.com/");
    configure(FULL_ENV);
    const desktop = await get(`/invite/${TOKEN}`, DESKTOP);
    expect(desktop.headers.get("location")).toBe("https://chiuba.com/");
    expect(desktop.headers.get("location")).not.toContain(TOKEN);
  });

  it("the token is never written to the logs (the path is masked)", async () => {
    configure(FULL_ENV);
    await get(`/invite/${TOKEN}`, PIXEL);
    await new Promise(r => setTimeout(r, 50));
    expect(logged.length).toBeGreaterThan(0);
    expect(logged.join("\n")).not.toContain(TOKEN);
    expect(logged.join("\n")).toContain("GET /invite/[REDACTED]");
    expect(loggablePath(`/groups/invite/${TOKEN}/preview`)).toBe("/groups/invite/[REDACTED]/preview");
    expect(loggablePath("/groups/abc/invitation-links")).toBe("/groups/abc/invitation-links");   // other paths untouched
    expect(loggablePath("/health")).toBe("/health");
  });

  it("the association files are 404 until configured, then served as JSON", async () => {
    expect((await get("/.well-known/apple-app-site-association")).status).toBe(404);
    expect((await get("/.well-known/assetlinks.json")).status).toBe(404);
    configure(FULL_ENV);
    const aasa = await get("/.well-known/apple-app-site-association");
    expect(aasa.status).toBe(200); expect(aasa.headers.get("content-type")).toMatch(/application\/json/);
    expect((await aasa.json()).applinks.details[0].appIDs).toEqual(["ABCDE12345.app.chiuba.dev"]);
    const al = await get("/.well-known/assetlinks.json");
    expect(al.status).toBe(200); expect(al.headers.get("content-type")).toMatch(/application\/json/);
    expect((await al.json())[0].target.package_name).toBe("app.chiuba.dev");
  });

  it("restores the environment", () => { for (const k of KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } expect(true).toBe(true); });
});
