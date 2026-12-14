import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import express from "express";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";

// installAdminGuards used to call `void requireManageSystem(...)`: a failure inside it became an unhandled rejection (which ends the
// whole process) and the request never got a response. It must now reach Express's error handler. Real HTTP, real Express 5, the real
// guard; only the authentication middleware (needs a database) and the audit write are replaced.

const best = vi.fn(async (_p: Record<string, unknown>) => undefined);
const intent = vi.fn(async (_p: Record<string, unknown>) => ({ ok: true }));
const completion = vi.fn(async (_p: Record<string, unknown>, _o: string, _d?: Record<string, unknown>) => undefined);
vi.mock("../../src/lib/auditReliable", () => ({ auditBestEffort: (p: Record<string, unknown>) => best(p), auditIntentFirst: (p: Record<string, unknown>) => intent(p), auditCompletion: (p: Record<string, unknown>, o: string, d?: Record<string, unknown>) => completion(p, o, d) }));
vi.mock("../../src/middleware/auth", () => ({
  authMiddleware: (req: any, _res: any, next: any) => { req.userId = "admin-1"; next(); },
  requireAdmin:   (req: any, _res: any, next: any) => { req.adminRole = (globalThis as any).__role; next(); },
}));
vi.mock("../../src/middleware/rateLimiter", () => ({ adminLimiter: (_req: any, _res: any, next: any) => next() }));

import { installAdminGuards } from "../../src/middleware/adminGuard";
import { waitForBackgroundTasks } from "../../src/lib/backgroundTask";

let server: Server | undefined;
const unhandled: unknown[] = [];
const onUnhandled = (r: unknown) => { unhandled.push(r); };

function appWithGuards() {
  const app = express();
  installAdminGuards(app);
  app.post("/scheduler/trigger/:job", (_req, res) => { res.json({ ran: true }); });
  app.get("/scheduler/status", (_req, res) => { res.json({ ok: true }); });
  const seen: unknown[] = [];
  app.use((err: unknown, _req: any, res: any, _next: any) => { seen.push(err); res.status(500).json({ error: "handled by the error handler" }); });
  return { app, seen };
}
const listen = (app: express.Express) => new Promise<string>(resolve => { server = app.listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${(server!.address() as AddressInfo).port}`)); });

beforeEach(() => {
  best.mockReset().mockResolvedValue(undefined); intent.mockReset().mockResolvedValue({ ok: true }); completion.mockReset().mockResolvedValue(undefined);
  (globalThis as any).__role = { name: "support_admin", permissions: { manage_disputes: true } };
  unhandled.length = 0;
  process.on("unhandledRejection", onUnhandled);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(async () => {
  await waitForBackgroundTasks(1000);
  process.off("unhandledRejection", onUnhandled);
  await new Promise<void>(r => (server ? server.close(() => r()) : r())); server = undefined;
  vi.restoreAllMocks();
});

describe("admin guard error propagation", () => {
  it("a failure inside requireManageSystem reaches the error handler: a 500 response, no unhandled rejection, no hang", async () => {
    best.mockRejectedValue(new Error("audit store exploded"));       // the denial path awaits this
    const { app, seen } = appWithGuards();
    const base = await listen(app);
    const res = await fetch(`${base}/scheduler/trigger/x`, { method: "POST", signal: AbortSignal.timeout(3000) });
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "handled by the error handler" });
    expect((seen[0] as Error).message).toBe("audit store exploded");
    await new Promise(r => setTimeout(r, 50));
    expect(unhandled).toEqual([]);
  });

  it("the normal refusal still works: 403 and the denial is recorded", async () => {
    const { app } = appWithGuards();
    const res = await fetch(`${await listen(app)}/scheduler/trigger/x`, { method: "POST" });
    expect(res.status).toBe(403);
    expect(best).toHaveBeenCalledWith(expect.objectContaining({ actionType: "system_operation_denied" }));
  });

  it("an allowed mutation runs, and its audit write happens after the response", async () => {
    (globalThis as any).__role = { name: "risk_officer", permissions: { manage_system: true } };
    const { app } = appWithGuards();
    const res = await fetch(`${await listen(app)}/scheduler/trigger/x`, { method: "POST" });
    expect(res.status).toBe(200);
    await waitForBackgroundTasks(1000);
    expect(intent).toHaveBeenCalledWith(expect.objectContaining({ actionType: "system_operation" }));
    expect(completion).toHaveBeenCalledWith(expect.objectContaining({ actionType: "system_operation" }), "completed", expect.objectContaining({ http: 200 }));
  });

  it("reads are not gated by manage_system", async () => {
    const { app } = appWithGuards();
    expect((await fetch(`${await listen(app)}/scheduler/status`)).status).toBe(200);
  });

  it("if the AFTER-response audit write fails it is logged (not an unhandled rejection) and the response was unaffected", async () => {
    (globalThis as any).__role = { name: "risk_officer", permissions: { manage_system: true } };
    completion.mockRejectedValue(new Error("audit down"));
    const { app } = appWithGuards();
    const res = await fetch(`${await listen(app)}/scheduler/trigger/x`, { method: "POST" });
    expect(res.status).toBe(200);
    await waitForBackgroundTasks(1000);
    await new Promise(r => setTimeout(r, 50));
    expect(unhandled).toEqual([]);
  });
});
