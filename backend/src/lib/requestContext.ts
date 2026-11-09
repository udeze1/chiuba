import { AsyncLocalStorage } from "node:async_hooks";
import { v4 as uuidv4, v5 as uuidv5, validate as isUuid } from "uuid";
import type { Request, Response, NextFunction } from "express";

// ── Who is acting, and which request is this? ─────────────────────────────────────────────────────────────────────────────────────────────────────────
// One carrier for the request id and the actor, available anywhere below an HTTP request (or a scheduled job) without threading arguments through every function. The audit trail, the event bus
// and the provider telemetry read it, so everything one request caused shares ONE correlation id and names the same actor. It carries identifiers only: never a body, header or secret.
export type ActorType = "customer" | "staff" | "system" | "scheduler" | "provider" | "webhook";
type Store = { requestId: string; correlationId: string; req?: Request; actorType?: ActorType; actorId?: string | null; jobName?: string };

const als = new AsyncLocalStorage<Store>();
const NAMESPACE = "6f1c2a52-7d2b-4a55-9f3e-0b1d6f4f9a11";         // fixed: the same request id always maps to the same correlation id

/** The request id may be a client-supplied safe string (see requestLogger.safeRequestId); the correlation id is always a UUID (the events table stores uuid). */
export function correlationUuid(requestId: string): string { return isUuid(requestId) ? requestId : uuidv5(requestId, NAMESPACE); }

/** Express middleware, mounted right after the request-id middleware. */
export function requestContextMiddleware(req: Request, _res: Response, next: NextFunction): void {
  const requestId = req.requestId ?? uuidv4();
  als.run({ requestId, correlationId: correlationUuid(requestId), req }, next);
}

/** Express middleware for the provider-callback routes: everything the callback causes is attributed to the WEBHOOK (never to a person), under the callback's own request / correlation id. */
export function webhookContextMiddleware(req: Request, _res: Response, next: NextFunction): void {
  const requestId = req.requestId ?? uuidv4();
  als.run({ requestId, correlationId: correlationUuid(requestId), req, actorType: "webhook", actorId: null, jobName: "webhook:" + String(req.path.split("/")[1] ?? "unknown").slice(0, 40) }, next);
}

/** Run a scheduled job / system process as its own identifiable actor with its own correlation id. */
export function runAsSystem<T>(jobName: string, fn: () => Promise<T>, actorType: Extract<ActorType, "system" | "scheduler"> = "scheduler"): Promise<T> {
  const requestId = uuidv4();
  return als.run({ requestId, correlationId: correlationUuid(requestId), actorType, actorId: null, jobName }, fn);
}

export type CurrentContext = { requestId?: string; correlationId?: string; actorType: ActorType; actorId: string | null; jobName?: string; route?: string };

const STAFF_PREFIXES = ["/admin", "/security", "/dev", "/admin-mfa"];
export function currentContext(): CurrentContext {
  const s = als.getStore();
  if (!s) return { actorType: "system", actorId: null };
  if (s.actorType) return { requestId: s.requestId, correlationId: s.correlationId, actorType: s.actorType, actorId: s.actorId ?? null, jobName: s.jobName };
  const req = s.req; const userId = (req as (Request & { userId?: string }) | undefined)?.userId ?? null;
  const path = req ? (req.originalUrl ?? req.url ?? "") : "";
  const staff = STAFF_PREFIXES.some(p => path === p || path.startsWith(p + "/"));
  return { requestId: s.requestId, correlationId: s.correlationId, actorType: userId ? (staff ? "staff" : "customer") : "system", actorId: userId, route: req ? `${req.method} ${(req.route?.path ?? req.path ?? "").toString().slice(0, 80)}` : undefined };
}
