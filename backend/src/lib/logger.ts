// ── Layer 19 — Structured Logger ──────────────────────────────────────────────
//
// Replaces bare console.log/error calls throughout the backend.
// Every log line is JSON in production (machine-parseable by log aggregators)
// and human-readable in development.
//
// Each line includes: timestamp, level, message, context object.
// Request-scoped logs include requestId (set by requestId middleware).
//
// Every line passes through redact.ts first: a credential that reaches a log call by mistake is masked, never printed.

import { format } from "node:util";
import { redactContext, redactText } from "./redact";

type LogLevel = "debug" | "info" | "warn" | "error";

const IS_PROD = process.env.NODE_ENV === "production";

function write(level: LogLevel, message: string, context?: Record<string, unknown>): void {
  const safeContext = redactContext(context);
  const entry = {
    ts:      new Date().toISOString(),
    level,
    message: redactText(message),
    ...(safeContext ?? {}),
  };

  if (IS_PROD) {
    // Structured JSON — one object per line, parseable by Datadog/Loki/CloudWatch
    process.stdout.write(JSON.stringify(entry) + "\n");
  } else {
    // Human-readable dev output
    const prefix = `[${entry.ts}] [${level.toUpperCase().padEnd(5)}]`;
    const ctx    = safeContext && Object.keys(safeContext).length > 0
      ? "  " + JSON.stringify(safeContext)
      : "";
    console.log(`${prefix} ${entry.message}${ctx}`);
  }
}

export const logger = {
  debug: (message: string, context?: Record<string, unknown>) => write("debug", message, context),
  info:  (message: string, context?: Record<string, unknown>) => write("info",  message, context),
  warn:  (message: string, context?: Record<string, unknown>) => write("warn",  message, context),
  error: (message: string, context?: Record<string, unknown>) => write("error", message, context),
};

/**
 * In production, more than 150 call sites still use console.log/warn/error directly, which would put plain text lines among the
 * JSON lines and bypass redaction. This routes them through the logger (same text, same level, redacted, one JSON line each)
 * so a log search sees one format. Does nothing outside production (development output is unchanged) and is idempotent.
 */
let consoleCaptured = false;
export function installProductionConsoleCapture(): void {
  if (process.env.NODE_ENV !== "production" || consoleCaptured) return;
  consoleCaptured = true;
  const route = (level: Exclude<LogLevel, "debug">) => (...args: unknown[]) => {
    try { write(level, format(...args)); } catch { /* logging must never throw into the caller */ }
  };
  console.log   = route("info");
  console.info  = route("info");
  console.warn  = route("warn");
  console.error = route("error");
}
