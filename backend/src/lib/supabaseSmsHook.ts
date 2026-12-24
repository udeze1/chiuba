// ── Supabase "Send SMS" auth hook → Termii ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
// Why a hook and not a self-issued OTP: Supabase Auth keeps generating, expiring, rate-limiting and verifying the code and issuing the session (all existing
// security controls, unchanged). The only thing replaced is DELIVERY: instead of Supabase's own SMS provider (disabled), Supabase calls this endpoint with the
// code and we send it through Termii. Nothing here stores or validates a code.
//
// Security: Supabase signs the call (Standard Webhooks: HMAC-SHA256 of "<id>.<timestamp>.<raw body>" with the base64 secret). An unsigned, wrongly signed, stale
// or replayed-timestamp call is refused and nothing is sent. The code is never logged. Hosted wiring (Auth → Hooks → Send SMS) is a Chiuba-dev/launch setting:
// docs/launch/CHIUBA_LAUNCH_TRIGGER_REGISTER.md section 2.x.
import crypto from "node:crypto";
import { performance } from "node:perf_hooks";
import { buildOtpMessage } from "./otpMessages";
import { isProductionEnvironment } from "./productionEnvironment";
import { notificationProviders, type ChannelSendResult } from "./notificationProviders";
import { MemoryHookLedger, postgresHookLedger, unconfiguredHookLedger, withTimeout, LEDGER_TTL_MS, BEGIN_TIMEOUT_MS, MARK_TIMEOUT_MS, FINISH_TIMEOUT_MS, type HookLedger, type FinishOutcome, type BeginResult } from "./smsHookLedger";

export const HOOK_TOLERANCE_SECONDS = 300;
/** Supabase gives an HTTP auth hook 5 seconds IN TOTAL (docs, auth-hooks overview). The Termii call inside the hook therefore gets at most 3.5 s, leaving margin for the network and our own work. */
export const HOOK_PROVIDER_TIMEOUT_MS = 3500;

// DUPLICATE PREVENTION AND RECOVERY. The full state model, its transitions and the reasons are in lib/smsHookLedger.ts; the guarantees and limits are stated in docs/CHiUBA_REAL_DEVICE_TESTING.md section 7G.
// Request lifecycle (after the signature, timestamp, payload, mock-in-production and expiry checks, which are unchanged):
//   1. SAME-PROCESS single flight (IN_FLIGHT): a request whose id is already being sent by this process sends nothing and answers with that request's result (bounded wait, then 504).
//   2. ledger.begin: claim the id, or learn its state: ACCEPTED -> 200 (not sent again); in progress elsewhere -> 409; UNKNOWN / RECONCILIATION_REQUIRED -> 504 (NOT sent again); ledger unreachable -> 503, FAIL CLOSED.
//   3. ledger.markSending BEFORE the provider call. If this cannot be recorded, nothing is sent (fail closed): a call that cannot be recorded could be repeated by a crashed-and-restarted owner.
//   4. the provider call (3.5 s cap). Outcome: accepted -> 200; REJECTED (Termii refused, or the request provably never left this machine) -> 502 and the id may be retried; UNKNOWN (timeout, reset, 5xx, 429,
//      unreadable answer, a thrown error, or any failure the adapter did not classify) -> 504 and the id is NEVER sent again automatically. We never claim delivery: 200 means ACCEPTED by Termii.
//   5. ledger.finish records the outcome (best effort: if it cannot be written the entry stays SENDING, which later reads as "may have been sent").
// No response ever carries a retry-after header, so Supabase (which retries only 429/503 WITH that header) does not re-call the hook; a customer who gets an error asks for a new code (a NEW webhook-id).
const DELIVERED_IDS = new Map<string, number>();
const IN_FLIGHT = new Map<string, Promise<SendSmsHookResult>>();
const DEDUPE_TTL_MS = LEDGER_TTL_MS;
const FOLLOWER_WAIT_MS = 4500;
const memoryLedger = new MemoryHookLedger();
function alreadyDelivered(id: string | undefined, nowMs: number): boolean {
  for (const [k, t] of DELIVERED_IDS) if (nowMs - t > DEDUPE_TTL_MS) DELIVERED_IDS.delete(k);
  return !!id && DELIVERED_IDS.has(id);
}
export function _resetHookDedupeForTests(): void { DELIVERED_IDS.clear(); IN_FLIGHT.clear(); memoryLedger.clear(); }
/**
 * The ledger in use. Mock mode (nothing is sent) and any test runner use the per-process ledger and touch no database. For LIVE delivery the choice must be explicit: HOOK_LEDGER=postgres selects the shared ledger (needs the
 * PROPOSED migration, not applied); HOOK_LEDGER=memory selects the per-process one OUTSIDE PRODUCTION ONLY (local development). In production (NODE_ENV or APP_ENV) the shared ledger is mandatory: "memory", unset and any typo FAIL CLOSED
 * (nothing is claimed, so nothing is sent), and no setting overrides that. There is no fallback from postgres to memory anywhere: an unreachable or incomplete shared ledger answers "unavailable" and the hook sends nothing.
 * validateEnv refuses to boot in those states first; this is the second line of defence.
 */
export function defaultHookLedger(env: NodeJS.ProcessEnv): HookLedger {
  if (env.SMS_MOCK_MODE !== "false" || env.NODE_ENV === "test" || process.env.VITEST) return memoryLedger;
  if (env.HOOK_LEDGER === "postgres") return postgresHookLedger();
  if (env.HOOK_LEDGER === "memory" && !isProductionEnvironment(env)) return memoryLedger;
  return unconfiguredHookLedger;
}
const LEDGER_HINTS: Record<string, string> = { missing_function: "the shared ledger functions are missing: the proposed migration 20261216100000 has not been applied (or set HOOK_LEDGER=memory for one instance outside production)", permission: "the service role may not execute the ledger functions", timeout: "the ledger database call timed out", error: "the ledger database call failed", not_configured: "HOOK_LEDGER is not a value allowed here (postgres; memory only outside production)" };

/** Standard Webhooks verification. `secret` is the hook secret as Supabase shows it ("v1,whsec_<base64>"). Pure; never throws. */
export function verifyStandardWebhook(rawBody: Buffer | string, headers: Record<string, string | string[] | undefined>, secret: string, nowSeconds: number = Math.floor(Date.now() / 1000)): boolean {
  const h = (k: string) => { const v = headers[k]; return Array.isArray(v) ? v[0] : v; };
  const id = h("webhook-id"), ts = h("webhook-timestamp"), sigHeader = h("webhook-signature");
  if (!id || !ts || !sigHeader || !secret) return false;
  const tsNum = Number(ts); if (!Number.isFinite(tsNum) || Math.abs(nowSeconds - tsNum) > HOOK_TOLERANCE_SECONDS) return false;
  const b64 = secret.replace(/^v1,/, "").replace(/^whsec_/, ""); let key: Buffer; try { key = Buffer.from(b64, "base64"); } catch { return false; }
  if (key.length === 0) return false;
  const body = typeof rawBody === "string" ? rawBody : rawBody.toString("utf8");
  const expected = crypto.createHmac("sha256", key).update(`${id}.${ts}.${body}`).digest();
  for (const part of sigHeader.split(" ")) {
    const [version, sig] = part.split(",");
    if (version !== "v1" || !sig) continue;
    let given: Buffer; try { given = Buffer.from(sig, "base64"); } catch { continue; }
    if (given.length === expected.length && crypto.timingSafeEqual(given, expected)) return true;
  }
  return false;
}

export type SendSmsHookResult = { status: 200 | 400 | 401 | 409 | 500 | 502 | 503 | 504; body: Record<string, unknown> };

// ── TIMING INSTRUMENTATION (measurement only; it changes no timeout, state transition, classification, answer or retry rule) ──────────────────────────────────────────────────────────────────────────────
// One structured line per request that PASSED signature verification: "[SMS_HOOK_TIMING] {json}". Durations use a monotonic clock (performance.now), are in milliseconds with 0.1 ms resolution, and measure each
// step independently: signatureMs, claim (ledger.begin), mark (ledger.markSending), provider (the Termii call), finish (ledger.finish) and totalMs (the whole handler, from entry to answer). A step that did not run has no
// field (an early failure shows only signatureMs and totalMs). "atCap" is true when a step took at least 95% of its own time cap, i.e. it probably ran out of time: it is how a database timeout is told from a fast failure.
// The line holds ONLY numbers, fixed words and an ISO time: never an OTP, phone number, email address, payload, signature, secret, API key, raw webhook id or any hash of one. It measures the handler only, not
// Supabase-to-Render network time, Render's own queueing or a cold start before the handler runs (use "up", the process uptime in seconds, to tell a freshly started process from a warm one).
// Requests that fail signature verification, or arrive with no secret configured, write no line (nothing an unauthenticated caller sends can fill the log).
type TimedStep = { ms: number; result: string; atCap: boolean; reason?: string };
type HookTiming = { verified?: boolean; signatureMs?: number; role?: "leader" | "follower" | "cache"; followerWaitMs?: number; ledger?: "memory" | "postgres" | "injected" | "unconfigured"; claim?: TimedStep; mark?: TimedStep; provider?: TimedStep; finish?: TimedStep };
const r1 = (n: number): number => Math.round(n * 10) / 10;
const timedStep = (t0: number, result: string, capMs: number, reason?: string): TimedStep => { const ms = performance.now() - t0; return { ms: r1(ms), result, atCap: ms >= capMs * 0.95, ...(reason ? { reason } : {}) }; };
let HOOK_TIMING_SEQ = 0;
export function classifyHookPath(status: number, tm: HookTiming): string {
  if (status === 400) return "invalid_payload"; if (status === 500) return "misconfigured"; if (status === 409) return "in_progress";
  if (status === 503) return tm.claim?.result === "unavailable" ? "ledger_unavailable" : tm.mark?.result === "unavailable" ? "ledger_unavailable_before_send" : "not_active";
  if (status === 200) return tm.provider ? "accepted_sent" : "already_accepted";
  if (status === 502) return "provider_rejected";
  if (status === 504) return tm.provider ? "provider_ambiguous" : tm.role === "follower" ? "follower_wait_ended" : "blocked_unknown_outcome";
  return "other";
}
function emitHookTiming(tm: HookTiming, status: number, totalMs: number, env: NodeJS.ProcessEnv): void {
  if (!tm.verified) return;
  try {
    const line = { v: 1, at: new Date().toISOString(), n: ++HOOK_TIMING_SEQ, up: Math.round(process.uptime()), status, path: classifyHookPath(status, tm), mock: env.SMS_MOCK_MODE !== "false", ledger: tm.ledger, role: tm.role, totalMs: r1(totalMs), signatureMs: tm.signatureMs === undefined ? undefined : r1(tm.signatureMs), followerWaitMs: tm.followerWaitMs === undefined ? undefined : r1(tm.followerWaitMs), claim: tm.claim, mark: tm.mark, provider: tm.provider, finish: tm.finish };
    console.log("[SMS_HOOK_TIMING] " + JSON.stringify(line));        // undefined fields are dropped by JSON.stringify
  } catch { /* a logging problem must never change what the hook answers */ }
}

/** Full handler logic, separated from Express so it is testable. */
export async function handleSendSmsHook(rawBody: Buffer | undefined, headers: Record<string, string | string[] | undefined>, deps: { send?: (p: { phoneNumber: string; message: string; timeoutMs?: number }) => Promise<ChannelSendResult>; env?: NodeJS.ProcessEnv; now?: number; ledger?: HookLedger } = {}): Promise<SendSmsHookResult> {
  const t0 = performance.now(); const tm: HookTiming = {};
  const out = await handleSendSmsHookCore(rawBody, headers, deps, tm);
  emitHookTiming(tm, out.status, performance.now() - t0, deps.env ?? process.env);
  return out;
}

async function handleSendSmsHookCore(rawBody: Buffer | undefined, headers: Record<string, string | string[] | undefined>, deps: { send?: (p: { phoneNumber: string; message: string; timeoutMs?: number }) => Promise<ChannelSendResult>; env?: NodeJS.ProcessEnv; now?: number; ledger?: HookLedger }, tm: HookTiming): Promise<SendSmsHookResult> {
  const env = deps.env ?? process.env; const send = deps.send ?? ((p) => notificationProviders.sendSMS(p));
  const secret = env.SUPABASE_SEND_SMS_HOOK_SECRET;
  if (!secret) return { status: 500, body: { error: { http_code: 500, message: "SMS hook is not configured" } } };            // fail closed: never send without being able to verify the caller
  const sig0 = performance.now(); const sigOk = !!rawBody && verifyStandardWebhook(rawBody, headers, secret, deps.now); tm.signatureMs = performance.now() - sig0;
  if (!sigOk || !rawBody) return { status: 401, body: { error: { http_code: 401, message: "Invalid hook signature" } } };
  tm.verified = true;
  let payload: { user?: { phone?: string; new_phone?: string }; sms?: { otp?: string } };
  try { payload = JSON.parse(rawBody.toString("utf8")); } catch { return { status: 400, body: { error: { http_code: 400, message: "Malformed hook payload" } } }; }
  // A phone-NUMBER CHANGE code must go to the NEW number (user.new_phone), never the old one. UNVERIFIED against a real Supabase project: whether the hook payload carries new_phone
  // for the phone_change flow must be confirmed on a disposable project before PHONE_CHANGE_NATIVE_VERIFIED is switched on.
  const phone = payload.user?.new_phone || payload.user?.phone, otp = payload.sms?.otp;
  // While delivery is NOT live (mock mode) log which fields the real Supabase payload carried (names and kinds only, never the code or the number): this settles the open phone-change question (does it carry new_phone?) without a send.
  if (env.SMS_MOCK_MODE !== "false") console.log("[SMS_HOOK] payload shape (mock mode, nothing sent):", JSON.stringify({ user: { phone: payload.user?.phone ? "present" : "absent", new_phone: payload.user?.new_phone ? "present" : "absent" }, sms: { otp: otp ? (/^\d{6}$/.test(otp) ? "six digits" : "other") : "absent" } }));
  if (!phone || !/^\+?234\d{10}$/.test(phone) || !otp || !/^\d{4,8}$/.test(otp)) return { status: 400, body: { error: { http_code: 400, message: "Invalid phone or code" } } };
  // Mock SMS in PRODUCTION would answer 200 "sent" while no message leaves, and the customer would wait for a code that never comes. Refuse instead (503), so Supabase reports a real failure. Outside production, mock mode keeps answering 200 (local development).
  if (env.SMS_MOCK_MODE !== "false" && env.NODE_ENV === "production") return { status: 503, body: { error: { http_code: 503, message: "SMS delivery is not active" } } };
  const expiry = Number(env.SMS_OTP_EXPIRY_MINUTES);
  if (!Number.isInteger(expiry) || expiry < 1 || expiry > 1440) return { status: 500, body: { error: { http_code: 500, message: "SMS_OTP_EXPIRY_MINUTES must match the Supabase OTP expiry" } } };   // never state an expiry we have not been told
  const hookId = Array.isArray(headers["webhook-id"]) ? headers["webhook-id"][0] : headers["webhook-id"];
  const err = (status: SendSmsHookResult["status"], message: string): SendSmsHookResult => ({ status, body: { error: { http_code: status, message } } });
  const rejected = err(502, "Verification code could not be sent");
  const ambiguous = err(504, "Verification code delivery could not be confirmed and it was NOT sent again. Please request a new code.");
  if (alreadyDelivered(hookId, Date.now())) { tm.role = "cache"; return { status: 200, body: {} }; }
  // SAME-PROCESS follower: the id is being sent right now by this process. Send nothing; answer with that request's result (bounded wait).
  const leader = hookId ? IN_FLIGHT.get(hookId) : undefined;
  if (leader) { tm.role = "follower"; const w0 = performance.now(); const shared = await withTimeout(leader, FOLLOWER_WAIT_MS, ambiguous); tm.followerWaitMs = performance.now() - w0; return shared; }
  if (!hookId) return err(400, "Missing webhook id");     // unreachable after signature verification (the id is part of the signed content); kept so nothing can ever be sent without one
  const ledger = deps.ledger ?? defaultHookLedger(env); const owner = crypto.randomUUID();
  tm.role = "leader"; tm.ledger = deps.ledger ? "injected" : ledger === memoryLedger ? "memory" : ledger === unconfiguredHookLedger ? "unconfigured" : "postgres";
  const run = async (): Promise<SendSmsHookResult> => {
    const b0 = performance.now();
    const begun = await withTimeout<BeginResult>(ledger.begin(hookId, owner), BEGIN_TIMEOUT_MS + 100, { kind: "unavailable" });   // any ledger, however it is built, is held to the time budget
    tm.claim = timedStep(b0, begun.kind, BEGIN_TIMEOUT_MS, begun.kind === "unavailable" ? begun.reason : undefined);
    if (begun.kind === "accepted") return { status: 200, body: {} };                       // Termii already ACCEPTED this id: nothing is sent again
    if (begun.kind === "in_progress") return err(409, "This verification code is already being sent");
    if (begun.kind === "unknown") return ambiguous;                                         // an earlier attempt may have been queued: never send again automatically
    if (begun.kind === "unavailable") { console.error("[SMS_HOOK] duplicate protection unavailable (reason=" + (begun.reason ?? "unknown") + "): nothing was sent (fail closed). " + (LEDGER_HINTS[begun.reason ?? ""] ?? "")); return err(503, "SMS delivery is temporarily unavailable"); }
    const m0 = performance.now();
    const marked = await withTimeout(ledger.markSending(hookId, owner), MARK_TIMEOUT_MS + 100, "unavailable" as const);
    tm.mark = timedStep(m0, marked, MARK_TIMEOUT_MS);
    if (marked === "lost") return err(409, "This verification code is already being sent");
    if (marked === "unavailable") { console.error("[SMS_HOOK] could not record the send attempt: nothing was sent (fail closed)"); return err(503, "SMS delivery is temporarily unavailable"); }
    // From here the provider MAY have received the request. The provider can THROW (for example live mode without an API key); an unhandled rejection would end the process (lib/lifecycle.ts), so it is caught. A thrown error is AMBIGUOUS.
    let outcome: FinishOutcome = "unknown"; let ref: string | null = null; let threw = false; const p0 = performance.now();
    try {
      const result = await send({ phoneNumber: phone.startsWith("+") ? phone : `+${phone}`, message: buildOtpMessage({ code: otp, expiryMinutes: expiry }), timeoutMs: HOOK_PROVIDER_TIMEOUT_MS });
      // "success" means Termii ACCEPTED the message. It is not a delivery confirmation. Only an explicit "rejected" proves the request was refused or never left; anything unclassified is treated as ambiguous.
      if (result.success) { outcome = "accepted"; ref = result.providerReference; } else if (result.outcome === "rejected") outcome = "rejected";
    } catch (e) { threw = true; console.error("[SMS_HOOK] provider threw:", (e as Error).message); }
    tm.provider = timedStep(p0, threw ? "threw" : outcome, HOOK_PROVIDER_TIMEOUT_MS);
    const f0 = performance.now();
    await withTimeout(ledger.finish(hookId, owner, outcome, ref), FINISH_TIMEOUT_MS + 100, undefined);
    tm.finish = timedStep(f0, "done", FINISH_TIMEOUT_MS);
    if (outcome === "accepted") { DELIVERED_IDS.set(hookId, Date.now()); return { status: 200, body: {} }; }
    return outcome === "rejected" ? rejected : ambiguous;
  };
  // No await between the IN_FLIGHT check above and this set: two simultaneous requests cannot both lead.
  const flight = run();
  IN_FLIGHT.set(hookId, flight);
  try { return await flight; } finally { IN_FLIGHT.delete(hookId); }
}
