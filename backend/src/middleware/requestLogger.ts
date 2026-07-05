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

export function requestId(req: Request, _res: Response, next: NextFunction): void {
  req.requestId = (req.headers["x-request-id"] as string) ?? uuidv4();
  req.startTime = Date.now();
  next();
}

export function requestLogger(req: Request, res: Response, next: NextFunction): void {
  res.on("finish", () => {
    const durationMs = req.startTime ? Date.now() - req.startTime : null;
    const level      = res.statusCode >= 500 ? "error"
                     : res.statusCode >= 400 ? "warn"
                     : "info";

    logger[level](`${req.method} ${req.path}`, {
      requestId:  req.requestId,
      status:     res.statusCode,
      durationMs,
      userId:     req.userId ?? null,
      ip:         req.ip,
    });
  });
  next();
}
