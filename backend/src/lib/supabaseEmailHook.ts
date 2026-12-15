// ── Supabase "Send Email" auth hook → Termii Email Token API ──────────────────────────────────────────────────────────────────────────────────────────
// SUPABASE STAYS THE AUTHORITY: it generates, expires, rate-limits and VERIFIES every code and issues the session. This hook only DELIVERS the 6-digit code Supabase puts in the
// payload (email_data.token / token_new) through Termii's Email Token endpoint (POST /api/email/otp/send, caller-supplied code). No code is generated, stored, changed or verified here,
// and Termii's Verify Token API is never called (Termii says it cannot verify email codes).
//
// Contract used (Supabase Auth Hooks docs, read 14 Dec 2026; the page's own caveats are kept as caveats):
//   request  { user: { email, new_email?, ... }, email_data: { token, token_hash, token_new, token_hash_new, email_action_type, ... } }, signed with Standard Webhooks (same rule as the SMS hook, OWN secret).
//   success  an empty 200 (we answer 200 {}).   failure  { error: { http_code, message } } as JSON; Supabase gives the hook 5 seconds in total.
//   email_change with Secure Email Change ON carries TWO codes and the field names are REVERSED for historical reasons: (token, token_hash_new) belong to the CURRENT email (user.email);
//   (token_new, token_hash) belong to the NEW email (user.new_email). With it OFF there is ONE code, for the new email.
//
// What it does for each action: signup, magiclink, email, recovery, reauthentication -> the code to user.email. email_change -> as above. invite and every *_notification action carry no code that
// CHiUBA uses: they are REFUSED (400), never answered with a false success; keep those emails disabled in Supabase.
// Fails closed: no secret, bad or stale signature, malformed payload, ambiguous code mapping, an undeliverable generated address (@chiuba.local) or any provider refusal/timeout is an error,
// and in production an unconfigured (mock) provider answers 503, never "sent". Logs carry action, outcome and a masked address only: never a code, key, secret or full address.
import { notificationProviders, type ChannelSendResult } from "./notificationProviders";
import { verifyStandardWebhook, HOOK_PROVIDER_TIMEOUT_MS } from "./supabaseSmsHook";

export type SendEmailHookResult = { status: 200 | 400 | 401 | 500 | 502 | 503; body: Record<string, unknown> };
type Sender = (p: { emailAddress: string; code: string; timeoutMs?: number }) => Promise<ChannelSendResult>;

const CODE_ACTIONS = new Set(["signup", "magiclink", "email", "recovery", "reauthentication"]);
const SIX = /^[0-9]{6}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const fail = (status: 400 | 401 | 500 | 502 | 503, message: string): SendEmailHookResult => ({ status, body: { error: { http_code: status, message } } });

/** a***@d***.com : enough to recognise, not enough to identify */
export function maskEmail(e: string): string { const [l = "", d = ""] = e.split("@"); const dot = d.lastIndexOf("."); return `${l.slice(0, 1)}***@${d.slice(0, 1)}***${dot > 0 ? d.slice(dot) : ""}`; }
const deliverable = (e: unknown): e is string => typeof e === "string" && e.length <= 254 && EMAIL.test(e) && !e.toLowerCase().endsWith("@chiuba.local");

// A delivered (webhook-id, recipient role) is not sent again on a retry or replay (in-memory, per process: an honest limit). Only SUCCESS is remembered, so a failed part can be retried.
const DELIVERED = new Map<string, number>();
const TTL_MS = 6 * 60 * 1000;
const seen = (k: string, now: number) => { for (const [x, t] of DELIVERED) if (now - t > TTL_MS) DELIVERED.delete(x); return DELIVERED.has(k); };
export function _resetEmailHookDedupeForTests(): void { DELIVERED.clear(); }

/** field -> "six digits" | "string(n)" | "empty" | "absent" | "other": the structure only, so the documentation can be checked against a real call without exposing a code, hash or address */
export function payloadShape(p: { user?: Record<string, unknown>; email_data?: Record<string, unknown> }): Record<string, Record<string, string>> {
  const kind = (v: unknown) => (v === undefined ? "absent" : typeof v !== "string" ? "other" : v === "" ? "empty" : SIX.test(v) ? "six digits" : v.includes("@") ? "address" : `string(${v.length})`);
  const pick = (o: Record<string, unknown> | undefined, keys: string[]) => Object.fromEntries(keys.map(k => [k, kind(o?.[k])]));
  return { user: pick(p.user, ["email", "new_email", "phone"]), email_data: pick(p.email_data, ["email_action_type", "token", "token_hash", "token_new", "token_hash_new", "redirect_to", "site_url", "old_email"]) };
}

export async function handleSendEmailHook(rawBody: Buffer | undefined, headers: Record<string, string | string[] | undefined>, deps: { send?: Sender; env?: NodeJS.ProcessEnv; now?: number } = {}): Promise<SendEmailHookResult> {
  const env = deps.env ?? process.env; const send: Sender = deps.send ?? ((p) => notificationProviders.sendAuthEmailCode(p));
  const secret = env.SUPABASE_SEND_EMAIL_HOOK_SECRET;
  if (!secret) return fail(500, "Email hook is not configured");                                                            // never send without being able to verify the caller
  if (!rawBody || !verifyStandardWebhook(rawBody, headers, secret, deps.now)) return fail(401, "Invalid hook signature");
  if (env.AUTH_EMAIL_MOCK_MODE !== "false" && env.NODE_ENV === "production") return fail(503, "Email delivery is not active");   // mock in production must never look like a send

  let p: { user?: { email?: unknown; new_email?: unknown }; email_data?: Record<string, unknown> };
  try { p = JSON.parse(rawBody.toString("utf8")); } catch { return fail(400, "Malformed hook payload"); }
  const d = p.email_data, action = typeof d?.email_action_type === "string" ? d.email_action_type : "";
  if (!d || typeof d !== "object" || !p.user || typeof p.user !== "object" || !action) return fail(400, "Malformed hook payload");
  if (!CODE_ACTIONS.has(action) && action !== "email_change") return fail(400, "Unsupported email action");              // invite and notification emails: refused, never faked
  const s = (v: unknown) => (typeof v === "string" ? v : "");
  // While delivery is NOT live (mock mode) log the SHAPE of the payload so a real Supabase call can be compared with the documentation WITHOUT sending anything: field names, kinds and lengths only, never a value.
  if (env.AUTH_EMAIL_MOCK_MODE !== "false") console.log("[EMAIL_HOOK] payload shape (mock mode, nothing sent):", JSON.stringify(payloadShape(p)));
  const token = s(d.token), tokenNew = s(d.token_new), hash = s(d.token_hash), hashNew = s(d.token_hash_new);

  // Work out exactly which code goes to which address BEFORE sending anything.
  const plan: { role: string; to: unknown; code: string }[] = [];
  if (CODE_ACTIONS.has(action)) plan.push({ role: "user", to: p.user.email, code: token });
  else {
    // The recipient is decided by the HASH each code travels with (documented, reversed names): (token, token_hash_new) = the CURRENT address's pair; (token_new, token_hash) = the NEW address's pair.
    // This stays correct whether Supabase delivers both pairs in one call or one pair per call (not stated in the documentation): a lone code is never mailed to an address its hash does not belong to.
    const tokOk = SIX.test(token), newOk = SIX.test(tokenNew);
    const currentPair = tokOk && !!hashNew, newPair = newOk && !!hash;
    if (currentPair && newPair) plan.push({ role: "current", to: p.user.email, code: token }, { role: "new", to: p.user.new_email, code: tokenNew });      // Secure Email Change ON, both codes
    else if (currentPair && !newOk && !tokenNew) plan.push({ role: "current", to: p.user.email, code: token });                                          // one pair per call: the current address's
    else if (newPair && !tokOk && !token) plan.push({ role: "new", to: p.user.new_email, code: tokenNew });                                               // one pair per call: the new address's
    else if (tokOk && !!hash && !hashNew && !tokenNew) plan.push({ role: "new", to: p.user.new_email, code: token });                                     // Secure Email Change OFF: documented "token with token_hash", for the new address
    else return fail(400, "Ambiguous or missing email change code");                                                                                      // any other combination: refuse rather than guess an address
  }
  for (const x of plan) {
    if (!SIX.test(x.code)) return fail(400, "Malformed hook payload");
    if (!deliverable(x.to)) return fail(400, "No deliverable email address for this message");                             // missing, malformed or a generated @chiuba.local address: nothing is sent
  }

  const hookId = Array.isArray(headers["webhook-id"]) ? headers["webhook-id"][0] : headers["webhook-id"], now = Date.now();
  const todo = plan.filter(x => !(hookId && seen(`${hookId}|${x.role}`, now)));
  let results: ChannelSendResult[];
  try { results = await Promise.all(todo.map(x => send({ emailAddress: x.to as string, code: x.code, timeoutMs: HOOK_PROVIDER_TIMEOUT_MS }))); }
  catch (err) { console.error("[EMAIL_HOOK] provider threw:", (err as Error).message); return fail(502, "Verification email could not be sent"); }
  let allOk = true;
  results.forEach((r, i) => {
    if (r.success) { if (hookId) DELIVERED.set(`${hookId}|${todo[i].role}`, now); }
    else { allOk = false; console.error(`[EMAIL_HOOK] ${action}/${todo[i].role} to ${maskEmail(todo[i].to as string)} not sent: ${r.failedReason ?? "provider error"}`); }
  });
  // "success" means Termii ACCEPTED the message(s); it is not a delivery confirmation. If ANY required message failed, the whole call fails (Supabase then reports it; a retry sends only the missing part).
  return allOk ? { status: 200, body: {} } : fail(502, "Verification email could not be sent");
}
