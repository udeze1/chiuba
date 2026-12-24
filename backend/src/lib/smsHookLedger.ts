import crypto from "node:crypto";

// ── Delivery ledger for the Supabase "Send SMS" hook ─────────────────────────────────────────────────────────────────────────────────────────────────────
// Purpose: one signed webhook-id must never cause a second SMS unless there is evidence the first one was NOT accepted by Termii. Termii documents NO idempotency key on POST /api/sms/send and NO way
// to look a message up except by the message_id it returns in the SUCCESS response (developers.termii.com/messaging-api and /history, read 16 Dec 2026), so after a lost answer there is nothing to ask:
// the safe rule is "ambiguous means do not send again".
//
// STATES (per webhook-id)                      moves to
//   CLAIMED              an instance owns the id and has NOT started the provider call (a lease protects against a crash here)   SENDING | CLAIMED (takeover after the lease ends)
//   SENDING              written BEFORE the provider call is made; from here the request MAY have reached Termii                   ACCEPTED | FAILED_DEFINITIVELY | UNKNOWN | RECONCILIATION_REQUIRED
//   ACCEPTED             Termii confirmed acceptance (success is acceptance, NOT delivery)                                         terminal
//   FAILED_DEFINITIVELY  Termii refused (4xx other than 408/429) or the request provably never left this machine                   CLAIMED again (a retry may send)
//   UNKNOWN              timeout, reset, 5xx, 429, unreadable answer: it may have been queued                                      terminal (never re-sent automatically)
//   RECONCILIATION_REQUIRED  found SENDING after its lease ended (the owner died after the call may have started)                  terminal (never re-sent automatically)
// Entries expire after LEDGER_TTL_MS (longer than the 300-second signature tolerance, so a signed call cannot be replayed after its entry is gone).
// A takeover is allowed ONLY from CLAIMED with an expired lease, i.e. when no provider call was ever started. Nothing else is ever taken over.

export type DeliveryState = "CLAIMED" | "SENDING" | "ACCEPTED" | "FAILED_DEFINITIVELY" | "UNKNOWN" | "RECONCILIATION_REQUIRED";
/** Why the shared ledger could not answer. Fixed words only (no id, no message text), used for a secret-free diagnostic. */
export type UnavailableReason = "timeout" | "missing_function" | "permission" | "error" | "not_configured";
export type BeginResult = { kind: "owned" } | { kind: "accepted" } | { kind: "in_progress" } | { kind: "unknown" } | { kind: "unavailable"; reason?: UnavailableReason };
export type FinishOutcome = "accepted" | "rejected" | "unknown";
export interface HookLedger {
  /** Claim the id (or learn its state). "owned" = this caller may proceed to markSending. */
  begin(id: string, owner: string): Promise<BeginResult>;
  /** Atomically CLAIMED(owner, lease valid) -> SENDING. Must succeed BEFORE the provider is called. "lost" = someone else owns it or the lease ended: do not send. */
  markSending(id: string, owner: string): Promise<"ok" | "lost" | "unavailable">;
  /** Record the provider outcome. Best effort: if it cannot be written the entry stays SENDING, which later reads as "may have been sent" (the safe direction). */
  finish(id: string, owner: string, outcome: FinishOutcome, providerRef?: string | null): Promise<void>;
}

export const LEDGER_TTL_MS = 360_000;       // 300 s signature tolerance + 60 s
export const CLAIM_LEASE_MS = 10_000;       // longer than Supabase's 5 s budget: a live owner has finished or been abandoned by then
export const SENDING_LEASE_MS = 15_000;
export const BEGIN_TIMEOUT_MS = 600, MARK_TIMEOUT_MS = 400, FINISH_TIMEOUT_MS = 300;   // with the 3.5 s provider cap: 600 + 400 + 3500 + 300 = 4.8 s, inside Supabase's 5 s

export const withTimeout = <T>(p: Promise<T>, ms: number, fallback: T): Promise<T> => new Promise<T>((resolve) => { const t = setTimeout(() => resolve(fallback), ms); p.then((v) => { clearTimeout(t); resolve(v); }, () => { clearTimeout(t); resolve(fallback); }); });
export const hashHookId = (id: string): string => crypto.createHash("sha256").update(id).digest("hex");

type Entry = { state: DeliveryState; owner: string; leaseUntil: number; expiresAt: number; providerRef: string | null };

/** Per-process ledger. Same transition rules as the proposed database functions (supabase/migrations/20261216100000_sms_hook_deliveries.sql, applied to Chiuba-dev 16 Dec 2026). It does NOT survive a restart and is NOT shared between instances. */
export class MemoryHookLedger implements HookLedger {
  private readonly map = new Map<string, Entry>();
  constructor(private readonly now: () => number = Date.now) {}
  clear(): void { this.map.clear(); }
  peek(id: string): DeliveryState | undefined { return this.map.get(id)?.state; }
  private purge(): void { const t = this.now(); for (const [k, e] of this.map) if (e.expiresAt <= t) this.map.delete(k); }
  async begin(id: string, owner: string): Promise<BeginResult> {
    this.purge(); const t = this.now(); const e = this.map.get(id);
    const own = () => ({ state: "CLAIMED" as DeliveryState, owner, leaseUntil: t + CLAIM_LEASE_MS, providerRef: null as string | null });
    if (!e) { this.map.set(id, { ...own(), expiresAt: t + LEDGER_TTL_MS }); return { kind: "owned" }; }
    switch (e.state) {
      case "ACCEPTED": return { kind: "accepted" };
      case "UNKNOWN": case "RECONCILIATION_REQUIRED": return { kind: "unknown" };
      case "SENDING": if (e.leaseUntil <= t) { e.state = "RECONCILIATION_REQUIRED"; return { kind: "unknown" }; } return { kind: "in_progress" };
      case "CLAIMED": if (e.leaseUntil <= t) { Object.assign(e, own()); return { kind: "owned" }; } return { kind: "in_progress" };
      case "FAILED_DEFINITIVELY": Object.assign(e, own()); return { kind: "owned" };
    }
  }
  async markSending(id: string, owner: string): Promise<"ok" | "lost"> {
    const t = this.now(); const e = this.map.get(id);
    if (!e || e.state !== "CLAIMED" || e.owner !== owner || e.leaseUntil <= t) return "lost";
    e.state = "SENDING"; e.leaseUntil = t + SENDING_LEASE_MS; return "ok";
  }
  async finish(id: string, owner: string, outcome: FinishOutcome, providerRef: string | null = null): Promise<void> {
    const e = this.map.get(id); if (!e || e.owner !== owner || e.state !== "SENDING") return;
    e.state = outcome === "accepted" ? "ACCEPTED" : outcome === "rejected" ? "FAILED_DEFINITIVELY" : "UNKNOWN"; e.providerRef = providerRef;
  }
}

/** Maps a PostgREST / PostgreSQL error to a fixed reason. PGRST202 and 42883 mean the function does not exist (the proposed migration has not been applied); 42501 means the role may not execute it. Never returns the message text. */
export function classifyLedgerError(error: unknown): UnavailableReason {
  if (error === "timeout") return "timeout";
  const e = error as { code?: unknown; message?: unknown } | null; const code = typeof e?.code === "string" ? e.code : ""; const msg = typeof e?.message === "string" ? e.message : "";
  if (code === "PGRST202" || code === "42883" || /could not find the function|function .* does not exist/i.test(msg)) return "missing_function";
  if (code === "42501" || /permission denied/i.test(msg)) return "permission";
  return "error";
}

/** What a live hook uses when HOOK_LEDGER is neither "postgres" nor "memory": it never claims, so nothing is ever sent (fail closed). validateEnv refuses to boot in that state; this is the second line of defence. */
export const unconfiguredHookLedger: HookLedger = { begin: async () => ({ kind: "unavailable", reason: "not_configured" }), markSending: async () => "unavailable", finish: async () => undefined };

export type LedgerProbe = { ok: true } | { ok: false; fatal: boolean; reason: UnavailableReason; hint: string };
const PROBE_HINTS: Record<UnavailableReason, string> = {
  missing_function: "the shared ledger functions do not exist in the database: apply the approved migration 20261216100000 (sms_hook_deliveries) through the migration protocol, or set HOOK_LEDGER=memory (one instance only, outside production)",
  permission: "the service role may not execute the ledger functions: check the grants in the migration",
  timeout: "the database did not answer the ledger check in time (not treated as a configuration error; every send will fail closed until it answers)",
  error: "the ledger check failed for another reason (not treated as a configuration error; every send will fail closed while it fails)",
  not_configured: "HOOK_LEDGER must be \"postgres\" or \"memory\"",
};
/**
 * Boot check for HOOK_LEDGER=postgres with live SMS. It calls sms_hook_mark_sending for a sentinel id that no request can own: an UPDATE that matches no row, so it changes NOTHING, creates no row and sends nothing; the answer
 * "false" proves the function exists and may be executed. A missing function or a refused permission is a CONFIGURATION error (fatal: refuse to serve live SMS). A timeout or any other failure is NOT fatal (a database
 * that is briefly unreachable must not crash-loop the service; the hook fails closed per request anyway). No secret, id or message text is returned.
 */
export async function probeSharedLedger(rpc?: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }>, timeoutMs = 3000): Promise<LedgerProbe> {
  const args = { p_id_hash: hashHookId("boot-probe-sentinel-no-request-owns-this"), p_owner: "boot-probe", p_sending_lease_ms: 1000 };
  try {
    const call = (rpc ? Promise.resolve().then(() => rpc("sms_hook_mark_sending", args)) : (async () => { const { supabase } = await import("./supabase"); /* eslint-disable-next-line @typescript-eslint/no-explicit-any */ return (supabase as any).rpc("sms_hook_mark_sending", args) as Promise<{ data: unknown; error: unknown }>; })()).catch(() => ({ data: null, error: { code: "THROWN" } as unknown }));
    const { data, error } = await withTimeout(call, timeoutMs, { data: null, error: "timeout" });
    if (error) { const reason = classifyLedgerError(error); return { ok: false, fatal: reason === "missing_function" || reason === "permission", reason, hint: PROBE_HINTS[reason] }; }
    if (data === false || data === true) return { ok: true };
    return { ok: false, fatal: false, reason: "error", hint: PROBE_HINTS.error };
  } catch { return { ok: false, fatal: false, reason: "error", hint: PROBE_HINTS.error }; }
}

/** Shared ledger over the PROPOSED database functions (sms_hook_begin / sms_hook_mark_sending / sms_hook_finish). NOT usable until the founder approves and applies the migration; selected only by HOOK_LEDGER=postgres.
 *  If the database does not answer inside the budget the answer is "unavailable" and the hook FAILS CLOSED (nothing is sent). */
export function postgresHookLedger(rpc?: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }>): HookLedger {
  const call = async (fn: string, args: Record<string, unknown>): Promise<{ data: unknown; error: unknown }> => {
    try {
      if (rpc) return await rpc(fn, args);
      const { supabase } = await import("./supabase");
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      return await (supabase as any).rpc(fn, args) as { data: unknown; error: unknown };
    } catch { return { data: null, error: { code: "THROWN" } }; }      // a thrown call is an ERROR (not a timeout): only the time cap below produces "timeout"
  };
  return {
    async begin(id, owner) {
      try {
        const { data, error } = await withTimeout(call("sms_hook_begin", { p_id_hash: hashHookId(id), p_owner: owner, p_claim_lease_ms: CLAIM_LEASE_MS, p_ttl_ms: LEDGER_TTL_MS }), BEGIN_TIMEOUT_MS, { data: null, error: "timeout" });
        if (error) return { kind: "unavailable", reason: classifyLedgerError(error) };
        return data === "owned" || data === "accepted" || data === "in_progress" || data === "unknown" ? { kind: data } : { kind: "unavailable", reason: "error" };
      } catch { return { kind: "unavailable", reason: "error" }; }
    },
    async markSending(id, owner) {
      try {
        const { data, error } = await withTimeout(call("sms_hook_mark_sending", { p_id_hash: hashHookId(id), p_owner: owner, p_sending_lease_ms: SENDING_LEASE_MS }), MARK_TIMEOUT_MS, { data: null, error: "timeout" });
        if (error) return "unavailable";
        return data === true ? "ok" : data === false ? "lost" : "unavailable";
      } catch { return "unavailable"; }
    },
    async finish(id, owner, outcome, providerRef = null) {
      try { await withTimeout(call("sms_hook_finish", { p_id_hash: hashHookId(id), p_owner: owner, p_outcome: outcome, p_provider_ref: providerRef }), FINISH_TIMEOUT_MS, undefined); } catch { /* stays SENDING: read later as "may have been sent" */ }
    },
  };
}
