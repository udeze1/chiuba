import type { PaymentProvider } from "./PaymentProvider";
import { buildInteraction, type ProviderInteraction } from "../providerEvidence";

// Provider telemetry. Wraps a PaymentProvider so every outbound call is timed
// and its outcome recorded, without changing what the call returns or throws.
// This is what lets the dashboard answer "is the provider failing or slow?"
// from CHiUBA's own records instead of guessing from database health.
//
// Safety rules (this sits next to the money path):
//   - the wrapper returns exactly what the provider returned and rethrows
//     exactly what it threw; it never alters a result or swallows an error
//   - recording is fire-and-forget; a failure to record is logged and ignored
//   - no payload, account number, phone number or amount is recorded: only the
//     operation name, mode, outcome, latency and a short error message
//   - only the async operations below are wrapped; everything else (name,
//     isMockMode, webhook verification) is passed straight through

export const INSTRUMENTED_OPERATIONS = [
  "nameEnquiry", "transfer", "deposit", "buyAirtime", "buyData",
  "payBill", "checkStatus", "createVirtualAccount", "getProviderBalance",
] as const;
export type InstrumentedOperation = (typeof INSTRUMENTED_OPERATIONS)[number];

export type ProviderCallOutcome = "success" | "pending" | "failed" | "error";

export type ProviderCallRecord = {
  provider: string;
  operation: string;
  mode: "mock" | "live";
  outcome: ProviderCallOutcome;
  latencyMs: number;
  error: string | null;
};

// "error" = the call threw (timeout, network, provider 5xx surfaced as an
// exception). "failed" = the provider answered and said no. "pending" = the
// provider accepted the request but has not finished.
export function classifyResult(result: unknown): ProviderCallOutcome {
  if (result && typeof result === "object") {
    const r = result as { success?: unknown; status?: unknown };
    if (r.status === "pending") return "pending";
    if (r.status === "failed" || r.success === false) return "failed";
  }
  return "success";
}

export const AUDIT_ACTION_PROVIDER_CALL = "provider_call";

async function defaultInteractionRecorder(i: ProviderInteraction): Promise<void> {
  const { recordProviderInteraction } = await import("../providerEvidence");
  await recordProviderInteraction(i);
}

async function defaultRecorder(rec: ProviderCallRecord): Promise<void> {
  // Imported lazily so this module can be unit-tested without a database.
  // Written through the audit library so the record carries the request / correlation id of the payment that caused the call (a trace can then show the provider call beside the ledger entries),
  // is attributed to the provider as actor, and gets an honest outcome. The record still holds no payload, account number, phone number or amount.
  const { recordAudit } = await import("../audit");
  const outcome = rec.outcome === "success" ? "succeeded" : rec.outcome === "failed" ? "failed" : rec.outcome === "pending" ? "pending" : "unknown";
  await recordAudit({ action: AUDIT_ACTION_PROVIDER_CALL, actorType: "provider", actorId: null, outcome, entityType: "payment_provider", source: "provider", metadata: rec as unknown as Record<string, unknown> });
}

export function instrumentProvider(
  provider: PaymentProvider,
  record: (rec: ProviderCallRecord) => Promise<void> = defaultRecorder,
  recordInteractionFn: ((i: ProviderInteraction) => Promise<void>) | null = defaultInteractionRecorder,
): PaymentProvider {
  const ops = new Set<string>(INSTRUMENTED_OPERATIONS);
  const emit = (rec: ProviderCallRecord) => {
    try { void record(rec).catch((e) => console.warn("[PROVIDER-TELEMETRY] record failed:", (e as Error).message)); }
    catch (e) { console.warn("[PROVIDER-TELEMETRY] record failed:", (e as Error).message); }
  };

  return new Proxy(provider, {
    get(target, prop) {
      const value = Reflect.get(target, prop, target);
      if (typeof value !== "function") return value;
      if (typeof prop !== "string" || !ops.has(prop)) return value.bind(target);

      return async (...args: unknown[]) => {
        const started = Date.now();
        const mode = target.isMockMode() ? "mock" : "live";
        const evidence = (extra: { result?: unknown; error?: unknown }) => {            // provider evidence: references, timings, status, timeout / retry facts, redacted request and response
          if (!recordInteractionFn) return;
          try { void recordInteractionFn(buildInteraction({ provider: target.name, operation: prop, mode, args, startedAt: started, endedAt: Date.now(), ...extra })).catch(() => undefined); } catch { /* evidence must never break a provider call */ }
        };
        try {
          const result = await value.apply(target, args);
          evidence({ result });
          emit({ provider: target.name, operation: prop, mode, outcome: classifyResult(result), latencyMs: Date.now() - started, error: null });
          return result;
        } catch (err) {
          evidence({ error: err });
          emit({ provider: target.name, operation: prop, mode, outcome: "error", latencyMs: Date.now() - started, error: String((err as Error)?.message ?? err).slice(0, 200) });
          throw err;
        }
      };
    },
  });
}
