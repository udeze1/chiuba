import type { Request } from "express";
import { createClient } from "@supabase/supabase-js";
import { logger } from "./logger";

// Stage 3.2a (Day 36): calls a database function AS THE SIGNED-IN ADMINISTRATOR, so that the DATABASE (not this server) establishes who is acting.
//
//  * The caller's ORIGINAL access token, from the Authorization header that authMiddleware already validated, is forwarded unchanged. It is never taken from a body, query or any other request-controlled field, never logged,
//    never stored.
//  * The API key is the project's PUBLISHABLE key (SUPABASE_PUBLISHABLE_KEY). If it is missing, or looks like (or equals) a secret / service-role credential, the call is REFUSED with a configuration error. This file does not
//    import the shared service-role client and never falls back to it, to the legacy anon key, or to the secret key: a forwarding failure is an error, not a reason to act as the backend.
//  * PostgREST verifies the token's signature and expiry and passes the claims to PostgreSQL as request.jwt.claims; the database function (staff_actor) does the rest. This helper sends NO actor, owner or permission argument.
//
// Result kinds are deliberately coarse; database messages and details are never returned to the caller (they are logged by code only).
export type ForwardedRpcResult =
  | { ok: true; data: unknown }
  | { ok: false; kind: "not_configured" | "no_token" | "token_rejected" | "refused" | "rejected" | "error"; httpStatus: 400 | 401 | 403 | 500 | 503; code: string };

export interface ForwardedRpcDeps { env?: NodeJS.ProcessEnv; fetch?: typeof fetch; }

export function bearerToken(req: Pick<Request, "headers">): string | null {
  const raw = req.headers?.authorization;
  if (typeof raw !== "string") return null;
  const m = /^Bearer\s+(\S+)$/i.exec(raw.trim());
  return m ? m[1] : null;
}

const payloadRole = (jwt: string): string | null => {
  try { const seg = jwt.split(".")[1]; return seg ? String((JSON.parse(Buffer.from(seg, "base64url").toString("utf8")) as { role?: unknown }).role ?? "") : null; } catch { return null; }
};

/** The publishable key, or why it cannot be used. Never returns or logs the value of a refused key. */
export function resolvePublishableKey(env: NodeJS.ProcessEnv = process.env): { key: string } | { error: "missing" | "looks_like_secret" } {
  const key = (env.SUPABASE_PUBLISHABLE_KEY ?? "").trim();
  if (!key) return { error: "missing" };
  const service = (env.SUPABASE_SERVICE_ROLE_KEY ?? "").trim();
  if (key.startsWith("sb_secret_") || (service && key === service) || payloadRole(key) === "service_role") return { error: "looks_like_secret" };
  return { key };
}

export async function callAsSignedInUser(req: Pick<Request, "headers">, fn: string, args: Record<string, unknown>, deps: ForwardedRpcDeps = {}): Promise<ForwardedRpcResult> {
  const env = deps.env ?? process.env;
  const token = bearerToken(req);
  if (!token) return { ok: false, kind: "no_token", httpStatus: 401, code: "STAFF_IDENTITY_TOKEN_REQUIRED" };
  const url = (env.SUPABASE_URL ?? "").trim();
  const k = resolvePublishableKey(env);
  if (!url || "error" in k) { logger.error("Staff identity call refused: configuration", { reason: !url ? "missing_url" : (k as { error: string }).error }); return { ok: false, kind: "not_configured", httpStatus: 503, code: "STAFF_IDENTITY_NOT_CONFIGURED" }; }
  let res: { data: unknown; error: { code?: string | number; message?: string } | null; status?: number };
  try {
    const client = createClient(url, k.key, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }, global: { headers: { Authorization: `Bearer ${token}` }, ...(deps.fetch ? { fetch: deps.fetch } : {}) } });
    res = await (client as unknown as { rpc: (f: string, a: Record<string, unknown>) => Promise<typeof res> }).rpc(fn, args);
  } catch {
    logger.error("Staff identity call failed", { fn, code: "transport" });
    return { ok: false, kind: "error", httpStatus: 500, code: "STAFF_IDENTITY_UNAVAILABLE" };
  }
  if (!res.error) return { ok: true, data: res.data };
  const code = String(res.error.code ?? "");
  if (code === "42501") return { ok: false, kind: "refused", httpStatus: 403, code: "STAFF_IDENTITY_REFUSED" };               // the database refused: not a verified active administrator, or not permitted
  if (code === "23514") return { ok: false, kind: "rejected", httpStatus: 400, code: "STAFF_ADMIN_REQUEST_REJECTED" };      // a database check or guard (for example the wildcard-value constraint) refused the request itself: a stable 400, never the database text
  // PGRST301 = token invalid (signature / no matching key), PGRST302 = no usable credential, PGRST303 = JWT claims validation failed (an EXPIRED token). A bare HTTP 401 from the API gateway (no PostgREST code) is the same class. 42501 is handled above and is never an authentication failure.
  if (code === "PGRST301" || code === "PGRST302" || code === "PGRST303" || res.status === 401) return { ok: false, kind: "token_rejected", httpStatus: 401, code: "STAFF_IDENTITY_TOKEN_REJECTED" };   // PostgREST rejected the token itself (signature, expiry)
  logger.error("Staff identity call failed", { fn, code: code || "unknown" });                                                  // fail closed; no database message is returned
  return { ok: false, kind: "error", httpStatus: 500, code: "STAFF_IDENTITY_UNAVAILABLE" };
}
