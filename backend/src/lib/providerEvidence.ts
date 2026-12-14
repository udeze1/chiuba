import { supabase } from "./supabase";
import { logger } from "./logger";
import { currentContext } from "./requestContext";
import { redactForAudit } from "./audit";
import { redactText } from "./redact";

// ── Provider evidence: what we asked the provider, what it said, when, how many times, and whether the answer is CONFIRMED or UNKNOWN ──────────────────
// One append-only row per provider call (provider_interactions, migration 20261110110000), recorded around the PaymentProvider by instrumentProvider. It stores references and timings, a status that is exactly
// what the provider reported, timeout and retry information, and an allow-listed, redacted copy of the request and the response (never a credential, never a full account or phone number: audit redaction).
// Only the MOCK provider exists today: every row says mode='mock', and nothing here is evidence of the live VFD API. The same structure will record live calls unchanged once approved access exists.
export type InteractionOutcome = "confirmed_success" | "confirmed_failure" | "unknown";
export type ProviderInteraction = {
  provider: string; operation: string; mode: "mock" | "live";
  request_reference: string | null; response_reference: string | null;
  requested_at: string; responded_at: string | null; latency_ms: number;
  provider_status: string | null; timed_out: boolean; outcome: InteractionOutcome;
  request_evidence: Record<string, unknown>; response_evidence: Record<string, unknown> | null; error_message: string | null;
};

const TIMEOUT = /time(d)?[ _-]?out|ETIMEDOUT|ECONNABORTED|ECONNRESET|abort|socket hang up/i;

/** Which of the call's arguments is OUR reference, and which are safe, useful request facts. Pure. */
function describeRequest(operation: string, args: unknown[]): { reference: string | null; evidence: Record<string, unknown> } {
  const a = args as Record<number, unknown>;
  const str = (v: unknown) => (typeof v === "string" && v ? v : null);
  switch (operation) {
    case "transfer": { const p = (a[0] ?? {}) as Record<string, unknown>; return { reference: str(p.reference), evidence: { amount: p.amount, destinationAccountNumber: p.destinationAccountNumber, destinationBankCode: p.destinationBankCode } }; }
    case "buyAirtime": return { reference: str(a[3]), evidence: { phone: a[0], amount: a[1], network: a[2] } };
    case "buyData": return { reference: str(a[3]), evidence: { phone: a[0], planCode: a[1], network: a[2] } };
    case "payBill": return { reference: str(a[3]), evidence: { billType: a[0], customerId: a[1], amount: a[2] } };
    case "deposit": return { reference: str(a[0]), evidence: { amount: a[1] } };
    case "checkStatus": return { reference: str(a[0]), evidence: {} };
    default: return { reference: null, evidence: {} };
  }
}

/** Build the evidence row for one provider call. Pure (no I/O): result and error are exactly what the provider returned or threw. */
export function buildInteraction(p: { provider: string; operation: string; mode: "mock" | "live"; args: unknown[]; startedAt: number; endedAt: number; result?: unknown; error?: unknown }): ProviderInteraction {
  const { reference, evidence } = describeRequest(p.operation, p.args);
  const r = (p.result && typeof p.result === "object" ? p.result : null) as { success?: unknown; status?: unknown; providerReference?: unknown; reference?: unknown; message?: unknown; code?: unknown } | null;
  const errMsg = p.error ? redactText(String((p.error as Error)?.message ?? p.error)).slice(0, 300) : null;
  const timedOut = !!errMsg && TIMEOUT.test(errMsg);
  const status = r ? (typeof r.status === "string" ? r.status : r.success === false ? "failed" : "success") : p.error ? "error" : null;
  // CONFIRMED only when the provider answered with a definite success or failure. A pending answer, an exception and a timeout are all UNKNOWN: the absence of an answer is never read as a failure.
  const outcome: InteractionOutcome = r ? (r.status === "pending" || r.status === "processing" ? "unknown" : r.status === "failed" || r.success === false ? "confirmed_failure" : "confirmed_success") : "unknown";
  return {
    provider: p.provider, operation: p.operation, mode: p.mode, request_reference: reference, response_reference: r && typeof r.providerReference === "string" && r.providerReference ? r.providerReference : null,
    requested_at: new Date(p.startedAt).toISOString(), responded_at: r ? new Date(p.endedAt).toISOString() : null, latency_ms: Math.max(0, p.endedAt - p.startedAt),
    provider_status: status, timed_out: timedOut, outcome,
    request_evidence: redactForAudit({ operation: p.operation, ...evidence }) as Record<string, unknown>,
    response_evidence: r ? (redactForAudit({ status: r.status, success: r.success, providerReference: r.providerReference, reference: r.reference, message: typeof r.message === "string" ? r.message.slice(0, 200) : undefined, code: r.code }) as Record<string, unknown>) : null,
    error_message: errMsg,
  };
}

/** Write the evidence row (best-effort: a provider call must never fail because its evidence could not be stored; a loss is logged loudly). Links the transaction by our reference when it exists and counts earlier calls with the same reference as retries. */
export async function recordProviderInteraction(i: ProviderInteraction): Promise<void> {
  try {
    const ctx = currentContext();
    let transactionId: string | null = null; let attempt = 1;
    if (i.request_reference) {
      const [{ data: tx }, { count }] = await Promise.all([
        supabase.from("transactions").select("id").eq("reference", i.request_reference).maybeSingle(),
        supabase.from("provider_interactions").select("id", { count: "exact", head: true }).eq("request_reference", i.request_reference).eq("operation", i.operation),
      ]);
      transactionId = (tx as { id?: string } | null)?.id ?? null; attempt = (count ?? 0) + 1;
    }
    const { error } = await supabase.from("provider_interactions").insert({ ...i, transaction_id: transactionId, attempt_number: attempt, correlation_id: ctx.correlationId ?? null, request_id: ctx.requestId ?? null });
    if (error) logger.error("[AUDIT FAILURE] provider interaction could not be recorded", { operation: i.operation, error: error.message });
  } catch (e) { logger.error("[AUDIT FAILURE] provider interaction could not be recorded", { operation: i.operation, error: (e as Error).message }); }
}
