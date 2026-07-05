// ── Layer 19 — Structured Logger ──────────────────────────────────────────────
//
// Replaces bare console.log/error calls throughout the backend.
// Every log line is JSON in production (machine-parseable by log aggregators)
// and human-readable in development.
//
// Each line includes: timestamp, level, message, context object.
// Request-scoped logs include requestId (set by requestId middleware).

type LogLevel = "debug" | "info" | "warn" | "error";

const IS_PROD = process.env.NODE_ENV === "production";

function write(level: LogLevel, message: string, context?: Record<string, unknown>): void {
  const entry = {
    ts:      new Date().toISOString(),
    level,
    message,
    ...(context ?? {}),
  };

  if (IS_PROD) {
    // Structured JSON — one object per line, parseable by Datadog/Loki/CloudWatch
    process.stdout.write(JSON.stringify(entry) + "\n");
  } else {
    // Human-readable dev output
    const prefix = `[${entry.ts}] [${level.toUpperCase().padEnd(5)}]`;
    const ctx    = context && Object.keys(context).length > 0
      ? "  " + JSON.stringify(context)
      : "";
    console.log(`${prefix} ${message}${ctx}`);
  }
}

export const logger = {
  debug: (message: string, context?: Record<string, unknown>) => write("debug", message, context),
  info:  (message: string, context?: Record<string, unknown>) => write("info",  message, context),
  warn:  (message: string, context?: Record<string, unknown>) => write("warn",  message, context),
  error: (message: string, context?: Record<string, unknown>) => write("error", message, context),
};
