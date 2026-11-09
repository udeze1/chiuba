// Delivery and checking of the code for the NEW phone number, using Supabase's own phone-change mechanism (GoTrue): PUT /auth/v1/user with the customer's own access token starts
// the change and sends a code to the new number through the configured SMS route (our Send-SMS hook -> Termii); POST /auth/v1/verify (type phone_change) accepts it and confirms the
// new number on the auth side. Supabase generates, expires and single-uses the code; we only call it.
//
// STATUS: NOT VERIFIED against a real Supabase project. Whether the Send-SMS hook receives the new number (and sends the code THERE, not to the old number) has not been tested on a
// disposable project, and no real SMS may be sent without approval. The route therefore refuses the real path unless PHONE_CHANGE_NATIVE_VERIFIED=true is set deliberately after that
// test passes. The development (mock) path does not use this file.
export type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body?: string }) => Promise<{ ok: boolean; status: number; text: () => Promise<string> }>;

const base = (env: Record<string, string | undefined>) => `${env.SUPABASE_URL}/auth/v1`;
const headers = (accessToken: string, env: Record<string, string | undefined>) => ({ "content-type": "application/json", apikey: env.SUPABASE_SERVICE_ROLE_KEY ?? "", authorization: `Bearer ${accessToken}` });

/** Ask Supabase to send a code to the new number (digits only, no plus). */
export async function startPhoneChange(accessToken: string, newPhoneBare: string, fetchFn: FetchLike = fetch as unknown as FetchLike, env: Record<string, string | undefined> = process.env): Promise<boolean> {
  try {
    const r = await fetchFn(`${base(env)}/user`, { method: "PUT", headers: headers(accessToken, env), body: JSON.stringify({ phone: newPhoneBare }) });
    return r.ok;
  } catch { return false; }
}

/** Check the code Supabase sent to the new number. */
export async function confirmPhoneChange(accessToken: string, newPhoneBare: string, code: string, fetchFn: FetchLike = fetch as unknown as FetchLike, env: Record<string, string | undefined> = process.env): Promise<boolean> {
  try {
    const r = await fetchFn(`${base(env)}/verify`, { method: "POST", headers: headers(accessToken, env), body: JSON.stringify({ type: "phone_change", phone: newPhoneBare, token: code }) });
    return r.ok;
  } catch { return false; }
}
