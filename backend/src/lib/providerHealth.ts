// Pure maths for provider health, from the call records the telemetry wrapper
// (payments/instrument.ts) writes. No database access here, so the rules are
// unit-testable.

export type CallRow = { operation: string; outcome: "success" | "pending" | "failed" | "error"; latencyMs: number; at: string };

export interface OpStats {
  operation: string;
  calls: number;
  failed: number;       // provider said no
  errors: number;       // call threw: timeout, network, 5xx
  pending: number;
  errorRate: number;    // (failed + errors) / calls
  p50Ms: number;
  p95Ms: number;
  lastSuccessAt: string | null;
  lastFailureAt: string | null;
}

export type ProviderStatus = { status: "ok" | "warn" | "critical" | "unknown"; reason: string };

// Nearest-rank percentile of an unsorted list.
export function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.max(0, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[idx];
}

export function summariseCalls(rows: CallRow[]): { total: number; failed: number; errors: number; pending: number; errorRate: number; ops: OpStats[] } {
  const byOp = new Map<string, CallRow[]>();
  for (const r of rows) byOp.set(r.operation, [...(byOp.get(r.operation) ?? []), r]);
  const ops: OpStats[] = [...byOp.entries()].map(([operation, rs]) => {
    const failed = rs.filter((r) => r.outcome === "failed").length;
    const errors = rs.filter((r) => r.outcome === "error").length;
    const sorted = [...rs].sort((a, b) => b.at.localeCompare(a.at));
    return {
      operation, calls: rs.length, failed, errors, pending: rs.filter((r) => r.outcome === "pending").length,
      errorRate: (failed + errors) / rs.length,
      p50Ms: percentile(rs.map((r) => r.latencyMs), 50), p95Ms: percentile(rs.map((r) => r.latencyMs), 95),
      lastSuccessAt: sorted.find((r) => r.outcome === "success")?.at ?? null,
      lastFailureAt: sorted.find((r) => r.outcome === "failed" || r.outcome === "error")?.at ?? null,
    };
  }).sort((a, b) => b.calls - a.calls);
  const failed = ops.reduce((s, o) => s + o.failed, 0);
  const errors = ops.reduce((s, o) => s + o.errors, 0);
  return { total: rows.length, failed, errors, pending: ops.reduce((s, o) => s + o.pending, 0), errorRate: rows.length ? (failed + errors) / rows.length : 0, ops };
}

// Mock-mode traffic says nothing about the real provider, so it is never
// reported as healthy. With no calls there is nothing to judge: unknown, not ok.
export function judgeProvider(summary: { total: number; errorRate: number; ops: OpStats[] }, mode: "mock" | "live", windowHours: number): ProviderStatus {
  if (mode === "mock") return { status: "unknown", reason: "Mock mode: calls are simulated, so they say nothing about the real provider." };
  if (summary.total === 0) return { status: "unknown", reason: `No provider call was recorded in the last ${windowHours}h, so health cannot be judged.` };
  const slow = summary.ops.find((o) => o.calls >= 5 && o.p95Ms > 10_000);
  if (summary.total >= 5 && summary.errorRate >= 0.25) return { status: "critical", reason: `${Math.round(summary.errorRate * 100)}% of ${summary.total} calls failed.` };
  if (summary.errorRate >= 0.05 || (summary.total < 5 && summary.errorRate > 0)) return { status: "warn", reason: `${Math.round(summary.errorRate * 100)}% of ${summary.total} calls failed.` };
  if (slow) return { status: "warn", reason: `${slow.operation} is slow (95th percentile ${Math.round(slow.p95Ms / 1000)}s).` };
  return { status: "ok", reason: `${summary.total} calls in ${windowHours}h, ${Math.round(summary.errorRate * 100)}% failed.` };
}
