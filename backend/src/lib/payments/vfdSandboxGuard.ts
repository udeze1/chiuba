// ── VFD sandbox-only guard (D-MF-16) ─────────────────────────────────────────────────────────────────────────────────────────────────
// Rules, all fail-closed:
//   * mock mode is the default; VFD_MOCK_MODE must be exactly "false" to leave it;
//   * leaving mock mode is NOT enough: a second, explicit switch VFD_SANDBOX_LIVE="true" is also required;
//   * the only host ever allowed is VFD's DEV host, by exact hostname match over https (so a production host, a look-alike
//     host, a URL with user-info or an IP can never pass);
//   * NODE_ENV=production always refuses;
//   * ambiguity (unparseable URL, missing credentials, switch set to anything but "true") refuses.
// Nothing here reads or returns a secret. Sandbox answers are labelled so they can never be mistaken for production settlement.

export const VFD_DEV_HOST = "api-devapps.vfdbank.systems";
export const VFD_SANDBOX_LABEL = "[VFD DEV sandbox - not settlement evidence]";

export type VfdLiveConfig = { ok: true; environment: "sandbox" } | { ok: false; reason: string };

type Env = Record<string, string | undefined>;

/** Throws unless the URL is exactly the VFD DEV host over https. Used by the HTTP client before ANY request. */
export function assertVfdDevHost(baseUrl: string | undefined): void {
  if (!baseUrl) throw new Error("VFD_BASE_URL must be set in the environment to call the VFD API.");
  let u: URL;
  try { u = new URL(baseUrl); } catch { throw new Error("VFD_BASE_URL is not a valid URL: refusing to call VFD."); }
  if (u.protocol !== "https:" || u.hostname !== VFD_DEV_HOST || u.username || u.password || (u.port && u.port !== "443")) {
    throw new Error(`Refusing to call VFD: only the DEV sandbox host (${VFD_DEV_HOST}, https) is permitted in this phase.`);
  }
}

export function evaluateVfdLiveConfig(env: Env = process.env): VfdLiveConfig {
  if (env.NODE_ENV === "production") return { ok: false, reason: "NODE_ENV is production: the VFD sandbox integration never runs in production" };
  if (env.VFD_MOCK_MODE !== "false") return { ok: false, reason: "mock mode is on" };
  if (env.VFD_SANDBOX_LIVE !== "true") return { ok: false, reason: "VFD_SANDBOX_LIVE is not exactly \"true\": the explicit sandbox switch is off" };
  try { assertVfdDevHost(env.VFD_BASE_URL); } catch (e) { return { ok: false, reason: (e as Error).message }; }
  if (!env.VFD_CLIENT_ID || !env.VFD_CLIENT_SECRET) return { ok: false, reason: "VFD sandbox credentials are not configured" };
  return { ok: true, environment: "sandbox" };
}
