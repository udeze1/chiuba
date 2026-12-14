import type { Request } from "express";
import { createClient } from "@supabase/supabase-js";

// Calls a database function AS THE SIGNED-IN PERSON, not as the service role. The caller's own access token (already verified by the auth middleware) is forwarded, so the database sees the real session
// (role 'authenticated', that person's subject, their MFA level) and can establish WHO is acting by itself. The service key is used only as the gateway's api key; the database role comes from the token.
// A person's identity is therefore never a parameter that this server (or anyone holding the service key) can fill in: the funding functions are not executable by the service role at all.
export async function rpcAsCaller(req: Request, fn: string, args: Record<string, unknown>): Promise<{ data: unknown; error: { message?: string; code?: string } | null }> {
  const token = String(req.headers.authorization ?? "").replace(/^Bearer\s+/i, "").trim();
  const url = process.env.SUPABASE_URL; const apiKey = process.env.SUPABASE_ANON_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!token) return { data: null, error: { message: "a signed-in session is required", code: "42501" } };
  if (!url || !apiKey) return { data: null, error: { message: "database connection is not configured", code: "XX000" } };
  const client = createClient(url, apiKey, { auth: { persistSession: false, autoRefreshToken: false }, global: { headers: { Authorization: `Bearer ${token}` } } });
  return (client as unknown as { rpc: (f: string, a: Record<string, unknown>) => Promise<{ data: unknown; error: { message?: string; code?: string } | null }> }).rpc(fn, args);
}
