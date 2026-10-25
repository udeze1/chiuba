import { ingestSystemEvent } from "./systemIntelligence";

// Persistent crash and restart records. The process handlers in index.ts log
// and exit so the host restarts a clean process, but a log line is gone once
// the process is, and nothing in the database showed that the backend had ever
// crashed. These write a row to system_events_aggregated (Layer 20) so the
// dashboard can show crashes and restarts, whatever restarts the process.
//
// Never throws, never blocks an exit for long: the write is raced against a
// short timeout, because the process is about to die.

const WRITE_TIMEOUT_MS = 2_000;

export async function recordCrash(kind: "uncaught_exception" | "unhandled_rejection", error: unknown): Promise<void> {
  const message = error instanceof Error ? error.message : String(error);
  const write = ingestSystemEvent({
    event_type: "backend_process_crash",
    source_layer: 19,
    entity_type: "backend_process",
    severity: "critical",
    metadata: { kind, message: message.slice(0, 300), pid: process.pid, at: new Date().toISOString() },
  }).catch(() => undefined);
  await Promise.race([write, new Promise((r) => setTimeout(r, WRITE_TIMEOUT_MS))]);
}

export function recordStartup(): void {
  ingestSystemEvent({
    event_type: "backend_started",
    source_layer: 19,
    entity_type: "backend_process",
    severity: "low",
    metadata: { pid: process.pid, node: process.version, env: process.env.NODE_ENV ?? null, at: new Date().toISOString() },
  }).catch((err) => console.warn("[CRASH-REPORTING] could not record startup:", (err as Error).message));
}
