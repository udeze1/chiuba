// Stage 3 (Batch 3, founder Decision 5): Tier A route audit, choice (b) "durable intent-first".
// Placed on a mutating administrator route AFTER requireAdmin and BEFORE the handler:
//   1. the intent row (who, what, which target, which route) is written to admin_actions BEFORE the handler runs; if it cannot be persisted the request is refused with 503 and the handler never runs;
//   2. when the response finishes, a completion row (completed / failed + HTTP status) is written; a failure to write it goes to the durable fallback and raises an alert, it never throws.
// The handler's own existing audit call (which carries the detailed before/after state) is unchanged. Row names are "tierA.<name>" so they never collide with existing action types.
// Where the action is a database function that writes its own audit row in the same transaction (apply_kyc_decision -> kyc_actions) that row is an additional record, not a replacement.
import type { Request, Response, NextFunction, RequestHandler } from "express";
import { randomUUID } from "node:crypto";
import { auditIntentFirst, auditCompletion, type AuditParams } from "../lib/auditReliable";

const firstParam = (req: Request, name?: string): string | undefined => {
  const p = req.params as Record<string, string | undefined>;
  if (name && p[name]) return p[name];
  const v = Object.values(p).find(x => typeof x === "string" && x.length > 0);
  return v;
};

export function requestKeyPart(req: Request): string {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const raw = [body.requestId, body.idempotencyKey, req.header("idempotency-key"), req.header("x-request-id")].find(v => typeof v === "string" && v.length >= 8);
  return typeof raw === "string" ? raw.replace(/[^A-Za-z0-9_.:-]/g, "").slice(0, 80) : randomUUID();
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- typed as a handler for ANY params so the route's own path-parameter typing is preserved
export function tierAIntent(name: string, opts: { targetType?: string; targetParam?: string } = {}): RequestHandler<any> {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const actorId = (req as Request & { userId?: string }).userId;
    if (!actorId) { res.status(401).json({ error: "Not authenticated" }); return; }
    const p: AuditParams = {
      actorId, actionType: `tierA.${name}`, targetEntityType: opts.targetType ?? "admin_route", targetEntityId: firstParam(req, opts.targetParam),
      metadata: { method: req.method, route: `${req.baseUrl}${req.route?.path ?? ""}` },
      key: `tierA:${name}:${actorId}:${requestKeyPart(req)}`,
    };
    const intent = await auditIntentFirst(p);
    if (!intent.ok) {
      res.status(503).json({ error: "This action could not be recorded, so it was not carried out. Please try again.", code: "AUDIT_UNAVAILABLE" });
      return;
    }
    res.on("finish", () => { auditCompletion(p, res.statusCode < 400 ? "completed" : "failed", { http: res.statusCode }).catch(e => console.error("[AUDIT] completion record failed:", (e as Error).message)); });
    next();
  };
}
