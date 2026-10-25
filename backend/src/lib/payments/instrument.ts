import type { PaymentProvider } from "./PaymentProvider";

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

async function defaultRecorder(rec: ProviderCallRecord): Promise<void> {
  // Imported lazily so this module can be unit-tested without a database.
  const { supabase } = await import("../supabase");
  const { error } = await supabase.from("audit_logs").insert({
    action: AUDIT_ACTION_PROVIDER_CALL,
    entity_type: "payment_provider",
    metadata: rec,
    created_at: new Date().toISOString(),
  });
  if (error) console.warn("[PROVIDER-TELEMETRY] could not record call:", error.message);
}

export function instrumentProvider(
  provider: PaymentProvider,
  record: (rec: ProviderCallRecord) => Promise<void> = defaultRecorder,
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
        try {
          const result = await value.apply(target, args);
          emit({ provider: target.name, operation: prop, mode, outcome: classifyResult(result), latencyMs: Date.now() - started, error: null });
          return result;
        } catch (err) {
          emit({ provider: target.name, operation: prop, mode, outcome: "error", latencyMs: Date.now() - started, error: String((err as Error)?.message ?? err).slice(0, 200) });
          throw err;
        }
      };
    },
  });
}
