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

const IS_PROD = process.env.NODE_ENV === "production";

// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function globalErrorHandler(
  err: unknown,
  req: Request,
  res: Response,
  _next: NextFunction,
): void {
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
