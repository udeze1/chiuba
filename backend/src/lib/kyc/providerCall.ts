// Provider reliability controls for KYC and sanctions provider calls (Stage 5). One place that decides: how long a call may take, whether and when it may be retried, how a duplicate or a late answer is treated, and
// what is recorded. It validates no provider field (that is contract.ts / adapter.ts) and invents no provider behaviour.
//
// THE MODEL (the same in contract, adapter, this module and the A3 table)
//   LOGICAL REQUEST  one customer-initiated submission of one operation. It has an OPAQUE random idempotency key (minted here, derived from nothing the customer supplied). Everything below belongs to one logical request.
//   PROVIDER ATTEMPT one call to the provider made to fulfil that logical request (attempt 1, 2, ...). Each attempt is recorded as TWO append-only records: STARTED (written BEFORE the call) and FINISHED (after it).
//   * A logical request has at most ONE completed outcome. Once completed, it is never called again: the stored result is returned.
//   * More than one attempt is made ONLY after a definite, safe failure of the previous attempt (RETRY_POLICY), up to maxAttempts (default ONE = no automatic retry). A timeout, an ambiguous answer, a pending answer,
//     a definitive negative and every completed result are NEVER retried: any of them may already have been processed (and billed) by the provider, and the provider's own idempotency is UNKNOWN, so none is assumed.
//   * A started attempt that never finished (a crash or restart) is never silently repeated: it is pending while recent and is closed as ambiguous (internal) once the window passes. The customer's own retry afterwards
//     is a NEW logical request. A provider that answered "pending" may be polled again under the SAME logical request: the next attempt continues the numbering and may complete.
//   * A late answer (after a timeout) is audited and IGNORED: it never changes a recorded outcome, never overwrites a newer outcome and never clears anyone.
//   * Concurrent duplicates (a double tap) share ONE call (single flight, in this process); they never make a second call and never invent an outcome.
//   * A logical request's attempts never mix operations: liveness and image match are separate operations with separately recorded outcomes (a combined provider call is split by the adapter).
// The numbers (timeout, attempts, backoff, window) are RECOMMENDED defaults, configurable by environment, NOT approved policy (D-K9 and the provider's behaviour are undecided).
// The durable table (kyc_provider_interactions) is prepared but NOT applied (founder approval outstanding). Today only the in-memory store exists, so cross-process duplicate protection is NOT in place and nothing claims it is.
import { randomUUID } from "node:crypto";
import { makeResult, fromThrown, type KycFailureClass, type KycMode, type KycOperation, type KycOperationResult } from "./contract";

export type ReliabilityConfig = { timeoutMs: number; maxAttempts: number; backoffBaseMs: number; backoffMaxMs: number; pendingWindowMs: number };
export const RELIABILITY_DEFAULTS: Readonly<ReliabilityConfig> = Object.freeze({ timeoutMs: 15_000, maxAttempts: 1, backoffBaseMs: 300, backoffMaxMs: 2_000, pendingWindowMs: 120_000 });
const CLAMP = { timeoutMs: [1_000, 60_000], maxAttempts: [1, 3], backoffBaseMs: [0, 5_000], backoffMaxMs: [0, 30_000], pendingWindowMs: [10_000, 900_000] } as const;

/** Reads the (non-secret) configuration. Missing, non-numeric or out-of-range values fall back to the default or are clamped; nothing throws. */
export function reliabilityConfigFromEnv(env: Record<string, string | undefined> = process.env): ReliabilityConfig {
  const read = (name: string, key: keyof ReliabilityConfig): number => {
    const raw = env[name]; if (raw === undefined || raw.trim() === "") return RELIABILITY_DEFAULTS[key];
    const n = Number(raw); if (!Number.isInteger(n)) return RELIABILITY_DEFAULTS[key];
    const [lo, hi] = CLAMP[key]; return Math.min(hi, Math.max(lo, n));
  };
  return { timeoutMs: read("KYC_PROVIDER_TIMEOUT_MS", "timeoutMs"), maxAttempts: read("KYC_PROVIDER_MAX_ATTEMPTS", "maxAttempts"), backoffBaseMs: read("KYC_PROVIDER_BACKOFF_MS", "backoffBaseMs"), backoffMaxMs: read("KYC_PROVIDER_BACKOFF_MAX_MS", "backoffMaxMs"), pendingWindowMs: read("KYC_PROVIDER_PENDING_WINDOW_MS", "pendingWindowMs") };
}

/** Which failure classes may be retried, per operation, when maxAttempts > 1. Timeout, ambiguous, pending and every completed result are never retried. Recommended, not approved. */
export const RETRY_POLICY: Readonly<Record<KycOperation, readonly KycFailureClass[]>> = Object.freeze({
  identity_lookup: ["network", "rate_limited"],     // only when the outcome is UNAVAILABLE, i.e. the failure was DEFINITELY before provider completion (connection could not be made; an explicit refusal). Uncertain failures are ambiguous and are never retried
  liveness: [],                                     // customer-initiated and billed: the customer resubmits (a NEW logical request), never the system
  image_match: [],
  sanctions_screen: ["network", "rate_limited"],    // same rule: definite pre-completion failures only; a thrown error with uncertain completion is ambiguous and not retried
});

export type AttemptPhase = "started" | "finished";
export type AttemptRecord = {
  operation: KycOperation; idempotencyKey: string; attemptNumber: number; phase: AttemptPhase; subjectUserId: string; correlationId: string; provider: string; mode: KycMode;
  requestedAt: string; respondedAt: string | null; latencyMs: number | null; timedOut: boolean; result: KycOperationResult;
  idType?: "bvn" | "nin" | null;   // identity lookups only: the KIND of identifier, never the number
};
/**
 * The call history. recordAttempt refuses exactly what the durable table refuses: a repeated (operation, key, attempt, phase); a second completed result for one logical request; a started record that is not a bare "pending"
 * (no answer, no timing, no failure); and rejected_input (Chiuba-side validation, not a provider interaction).
 */
export interface ProviderCallStore {
  recordAttempt(a: AttemptRecord): Promise<"recorded" | "duplicate">;
  attemptsFor(operation: KycOperation, idempotencyKey: string): Promise<AttemptRecord[]>;
  latestForSubject(subjectUserId: string, operation: KycOperation): Promise<AttemptRecord | null>;
  /** true only for a store that survives a process restart and is shared across processes. LIVE mode refuses anything else. */
  readonly durable?: boolean;
  /** Read-only readiness probe (table present, readable, permitted). Throws when the store cannot safely support provider operations. */
  checkReady?(): Promise<void>;
}

/** Founder decision 2026-12-01: LIVE provider mode requires durable, available history. There is NO fallback to memory. Returns a coded reason (never a secret or identity value) or null when satisfied. */
const READY_TTL_MS = 60_000; let readyUntil = 0;
export function resetLiveHistoryReadinessForTests(): void { readyUntil = 0; }
export async function liveHistoryProblem(mode: "mock" | "live", store: ProviderCallStore, explicitStore: boolean, env: Record<string, string | undefined> = process.env, now: () => number = Date.now): Promise<string | null> {
  if (mode !== "live") return null;
  if (!explicitStore && (env.KYC_PROVIDER_HISTORY ?? "").trim().toLowerCase() !== "durable") return "live_requires_KYC_PROVIDER_HISTORY_durable";
  if (store.durable !== true) return "live_requires_durable_store";
  if (typeof store.checkReady !== "function") return "live_store_cannot_prove_readiness";
  if (now() < readyUntil) return null;
  try { await store.checkReady(); } catch (e) { readyUntil = 0; const m = String((e as Error)?.message ?? ""); return "live_history_not_ready:" + (/^history_check_failed:[A-Za-z0-9_]{1,20}$/.test(m) ? m : "check_error"); }   // coded reason only: a thrown message could carry a host or credential
  readyUntil = now() + READY_TTL_MS; return null;
}

/** What the history may keep of a result: the contract fields only. Extra fields a mapper attaches (a verified name, a score detail) and the provider message are NEVER recorded (data minimisation, S56-02). */
export function recordable(r: KycOperationResult): KycOperationResult {
  return { contractVersion: r.contractVersion, operation: r.operation, mode: r.mode, outcome: r.outcome, failureClass: r.failureClass, decision: r.decision, providerReference: r.providerReference, score: r.score, message: null };
}

export class MemoryProviderCallStore implements ProviderCallStore {
  private byKey = new Map<string, AttemptRecord[]>(); private bySubject = new Map<string, AttemptRecord>();
  constructor(private maxKeys = 5_000) {}
  async recordAttempt(a: AttemptRecord): Promise<"recorded" | "duplicate"> {
    if (a.result.outcome === "rejected_input") throw new Error("rejected_input is Chiuba-side validation: it is not a provider interaction and is never recorded here");
    if (a.phase === "started" && (a.result.outcome !== "pending" || a.respondedAt !== null || a.latencyMs !== null || a.timedOut || a.result.failureClass !== null)) throw new Error("a started record is a bare pending record: no answer, no timing, no failure");
    const k = `${a.operation}|${a.idempotencyKey}`; const list = this.byKey.get(k) ?? [];
    if (list.some(x => x.attemptNumber === a.attemptNumber && x.phase === a.phase)) return "duplicate";
    if (a.result.outcome === "completed" && list.some(x => x.result.outcome === "completed")) return "duplicate";
    const safe: AttemptRecord = { ...a, result: recordable(a.result) };
    list.push(safe); this.byKey.set(k, list); this.bySubject.set(`${a.subjectUserId}|${a.operation}`, safe);
    if (this.byKey.size > this.maxKeys) { const oldest = this.byKey.keys().next().value; if (oldest !== undefined) this.byKey.delete(oldest); }
    return "recorded";
  }
  async attemptsFor(operation: KycOperation, key: string): Promise<AttemptRecord[]> { return [...(this.byKey.get(`${operation}|${key}`) ?? [])]; }
  async latestForSubject(subject: string, operation: KycOperation): Promise<AttemptRecord | null> { return this.bySubject.get(`${subject}|${operation}`) ?? null; }
  clear(): void { this.byKey.clear(); this.bySubject.clear(); }
}
export const defaultProviderCallStore = new MemoryProviderCallStore();

// Single flight: while a call for the same subject, operation AND input is running in this process, a concurrent request (a double tap) WAITS for it and shares its result. It never makes a second provider call and never
// invents an outcome of its own. The input fingerprint (dedupeKey) is used only as an in-memory map key: it is never stored, logged or sent anywhere.
const flights = new Map<string, Promise<CallOutcome<any>>>();
export function resetInFlightForTests(): void { flights.clear(); }

export type CallAudit = (action: "kyc_provider_history_failed" | "kyc_provider_call_unresolved" | "kyc_provider_late_response" | "kyc_provider_duplicate_suppressed" | "kyc_provider_call_interrupted" | "kyc_provider_retry", meta: Record<string, unknown>) => Promise<void> | void;
const defaultAudit: CallAudit = async (action, meta) => {
  try { const { writeAuditLog } = await import("../compliance"); await writeAuditLog({ action, userId: String(meta.subjectUserId ?? ""), entityId: String(meta.subjectUserId ?? ""), entityType: "user", metadata: meta }); }
  catch (e) { console.error("[KYC] provider-call audit could not be written:", action, (e as Error).message); }
};

export type CallArgs<R> = {
  operation: KycOperation; subjectUserId: string; provider: string; mode: KycMode; dedupeKey?: string; idType?: "bvn" | "nin";
  call: () => Promise<R>;                                  // exactly ONE provider call per attempt (no internal retry)
  classify: (raw: R) => KycOperationResult;               // validates the raw answer into a kyc.v1 result (contract.ts)
  idempotencyKey?: string; correlationId?: string;       // the LOGICAL request's opaque key; minted (random) when absent
  config?: ReliabilityConfig; store?: ProviderCallStore; audit?: CallAudit; sleep?: (ms: number) => Promise<void>; random?: () => number; now?: () => number;
};
export type CallOutcome<R> = { result: KycOperationResult; raw: R | undefined; attempts: number; reusedCompleted: boolean; suppressedDuplicate: boolean; unresolved: boolean };

const sleepReal = (ms: number) => new Promise<void>(r => setTimeout(r, ms));

export async function callProvider<R>(args: CallArgs<R>): Promise<CallOutcome<R>> {
  const audit = args.audit ?? defaultAudit; const fk = `${args.subjectUserId}|${args.operation}|${args.dedupeKey ?? ""}`;
  const running = flights.get(fk);
  if (running) { await audit("kyc_provider_duplicate_suppressed", { subjectUserId: args.subjectUserId, operation: args.operation, reason: "call_in_flight" }); const shared = await running; return { ...(shared as CallOutcome<R>), suppressedDuplicate: true }; }
  const run = callProviderOnce(args); flights.set(fk, run);
  try { return await run; } finally { if (flights.get(fk) === run) flights.delete(fk); }
}

async function callProviderOnce<R>(args: CallArgs<R>): Promise<CallOutcome<R>> {
  const cfg = args.config ?? reliabilityConfigFromEnv(); const store = args.store ?? (await import("./providerCallStoreDb")).resolveProviderCallStore(); const audit = args.audit ?? defaultAudit;
  const sleep = args.sleep ?? sleepReal; const random = args.random ?? Math.random; const now = args.now ?? Date.now;
  const key = args.idempotencyKey ?? `kyc1:${args.operation}:${randomUUID()}`; const correlationId = args.correlationId ?? randomUUID();
  const base = { operation: args.operation, mode: args.mode };
  const done = (result: KycOperationResult, extra: Partial<CallOutcome<R>> = {}): CallOutcome<R> => ({ result, raw: undefined, attempts: 0, reusedCompleted: false, suppressedDuplicate: false, unresolved: false, ...extra });
  const rec = (attemptNumber: number, phase: AttemptPhase, result: KycOperationResult, t: { requestedAt: string; respondedAt: string | null; latencyMs: number | null; timedOut: boolean }): AttemptRecord => ({ operation: args.operation, idempotencyKey: key, attemptNumber, phase, subjectUserId: args.subjectUserId, correlationId, provider: args.provider, mode: args.mode, idType: args.operation === "identity_lookup" ? (args.idType ?? null) : null, ...t, result });

  // A history that cannot be read or written is a definite failure BEFORE any provider call: nothing is called, nothing is cleared, the customer can retry.
  const historyFailed = async (what: string): Promise<CallOutcome<R>> => {
    await audit("kyc_provider_history_failed", { subjectUserId: args.subjectUserId, operation: args.operation, what });
    return done(makeResult({ ...base, outcome: "unavailable", failureClass: "internal" }), { unresolved: true });
  };
  // 0. LIVE mode: durable, available history is a precondition. Checked FIRST: a failed check makes zero provider calls and never falls back to memory.
  const liveProblem = await liveHistoryProblem(args.mode, store, args.store !== undefined, process.env, now);
  if (liveProblem) { await audit("kyc_provider_history_failed", { subjectUserId: args.subjectUserId, operation: args.operation, what: liveProblem }); return done(makeResult({ ...base, outcome: "unavailable", failureClass: "internal" }), { unresolved: true }); }
  // 1. a completed logical request is never called again
  let prior: AttemptRecord[]; try { prior = await store.attemptsFor(args.operation, key); } catch { return historyFailed("read"); }
  const completed = prior.find(a => a.phase === "finished" && a.result.outcome === "completed");
  if (completed) { await audit("kyc_provider_duplicate_suppressed", { subjectUserId: args.subjectUserId, operation: args.operation, reason: "already_completed", attempt: completed.attemptNumber }); return done(completed.result, { reusedCompleted: true, suppressedDuplicate: true, attempts: new Set(prior.map(a => a.attemptNumber)).size }); }

  // 2. an UNFINISHED attempt (a started record with no finished record) is never repeated. Recent: pending. Old (crash or restart): closed as ambiguous/internal. The customer's own retry is a NEW logical request.
  let recent: AttemptRecord | null; try { recent = await store.latestForSubject(args.subjectUserId, args.operation); } catch { return historyFailed("read"); }
  if (recent && recent.phase === "started") {
    const age = now() - Date.parse(recent.requestedAt);
    if (age < cfg.pendingWindowMs) { await audit("kyc_provider_duplicate_suppressed", { subjectUserId: args.subjectUserId, operation: args.operation, reason: "attempt_in_progress" }); return done(makeResult({ ...base, outcome: "pending" }), { suppressedDuplicate: true }); }
    const interrupted = makeResult({ ...base, outcome: "ambiguous", failureClass: "internal" });
    try { await store.recordAttempt({ ...rec(recent.attemptNumber, "finished", interrupted, { requestedAt: recent.requestedAt, respondedAt: null, latencyMs: null, timedOut: false }), idempotencyKey: recent.idempotencyKey, correlationId: recent.correlationId, idType: recent.idType ?? null }); } catch { /* the interruption is still reported; the unfinished record stays and is closed on a later read */ }
    await audit("kyc_provider_call_interrupted", { subjectUserId: args.subjectUserId, operation: args.operation, ageMs: age });
    return done(interrupted, { unresolved: true });
  }

  // 3. attempts for THIS logical request (a pending answer may be polled again; numbering continues)
  let attempt = prior.length > 0 ? Math.max(...prior.map(a => a.attemptNumber)) + 1 : 1;
  let last: KycOperationResult = makeResult({ ...base, outcome: "unavailable", failureClass: "internal" }); let lastRaw: R | undefined; let made = 0;
  while (made < cfg.maxAttempts) {
    made++; const attemptNo = attempt++; const startedAt = now(); const reqIso = new Date(startedAt).toISOString();
    // write-ahead: the attempt is recorded as STARTED before the call, so a crash leaves a trace and the call is never silently repeated
    let started: "recorded" | "duplicate"; try { started = await store.recordAttempt(rec(attemptNo, "started", makeResult({ ...base, outcome: "pending" }), { requestedAt: reqIso, respondedAt: null, latencyMs: null, timedOut: false })); } catch { return historyFailed("write_started"); }
    if (started === "duplicate") { await audit("kyc_provider_duplicate_suppressed", { subjectUserId: args.subjectUserId, operation: args.operation, reason: "attempt_already_started", attempt: attemptNo }); return done(makeResult({ ...base, outcome: "pending" }), { suppressedDuplicate: true, attempts: made - 1 }); }

    const p = args.call(); let timer: ReturnType<typeof setTimeout> | undefined; let timedOut = false; let raw: R | undefined; let hasRaw = false;
    const outcome = await Promise.race([
      p.then(r => ({ kind: "raw" as const, r }), e => ({ kind: "err" as const, e })),
      new Promise<{ kind: "timeout" }>(res => { timer = setTimeout(() => res({ kind: "timeout" }), cfg.timeoutMs); }),
    ]);
    if (timer) clearTimeout(timer);
    if (outcome.kind === "timeout") {
      // A TIMEOUT means provider completion is UNCERTAIN (it may have processed and billed the request): AMBIGUOUS, never "unavailable", never retried.
      timedOut = true; last = makeResult({ ...base, outcome: "ambiguous", failureClass: "timeout" });
      // A late answer is audited WITH its classified outcome (a coded class and decision only, never a name or number) for human reconciliation, and IGNORED: it never changes the recorded outcome, never overwrites a newer one and never clears anyone.
      p.then(r => { let late: { outcome?: string; decision?: string } = {}; try { const c = args.classify(r); late = { outcome: c.outcome, decision: c.decision }; } catch { late = { outcome: "unclassifiable" }; } return audit("kyc_provider_late_response", { subjectUserId: args.subjectUserId, operation: args.operation, attempt: attemptNo, settled: "answered", lateOutcome: late.outcome, lateDecision: late.decision, conflictsWithRecorded: true }); }, () => audit("kyc_provider_late_response", { subjectUserId: args.subjectUserId, operation: args.operation, attempt: attemptNo, settled: "failed" }));
    } else if (outcome.kind === "err") { last = fromThrown(args.operation, args.mode, outcome.e); }
    else { raw = outcome.r; hasRaw = true; last = args.classify(raw); }
    lastRaw = hasRaw ? raw : undefined;
    const respondedAt = now();
    let finished: "recorded" | "duplicate" | "skipped" = "skipped";
    if (last.outcome !== "rejected_input") { try { finished = await store.recordAttempt(rec(attemptNo, "finished", last, { requestedAt: reqIso, respondedAt: timedOut ? null : new Date(respondedAt).toISOString(), latencyMs: timedOut ? null : respondedAt - startedAt, timedOut })); } catch { await audit("kyc_provider_history_failed", { subjectUserId: args.subjectUserId, operation: args.operation, what: "write_finished", attempt: attemptNo }); } }
    if (finished === "duplicate") {
      // a second completed result for this logical request, or a repeated finish of this attempt: the FIRST recorded outcome stays authoritative
      const again = await store.attemptsFor(args.operation, key); const first = again.find(a => a.phase === "finished" && a.result.outcome === "completed") ?? again.find(a => a.phase === "finished" && a.attemptNumber === attemptNo);
      await audit("kyc_provider_duplicate_suppressed", { subjectUserId: args.subjectUserId, operation: args.operation, reason: "duplicate_response", attempt: attemptNo });
      if (first) return done(first.result, { attempts: made, suppressedDuplicate: true });
    }
    const retryable = last.outcome === "unavailable" && last.failureClass !== null && last.failureClass !== "timeout" && RETRY_POLICY[args.operation].includes(last.failureClass);
    if (!retryable || made >= cfg.maxAttempts) break;
    const delay = Math.min(cfg.backoffMaxMs, cfg.backoffBaseMs * 2 ** (made - 1)); await audit("kyc_provider_retry", { subjectUserId: args.subjectUserId, operation: args.operation, attempt: attemptNo, failureClass: last.failureClass });
    await sleep(Math.round(delay * (0.5 + random() * 0.5)));
  }
  const unresolved = last.outcome === "unavailable" || last.outcome === "ambiguous" || last.outcome === "pending";
  if (unresolved) await audit("kyc_provider_call_unresolved", { subjectUserId: args.subjectUserId, operation: args.operation, outcome: last.outcome, failureClass: last.failureClass, attempts: made });
  return done(last, { raw: lastRaw, attempts: made, unresolved });
}
