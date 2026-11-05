// ── Where a tapped invitation link goes when the Chiuba app does not take it ─────────────────────────────────
//
// https://chiuba.com/invite/<token> is the one link a leader shares. It is handled in three ways, none of which shows the person a
// web page:
//   1. Chiuba installed -> the phone's operating system opens the app directly (iOS Universal Links, Android App Links). The server is
//      never asked. This needs the association files below to be served from chiuba.com and a build that declares the domain.
//   2. Chiuba not installed -> the browser asks this server, which answers with a redirect straight to the right store listing.
//      For Android the invitation token rides in the Play Store URL's `referrer` parameter, so the installed app can recover it
//      (Google Play Install Referrer).
//   3. Anything else (a desktop browser, an unknown device, or a store listing that is not configured yet) -> the Chiuba website home.
//
// This file only DECIDES. It never touches the database, never validates the token against a group (the app does that on the server
// after sign-in), and it takes every destination from the environment, never from the request, so it cannot be used as an open redirect.

export const INSTALL_REFERRER_PARAM = "chiuba_invite";   // the app's parser (src/lib/installReferrer.ts) uses the same name; a test pins that

export type Platform = "ios" | "android" | "other";

export function classifyPlatform(userAgent: string | undefined | null): Platform {
  const ua = userAgent ?? "";
  if (/android/i.test(ua)) return "android";
  if (/iphone|ipad|ipod/i.test(ua)) return "ios";
  return "other";   // includes iPadOS in desktop mode, whose user agent is indistinguishable from a Mac's
}

// A link token is 32 random bytes in base64url (43 characters). Accept only that shape, so nothing else can be echoed anywhere.
const TOKEN_SHAPE = /^[A-Za-z0-9_-]{20,200}$/;
export const isPlausibleToken = (token: unknown): token is string => typeof token === "string" && TOKEN_SHAPE.test(token);

export type LinkPlatformConfig = {
  webUrl: string;
  iosStoreUrl: string | null;
  androidStoreUrl: string | null;
  appleTeamId: string | null;
  iosBundleIds: string[];
  androidPackages: string[];
  androidFingerprints: string[];
  problems: string[];   // anything configured but malformed (ignored, never used)
};

const APPLE_TEAM_ID = /^[A-Z0-9]{10}$/;
const BUNDLE_ID = /^[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?)+$/;
const ANDROID_PACKAGE = /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$/;
const SHA256_FINGERPRINT = /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/;
const list = (v: string | undefined) => (v ?? "").split(",").map(s => s.trim()).filter(Boolean);

function storeUrl(raw: string | undefined, kind: "ios" | "android", problems: string[]): string | null {
  if (!raw || !raw.trim()) return null;
  try {
    const u = new URL(raw.trim());
    const okHost = kind === "ios" ? /^(apps|itunes)\.apple\.com$/.test(u.hostname) : u.hostname === "play.google.com";
    if (u.protocol !== "https:" || !okHost) throw new Error("not an official store address");
    if (kind === "android" && !u.searchParams.get("id")) throw new Error("a Play listing address must contain id=<package>");
    return u.toString();
  } catch (err) {
    problems.push(`${kind === "ios" ? "IOS_APP_STORE_URL" : "ANDROID_PLAY_STORE_URL"} ignored: ${(err as Error).message}`);
    return null;
  }
}

export function loadLinkPlatformConfig(env: Record<string, string | undefined> = process.env): LinkPlatformConfig {
  const problems: string[] = [];
  let webUrl = "https://chiuba.com/";
  if (env.PUBLIC_WEB_URL) {
    try { const u = new URL(env.PUBLIC_WEB_URL); if (u.protocol === "https:") webUrl = u.origin + "/"; else problems.push("PUBLIC_WEB_URL ignored: must be https"); }
    catch { problems.push("PUBLIC_WEB_URL ignored: not a valid address"); }
  }
  const team = env.APPLE_TEAM_ID?.trim() || null;
  if (team && !APPLE_TEAM_ID.test(team)) problems.push("APPLE_TEAM_ID ignored: must be 10 letters/digits");
  const keep = (name: string, values: string[], re: RegExp, transform = (s: string) => s) =>
    values.filter(v => { const ok = re.test(transform(v)); if (!ok) problems.push(`${name} entry ignored: "${v.slice(0, 40)}" is not valid`); return ok; }).map(transform);
  return {
    webUrl,
    iosStoreUrl: storeUrl(env.IOS_APP_STORE_URL, "ios", problems),
    androidStoreUrl: storeUrl(env.ANDROID_PLAY_STORE_URL, "android", problems),
    appleTeamId: team && APPLE_TEAM_ID.test(team) ? team : null,
    iosBundleIds: keep("IOS_BUNDLE_IDS", list(env.IOS_BUNDLE_IDS), BUNDLE_ID),
    androidPackages: keep("ANDROID_PACKAGE_NAMES", list(env.ANDROID_PACKAGE_NAMES), ANDROID_PACKAGE),
    androidFingerprints: keep("ANDROID_SHA256_FINGERPRINTS", list(env.ANDROID_SHA256_FINGERPRINTS), SHA256_FINGERPRINT, s => s.toUpperCase()),
    problems,
  };
}

// The redirect for a browser that reached the link because the app did not take it.
export function inviteRedirectTarget(p: { userAgent?: string | null; token: unknown; config: LinkPlatformConfig }): string {
  const { config } = p;
  if (!isPlausibleToken(p.token)) return config.webUrl;
  const platform = classifyPlatform(p.userAgent);
  if (platform === "ios" && config.iosStoreUrl) return config.iosStoreUrl;
  if (platform === "android" && config.androidStoreUrl) {
    const u = new URL(config.androidStoreUrl);
    u.searchParams.set("referrer", `${INSTALL_REFERRER_PARAM}=${p.token}`);   // URL-encoded by URLSearchParams; the Play limit is 1,024 characters
    return u.toString();
  }
  return config.webUrl;
}

// apple-app-site-association: which apps may open https://chiuba.com/invite/*. Null until the team id and at least one bundle id are known.
export function buildAppleAppSiteAssociation(config: LinkPlatformConfig): object | null {
  if (!config.appleTeamId || config.iosBundleIds.length === 0) return null;
  return {
    applinks: {
      details: [{ appIDs: config.iosBundleIds.map(b => `${config.appleTeamId}.${b}`), components: [{ "/": "/invite/*" }] }],
    },
  };
}

// assetlinks.json: which Android apps (package + signing certificate) may open the domain's links. Null until both are known.
export function buildAssetLinks(config: LinkPlatformConfig): object[] | null {
  if (config.androidPackages.length === 0 || config.androidFingerprints.length === 0) return null;
  return config.androidPackages.map(pkg => ({
    relation: ["delegate_permission/common.handle_all_urls"],
    target: { namespace: "android_app", package_name: pkg, sha256_cert_fingerprints: config.androidFingerprints },
  }));
}

// What the invitation journey needs from configuration before it can work end to end, and what is wrong with what is there.
//   problems: values that were supplied but are malformed (they are ignored, which would silently switch part of the journey off)
//   missing:  values that are not supplied at all
export type LinkReadiness = { problems: string[]; missing: string[] };

export function linkConfigReadiness(config: LinkPlatformConfig): LinkReadiness {
  const missing: string[] = [];
  if (!config.iosStoreUrl) missing.push("IOS_APP_STORE_URL");
  if (!config.androidStoreUrl) missing.push("ANDROID_PLAY_STORE_URL");
  if (!config.appleTeamId) missing.push("APPLE_TEAM_ID");
  if (config.iosBundleIds.length === 0) missing.push("IOS_BUNDLE_IDS");
  if (config.androidPackages.length === 0) missing.push("ANDROID_PACKAGE_NAMES");
  if (config.androidFingerprints.length === 0) missing.push("ANDROID_SHA256_FINGERPRINTS");
  return { problems: [...config.problems], missing };
}
