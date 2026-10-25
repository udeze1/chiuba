import { describe, it, expect, vi, beforeEach } from "vitest";

const logged: Record<string, unknown>[] = [];
vi.mock("../../src/lib/security", async (orig) => {
  const actual = await orig<typeof import("../../src/lib/security")>();
  return { ...actual, logAdminAction: vi.fn(async (p: Record<string, unknown>) => { logged.push(p); }) };
});
import { requireManageSystem } from "../../src/middleware/requireManageSystem";

async function run(role: unknown, method = "POST", url = "/scheduler/trigger/x?y=1") {
  const handlers: Record<string, () => void> = {};
  const res: any = { statusCode: 200, status(c: number) { this.statusCode = c; return this; }, json: vi.fn(), on: (e: string, f: () => void) => { handlers[e] = f; } };
  const next = vi.fn();
  await requireManageSystem({ adminRole: role, userId: "admin-1", method, originalUrl: url } as any, res, next);
  return { res, next, finish: () => handlers.finish?.() };
}

describe("requireManageSystem", () => {
  beforeEach(() => { logged.length = 0; });

  it("refuses an admin without manage_system with 403 and records the refusal", async () => {
    const { res, next } = await run({ name: "support_admin", permissions: { manage_disputes: true } });
    expect(res.statusCode).toBe(403);
    expect(next).not.toHaveBeenCalled();
    expect(logged).toHaveLength(1);
    expect(logged[0]).toMatchObject({ actorId: "admin-1", actionType: "system_operation_denied", metadata: { path: "/scheduler/trigger/x" } });
  });

  it("refuses when no role is attached at all", async () => {
    const { res, next } = await run(null);
    expect(res.statusCode).toBe(403);
    expect(next).not.toHaveBeenCalled();
  });

  it("allows manage_system and the superadmin wildcard, then audits the outcome on finish", async () => {
    for (const role of [{ name: "risk_officer", permissions: { manage_system: true } }, { name: "super_admin", permissions: { "*": true } }]) {
      logged.length = 0;
      const { next, finish } = await run(role, "POST", "/reconciliation/run");
      expect(next).toHaveBeenCalledOnce();
      expect(logged).toHaveLength(0);
      finish();
      expect(logged[0]).toMatchObject({ actionType: "system_operation", metadata: { method: "POST", path: "/reconciliation/run", status: 200 } });
    }
  });

  it("does not treat a false permission value as granted", async () => {
    expect((await run({ name: "x", permissions: { manage_system: false } })).res.statusCode).toBe(403);
  });
});
