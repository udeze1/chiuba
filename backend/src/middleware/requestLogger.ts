// ── Layer 19 — Request ID + Request Logger ────────────────────────────────────
//
// requestId:     stamps every inbound request with a UUID so logs from the same
//                request are traceable across services and log lines.
//
// requestLogger: logs method, path, status, and duration for every request.
//                In production this is the primary observability signal.

import { Request, Response, NextFunction } from "express";
import { v4 as uuidv4 } from "uuid";
import { logger } from "../lib/logger";

// Extend Express Request so downstream handlers can read req.requestId
declare global {
  namespace Express {
    interface Request {
      requestId?: string;
      startTime?: number;
    }
  }
}

// A caller-supplied correlation id is accepted only if it is short and made of safe characters; anything else (very long,
// control characters, markup) is replaced, so a client cannot inject text into the logs or the error responses that echo it.
const SAFE_REQUEST_ID = /^[A-Za-z0-9._:-]{8,128}$/;
export function safeRequestId(candidate: unknown): string {
  return typeof candidate === "string" && SAFE_REQUEST_ID.test(candidate) ? candidate : uuidv4();
}

export function requestId(req: Request, _res: Response, next: NextFunction): void {
  req.requestId = safeRequestId(req.headers["x-request-id"]);
  req.startTime = Date.now();
  next();
}

// An invitation link's token is a bearer secret and travels in the path (/invite/<token>, /groups/invite/<token>/preview); it must
// never reach a log line. Everything after "/invite/" up to the next slash is masked.
export function loggablePath(path: string): string {
  return path.replace(/(\/invite\/)[^/?#]+/g, "$1[REDACTED]");
}

export function requestLogger(req: Request, res: Response, next: NextFunction): void {
  res.on("finish", () => {
    const durationMs = req.startTime ? Date.now() - req.startTime : null;
    const level      = res.statusCode >= 500 ? "error"
                     : res.statusCode >= 400 ? "warn"
                     : "info";

    logger[level](`${req.method} ${loggablePath(req.path)}`, {
      requestId:  req.requestId,
      status:     res.statusCode,
      durationMs,
      userId:     req.userId ?? null,
      ip:         req.ip,
    });
  });
  next();
}
