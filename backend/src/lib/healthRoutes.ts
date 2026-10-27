// GET /health and GET /health/live, kept separate from index.ts so they can be exercised over real HTTP without starting the
// whole server (booting it records a startup row and starts the scheduler).
//
//   /health       readiness: answers within a bound; 200 only if the database answered; the 503 body never contains the
//                 database's own error text (the route is public). Point the UPTIME MONITOR here.
//   /health/live  liveness: the process is up and serving; does NOT touch the database, so a database outage can never make a
//                 hosting platform restart a healthy process in a loop. Point the host's RESTART check here.

import type { Express } from "express";
import { probeDatabase } from "./healthProbe";

export type HealthDeps = {
  dbCheck: () => PromiseLike<{ error: { message: string } | null }>;
  provider: () => { name: string; mock: boolean };
  version: () => string;
  logError: (message: string, context: Record<string, unknown>) => void;
  timeoutMs?: number;
  /** True once the process has begun shutting down: /health then answers 503 "draining" so a load balancer or monitor stops sending traffic. /health/live stays 200. */
  isDraining?: () => boolean;
};

export function registerHealthRoutes(app: Express, deps: HealthDeps): void {
  app.get("/health", async (_req, res) => {
    if (deps.isDraining?.()) {
      res.status(503).json({ status: "draining", service: "chiuba-backend", timestamp: new Date().toISOString() });
      return;
    }
    const probe = await probeDatabase(deps.dbCheck, deps.timeoutMs);
    if (probe.ok) {
      const provider = deps.provider();
      res.json({
        status:    "ok",
        service:   "chiuba-backend",
        env:       process.env.NODE_ENV,
        paymentProvider: provider.name,
        paymentMode:     provider.mock ? "mock" : "live",
        edition:   process.env.APP_ENV ?? "unspecified",
        version:   deps.version(),
        db:        { status: "ok", latencyMs: probe.latencyMs },
        timestamp: new Date().toISOString(),
      });
      return;
    }
    deps.logError("Health check: database probe failed", { reason: probe.reason, detail: probe.detail, latencyMs: probe.latencyMs });
    res.status(503).json({
      status:  "degraded",
      service: "chiuba-backend",
      db:      { status: probe.reason === "timeout" ? "timeout" : "error" },
      timestamp: new Date().toISOString(),
    });
  });

  app.get("/health/live", (_req, res) => {
    res.json({ status: "alive", service: "chiuba-backend", uptimeSeconds: Math.round(process.uptime()), timestamp: new Date().toISOString() });
  });
}
