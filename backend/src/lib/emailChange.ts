import { logger } from "./logger";

// Day 60: verified email change. The customer-facing change-email route used to call the Auth admin API with email_confirm: true, which marks ANY address confirmed without
// proof that the customer holds it. It now uses Supabase Auth's own verified email change instead:
//   1. REQUEST: the customer's OWN access token (forwarded unchanged, like lib/forwardedUserRpc.ts) asks Auth to change the address (PUT /auth/v1/user {email}). Auth records the new
//      address as PENDING and sends a code to it; the account's email is NOT changed and is NOT confirmed.
//   2. CONFIRM: the code is verified by Auth (POST /auth/v1/verify, type email_change). Only after Auth itself reports the account's address equal to the new one and confirmed does the
//      route copy it into the users table.
// Nothing here uses the service-role key to set an address. The publishable key is the only API key; a missing key, or one that looks like a secret, refuses the call.
// Result kinds are coarse; Auth messages are never returned (logged by code only).
export type EmailChangeResult =
  | { ok: true }
  | { ok: false; kind: "no_token" | "not_configured" | "already_registered" | "invalid_code" | "rate_limited" | "error"; httpStatus: 400 | 401 | 429 | 500 | 503; code: string };

export interface EmailChangeDeps { env?: NodeJS.ProcessEnv; fetch?: typeof fetch; }

const payloadRole = (jwt: string): string | null => {
  try { const seg = jwt.split(".")[1]; return seg ? String((JSON.parse(Buffer.from(seg, "base64url").toString("utf8")) as { role?: unknown }).role ?? "") : null; } catch { return null; }
};

function config(env: NodeJS.ProcessEnv): { url: string; key: string } | null {
  const url = (env.SUPABASE_URL ?? "").trim().replace(/\/+$/, "");
  const key = (env.SUPABASE_PUBLISHABLE_KEY ?? "").trim();
  const service = (env.SUPABASE_SERVICE_ROLE_KEY ?? "").trim();
  if (!url || !key || key.startsWith("sb_secret_") || (service && key === service) || payloadRole(key) === "service_role") return null;
  return { url, key };
}

export const normaliseEmail = (e: unknown): string | null =>
  typeof e === "string" && e.length <= 200 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e.trim()) ? e.trim().toLowerCase() : null;

async function call(path: string, init: { method: string; body: unknown; token?: string }, deps: EmailChangeDeps): Promise<{ status: number; body: { code?: string | number; error_code?: string } | null } | "transport" | "not_configured"> {
  const cfg = config(deps.env ?? process.env);
  if (!cfg) { logger.error("Email change refused: configuration"); return "not_configured"; }
  const f = deps.fetch ?? fetch;
  try {
    const res = await f(`${cfg.url}/auth/v1${path}`, {
      method: init.method,
      headers: { "Content-Type": "application/json", apikey: cfg.key, ...(init.token ? { Authorization: `Bearer ${init.token}` } : {}) },
      body: JSON.stringify(init.body),
    });
    let body: { code?: string | number; error_code?: string } | null = null;
    try { body = (await res.json()) as typeof body; } catch { body = null; }
    return { status: res.status, body };
  } catch { return "transport"; }
}

const failure = (r: "transport" | "not_configured"): EmailChangeResult =>
  r === "not_configured"
    ? { ok: false, kind: "not_configured", httpStatus: 503, code: "EMAIL_CHANGE_NOT_CONFIGURED" }
    : { ok: false, kind: "error", httpStatus: 500, code: "EMAIL_CHANGE_UNAVAILABLE" };

/** Step 1: ask Auth to send a code to the NEW address, as the signed-in customer. Never changes or confirms the current address. */
export async function requestEmailChange(token: string | null, newEmail: string, deps: EmailChangeDeps = {}): Promise<EmailChangeResult> {
  if (!token) return { ok: false, kind: "no_token", httpStatus: 401, code: "EMAIL_CHANGE_TOKEN_REQUIRED" };
  const r = await call("/user", { method: "PUT", body: { email: newEmail }, token }, deps);
  if (r === "transport" || r === "not_configured") return failure(r);
  if (r.status >= 200 && r.status < 300) return { ok: true };
  const code = String(r.body?.error_code ?? r.body?.code ?? "");
  if (code === "email_exists" || code === "user_already_exists") return { ok: false, kind: "already_registered", httpStatus: 400, code: "EMAIL_CHANGE_NOT_POSSIBLE" };
  if (r.status === 401 || code === "bad_jwt" || code === "no_authorization" || code === "session_not_found") return { ok: false, kind: "no_token", httpStatus: 401, code: "EMAIL_CHANGE_TOKEN_REJECTED" };
  if (r.status === 429 || code === "over_email_send_rate_limit") return { ok: false, kind: "rate_limited", httpStatus: 429, code: "EMAIL_CHANGE_RATE_LIMITED" };
  logger.error("Email change request failed", { code: code || String(r.status) });
  return { ok: false, kind: "error", httpStatus: 500, code: "EMAIL_CHANGE_UNAVAILABLE" };
}

/** Step 2: have Auth verify the code sent to the new address. Success here is NOT enough to copy the address: the caller must also read the account back from Auth. */
export async function verifyEmailChangeCode(newEmail: string, code: string, deps: EmailChangeDeps = {}): Promise<EmailChangeResult> {
  const r = await call("/verify", { method: "POST", body: { type: "email_change", email: newEmail, token: code } }, deps);
  if (r === "transport" || r === "not_configured") return failure(r);
  if (r.status >= 200 && r.status < 300) return { ok: true };
  if (r.status === 429) return { ok: false, kind: "rate_limited", httpStatus: 429, code: "EMAIL_CHANGE_RATE_LIMITED" };
  if (r.status >= 400 && r.status < 500) return { ok: false, kind: "invalid_code", httpStatus: 400, code: "EMAIL_CODE_INVALID" };   // wrong, expired or already used: one answer
  logger.error("Email change verification failed", { code: String(r.body?.error_code ?? r.status) });
  return { ok: false, kind: "error", httpStatus: 500, code: "EMAIL_CHANGE_UNAVAILABLE" };
}
