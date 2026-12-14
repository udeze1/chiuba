// Multi-factor authentication for admins, built on Supabase Auth's own TOTP MFA
// (authenticator-app codes). CHiUBA stores no secrets: enrolment, challenge and
// verification all happen inside Supabase Auth, which marks a session that has
// passed a second factor with the JWT claim `aal: "aal2"`. The only CHiUBA
// logic is: when MFA is required, an admin request must carry an aal2 token.
//
//   ADMIN_REQUIRE_MFA=true   require aal2 for every admin route
//   ADMIN_REQUIRE_MFA=false  do not require it
//   unset                    required in production, not required elsewhere

export function adminMfaRequired(env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = (env.ADMIN_REQUIRE_MFA ?? "").toLowerCase();
  if (raw === "true") return true;
  if (raw === "false") return false;
  return env.NODE_ENV === "production";
}

// Reads the claims of a JWT that authMiddleware has ALREADY verified with
// Supabase. Returns {} for anything unreadable. Never trust this on its own.
export function decodeJwtClaims(token: string | undefined): Record<string, unknown> {
  try {
    const seg = token?.split(".")[1];
    if (!seg) return {};
    return JSON.parse(Buffer.from(seg, "base64url").toString("utf8")) as Record<string, unknown>;
  } catch {
    return {};
  }
}

export const hasSecondFactor = (token: string | undefined): boolean => decodeJwtClaims(token).aal === "aal2";

// ── Supabase Auth (GoTrue) MFA calls, made as the signed-in user ────────────

const base = () => `${process.env.SUPABASE_URL}/auth/v1`;

async function gotrue<T>(path: string, userToken: string, init: { method?: string; body?: unknown } = {}): Promise<{ ok: boolean; status: number; data: T }> {
  const res = await fetch(`${base()}${path}`, {
    method: init.method ?? "GET",
    headers: {
      apikey: process.env.SUPABASE_SERVICE_ROLE_KEY!,
      Authorization: `Bearer ${userToken}`,
      "Content-Type": "application/json",
    },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  const text = await res.text();
  let data: unknown = {};
  try { data = text ? JSON.parse(text) : {}; } catch { data = { message: text.slice(0, 200) }; }
  return { ok: res.ok, status: res.status, data: data as T };
}

export type MfaFactor = { id: string; friendly_name?: string; factor_type: string; status: "verified" | "unverified" };

export async function listFactors(userToken: string): Promise<MfaFactor[]> {
  const r = await gotrue<{ factors?: MfaFactor[] }>("/user", userToken);
  if (!r.ok) throw new Error(`Could not read MFA factors (${r.status})`);
  return (r.data.factors ?? []).filter((f) => f.factor_type === "totp");
}

export async function enrollTotp(userToken: string): Promise<{ factorId: string; qrCode: string; secret: string; uri: string }> {
  // A half-finished earlier enrolment would block a new one; remove unverified factors first.
  for (const f of (await listFactors(userToken)).filter((x) => x.status === "unverified")) {
    await gotrue(`/factors/${f.id}`, userToken, { method: "DELETE" });
  }
  const r = await gotrue<{ id?: string; totp?: { qr_code: string; secret: string; uri: string }; msg?: string; message?: string; error_description?: string }>(
    "/factors", userToken, { method: "POST", body: { factor_type: "totp", issuer: "CHiUBA Ops", friendly_name: `CHiUBA Ops ${new Date().toISOString().slice(0, 16)}` } },
  );
  if (!r.ok || !r.data.id || !r.data.totp) throw new Error(r.data.msg ?? r.data.message ?? r.data.error_description ?? `MFA enrolment failed (${r.status})`);
  return { factorId: r.data.id, qrCode: r.data.totp.qr_code, secret: r.data.totp.secret, uri: r.data.totp.uri };
}

// Challenge + verify in one step. On success Supabase returns a NEW session
// whose token carries aal2; the caller must switch to it.
export async function verifyTotp(userToken: string, factorId: string, code: string): Promise<{ accessToken: string; refreshToken: string }> {
  const ch = await gotrue<{ id?: string; msg?: string; message?: string }>(`/factors/${factorId}/challenge`, userToken, { method: "POST", body: {} });
  if (!ch.ok || !ch.data.id) throw new Error(ch.data.msg ?? ch.data.message ?? `MFA challenge failed (${ch.status})`);
  const v = await gotrue<{ access_token?: string; refresh_token?: string; msg?: string; message?: string; error_description?: string }>(
    `/factors/${factorId}/verify`, userToken, { method: "POST", body: { challenge_id: ch.data.id, code } },
  );
  if (!v.ok || !v.data.access_token || !v.data.refresh_token) throw new Error(v.data.msg ?? v.data.message ?? v.data.error_description ?? "That code was not accepted");
  return { accessToken: v.data.access_token, refreshToken: v.data.refresh_token };
}
