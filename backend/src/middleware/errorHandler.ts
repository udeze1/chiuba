// ── Layer 19 — Global Error Handler ───────────────────────────────────────────
//
// Catches any error that reaches the end of the middleware chain — including
// errors thrown inside async route handlers that weren't caught locally.
//
// Rules:
//   - Never expose stack traces to clients in production
//   - Always log the full error internally
//   - Return a consistent JSON shape so the mobile app can parse it
//   - 500 errors include requestId so support can correlate with logs

import { Request, Response, NextFunction } from "express";
import { logger } from "../lib/logger";
import { hidesErrorDetail } from "../lib/productionEnvironment";
import { recordAudit } from "../lib/audit";
import { redactText } from "../lib/redact";
import { loggablePath } from "./requestLogger";

const IS_PROD = process.env.NODE_ENV === "production" || hidesErrorDetail();   // a deployed staging or sandbox also hides error text and stacks from callers

// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function globalErrorHandler(
  err: unknown,
  req: Request,
  res: Response,
  _next: NextFunction,
): void {
  // Client mistakes raised by the body parser are not server faults: answer them as such, in plain language, without logging a stack or the body.
  const parserType = (err as { type?: string } | null)?.type;
  if (parserType === "entity.too.large") {
    logger.warn("Request body too large", { requestId: req.requestId, method: req.method, path: req.path, userId: req.userId ?? null });
    if (!res.headersSent) res.status(413).json({ error: "That upload is too large. Please try again.", code: "PAYLOAD_TOO_LARGE", requestId: req.requestId ?? null });
    return;
  }
  if (parserType === "entity.parse.failed" || parserType === "encoding.unsupported" || parserType === "charset.unsupported") {
    logger.warn("Request body could not be read", { requestId: req.requestId, method: req.method, path: req.path, userId: req.userId ?? null, type: parserType });
    if (!res.headersSent) res.status(400).json({ error: "We couldn't read that request.", code: "BAD_REQUEST_BODY", requestId: req.requestId ?? null });
    return;
  }

  const message  = err instanceof Error ? err.message : "An unexpected error occurred";
  const stack    = err instanceof Error ? err.stack   : undefined;

  logger.error("Unhandled error", {
    requestId: req.requestId,
    method:    req.method,
    path:      req.path,
    userId:    req.userId ?? null,
    message,
    stack,
  });

  // Keep a durable, searchable record (no stack, no body, redacted message) so an operator can find the failure from the requestId the customer or support quotes. Best effort: never blocks the answer.
  void recordAudit({ action: "unhandled_error", outcome: "failed", actorType: "system", subjectUserId: req.userId ?? null, entityType: "http_request", reason: redactText(message).slice(0, 300), metadata: { method: req.method, path: loggablePath(req.path) } }).catch(() => undefined);

  // Don't re-respond if headers already sent (streaming / partial write)
  if (res.headersSent) return;

  res.status(500).json({
    error:     IS_PROD ? "Internal server error" : message,
    requestId: req.requestId ?? null,
    ...(IS_PROD ? {} : { stack }),
  });
}

// Catches async errors that Express 4 doesn't catch automatically.
// Wrap any async route handler: router.get("/path", asyncHandler(async (req, res) => {...}))
export function asyncHandler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>,
) {
  return (req: Request, res: Response, next: NextFunction): void => {
    fn(req, res, next).catch(next);
  };
}
