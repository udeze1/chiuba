// A fetch for the Supabase client that makes READS survive a flaky network, and never touches a write.
//
// The client had neither a timeout nor a retry: one dropped connection or a hung socket to the database failed the whole request
// (or, with no timeout, hung it), and a transient 502/503/504 from the API gateway did the same. Reads (PostgREST selects are
// GET/HEAD requests) have no side effects, so they can safely be given a deadline and retried.
//
// What this deliberately does NOT do, because the safe behaviour is different:
//   - It never retries or times out anything that is not GET or HEAD. Inserts, updates, deletes and every RPC (the ledger
//     functions) are POST/PATCH/DELETE: a client-side timeout or an automatic retry on them could repeat or abandon a money
//     movement whose outcome is unknown. The money paths already settle unknown outcomes by asking the ledger (ledgerInspection).
//   - It never retries after its own timeout (a slow read is not a flaky one; repeating it triples the load).
//   - It never retries when the caller cancelled the request.
//   - It logs a retry without the URL (query strings carry filter values such as phone numbers).

type FetchLike = (input: any, init?: any) => Promise<Response>;

export type ResilientFetchOptions = {
  fetchImpl?: FetchLike;
  retries?: number;           // extra attempts after the first (default 2)
  readTimeoutMs?: number;     // 0 disables the deadline (default 60 000)
  baseDelayMs?: number;       // 250, 500, 1000... plus jitter
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
  onRetry?: (info: { attempt: number; reason: string }) => void;
};

const RETRYABLE_STATUS = new Set([502, 503, 504]);

const methodOf = (input: any, init?: any): string =>
  String(init?.method ?? (input && typeof input === "object" && "method" in input ? input.method : "GET")).toUpperCase();

export function createResilientFetch(options: ResilientFetchOptions = {}): FetchLike {
  const {
    fetchImpl = (globalThis.fetch as FetchLike),
    retries = 2,
    readTimeoutMs = 60_000,
    baseDelayMs = 250,
    sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms)),
    random = Math.random,
    onRetry,
  } = options;

  return async function resilientFetch(input: any, init?: any): Promise<Response> {
    const method = methodOf(input, init);
    if (method !== "GET" && method !== "HEAD") return fetchImpl(input, init);   // writes and RPCs: untouched

    for (let attempt = 0; ; attempt++) {
      const callerSignal: AbortSignal | undefined = init?.signal ?? undefined;
      const timeoutSignal = readTimeoutMs > 0 && typeof AbortSignal.timeout === "function" ? AbortSignal.timeout(readTimeoutMs) : undefined;
      const signal = callerSignal && timeoutSignal && typeof (AbortSignal as any).any === "function"
        ? (AbortSignal as any).any([callerSignal, timeoutSignal])
        : (callerSignal ?? timeoutSignal);

      try {
        const response = await fetchImpl(input, signal ? { ...init, signal } : init);
        if (RETRYABLE_STATUS.has(response.status) && attempt < retries) {
          try { await response.body?.cancel(); } catch { /* the discarded response is not needed */ }
          onRetry?.({ attempt: attempt + 1, reason: `HTTP ${response.status}` });
          await sleep(baseDelayMs * 2 ** attempt * (1 + random() * 0.5));
          continue;
        }
        return response;
      } catch (err) {
        if (callerSignal?.aborted) throw err;                 // the caller cancelled: not ours to retry
        if (timeoutSignal?.aborted) throw err;                // our own deadline: report it, do not repeat it
        if (attempt >= retries) throw err;
        onRetry?.({ attempt: attempt + 1, reason: err instanceof Error ? err.message.slice(0, 120) : "network error" });
        await sleep(baseDelayMs * 2 ** attempt * (1 + random() * 0.5));
      }
    }
  };
}

/** Reads SUPABASE_READ_TIMEOUT_MS (milliseconds; 0 turns the deadline off); anything unusable falls back to the default. */
export function readTimeoutFromEnv(raw: string | undefined, fallback = 60_000): number {
  if (raw === undefined || raw.trim() === "") return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 && n <= 600_000 ? Math.floor(n) : fallback;
}
