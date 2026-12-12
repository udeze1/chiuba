import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import express from "express";
import fs from "node:fs";
import path from "node:path";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";

// ISOLATED (Day 64, OW-84 end-to-end preparation; no network, no database, nothing hosted). Proves the boundary of the PROPOSED support-router-only test process: a process that mounts ONLY the real
// /support router behind the real authMiddleware (exactly as index.ts line "app.use('/support', authMiddleware, supportRoutes)") and nothing else from index.ts.
//   1. STATIC: the import closure of routes/support.ts + middleware/auth.ts + middleware/errorHandler.ts never reaches the scheduler, treasury bootstrap, startup recording or any
//      process-level hook (lib/eventProcessor.ts IS in the closure through systemIntelligence, but only exports functions that nothing calls at import: the checks below and the dynamic run cover it), and none of those files calls ensureTreasuryAccounts / recordStartup / startScheduler / assertTestOriginClosedInProduction. (index.ts is the only caller of those.)
//   2. DYNAMIC (database client replaced by a recording stub): importing the router and starting the app performs ZERO database/auth calls and registers ZERO timers; an unauthenticated request is
//      answered 401 with ZERO database/auth calls.
// Does NOT prove what the support routes write when they are used (that is the intended, approved effect of the test: ticket, case, refund and their events).

const st = vi.hoisted(() => ({ calls: [] as string[] }));
vi.mock("../../src/lib/supabase", () => {
  const rec = (name: string) => (..._a: unknown[]) => { st.calls.push(name); throw new Error("unexpected database/auth call: " + name); };
  return { supabase: { from: rec("from"), rpc: rec("rpc"), auth: { getUser: rec("auth.getUser"), admin: {} }, storage: { from: rec("storage.from") } }, supabaseAuth: {} };
});

const SRC = path.resolve(__dirname, "../../src");
function resolveImport(from: string, spec: string): string | null {
  if (!spec.startsWith(".")) return null;
  const base = path.resolve(path.dirname(from), spec);
  for (const c of [base + ".ts", path.join(base, "index.ts")]) if (fs.existsSync(c)) return c;
  return null;
}
function closure(entries: string[]): Map<string, string> {
  const seen = new Map<string, string>(); const todo = entries.map((e) => path.resolve(SRC, e));
  while (todo.length) {
    const f = todo.pop()!; if (seen.has(f)) continue;
    const text = fs.readFileSync(f, "utf8"); seen.set(f, text);
    for (const m of text.matchAll(/(?:from\s+|import\s*\(\s*|require\s*\(\s*|import\s+)["']([^"']+)["']/g)) { const r = resolveImport(f, m[1]); if (r) todo.push(r); }
  }
  return seen;
}

describe("OW-84 support-router-only test process: startup and write scope", () => {
  const files = closure(["routes/support.ts", "middleware/auth.ts", "middleware/errorHandler.ts"]);
  const rel = (f: string) => path.relative(SRC, f).replace(/\\/g, "/");

  it("the import closure is non-trivial and never reaches the scheduler, treasury bootstrap, startup recording or index.ts", () => {
    const names = [...files.keys()].map(rel);
    expect(names.length).toBeGreaterThan(8);
    for (const banned of ["lib/scheduler.ts", "lib/treasury.ts", "lib/crashReporting.ts", "index.ts"]) expect(names).not.toContain(banned);
  });

  it("no file in the closure starts anything at import: no startup writes, scheduler, treasury bootstrap, production gate or process hooks", () => {
    const bad = [/ensureTreasuryAccounts\s*\(/, /recordStartup\s*\(/, /startScheduler\s*\(/, /assertTestOriginClosedInProduction\s*\(/, /\bcron\.schedule\s*\(/, /process\.on\s*\(/, /\.listen\s*\(/];
    const hits: string[] = [];
    for (const [f, text] of files) for (const re of bad) if (re.test(text.replace(/\/\/.*$/gm, ""))) hits.push(rel(f) + " " + re);
    expect(hits).toEqual([]);
  });

  it("no top-level timer is registered by any file in the closure (setInterval anywhere; setTimeout only inside functions)", () => {
    const hits: string[] = [];
    for (const [f, text] of files) { const t = text.replace(/\/\/.*$/gm, ""); if (/setInterval\s*\(/.test(t)) hits.push(rel(f) + " setInterval"); }
    expect(hits).toEqual([]);
  });

  describe("dynamic: real router and middleware over a recording stub", () => {
    let server: Server; let base = "";
    beforeAll(async () => {
      vi.useFakeTimers();
      const { authMiddleware } = await import("../../src/middleware/auth");
      const supportRoutes = (await import("../../src/routes/support")).default;
      const { globalErrorHandler } = await import("../../src/middleware/errorHandler");
      expect(st.calls).toEqual([]);                      // importing performed no database/auth call
      expect(vi.getTimerCount()).toBe(0);                // and registered no timer
      const app = express(); app.use(express.json()); app.use("/support", authMiddleware, supportRoutes); app.use(globalErrorHandler);
      await new Promise<void>((r) => { server = app.listen(0, "127.0.0.1", () => r()); });
      base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      vi.useRealTimers();
    });
    afterAll(async () => { await new Promise<void>((r) => server.close(() => r())); });

    it("starting the app made no database/auth call, and an unauthenticated request is 401 with none", async () => {
      expect(st.calls).toEqual([]);
      for (const [m, p] of [["POST", "/support/tickets"], ["POST", "/support/admin/chargebacks"], ["PATCH", "/support/admin/chargebacks/00000000-0000-4000-8000-000000000000/resolve"]] as const) {
        const r = await fetch(base + p, { method: m, headers: { "content-type": "application/json" }, body: "{}" });
        expect(r.status).toBe(401);
      }
      expect(st.calls).toEqual([]);
    });
  });
});
