import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { customerOrigin, adminOrigin, systemOrigin, groupOrigin, postingOriginMetadata } from "../../src/lib/transactionOrigin";
import { customerSafeTransaction } from "../../src/lib/heldDepositReview";

// DAY 104, STAGE D (DR-TL3): every place in the application that creates a transaction row states its origin (and actor), the helper rules hold, and a customer never receives the administrator behind an admin-originated row.
const SRC = path.resolve(__dirname, "../../src");
function walk(dir: string): string[] { return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(path.join(dir, e.name)) : e.name.endsWith(".ts") ? [path.join(dir, e.name)] : []); }
const files = walk(SRC);
const ORIGIN_SPREAD = /\.\.\.(customerOrigin|adminOrigin|systemOrigin|groupOrigin)\(/;

describe("writer coverage: every transaction insert carries an origin", () => {
  const sites: Array<{ file: string; line: number; text: string; kind: string }> = [];
  for (const f of files) {
    if (f.endsWith(path.join("lib", "idempotency.ts"))) continue;      // the helper itself: it forwards the payload it is given
    const lines = fs.readFileSync(f, "utf8").split("\n");
    lines.forEach((l, i) => {
      if (/insertIdempotentTransaction\(\{/.test(l) && !/function insertIdempotentTransaction/.test(l)) sites.push({ file: f, line: i + 1, text: lines.slice(i, i + 40).join("\n"), kind: "insertIdempotentTransaction" });
      if (/from\("transactions"\)\.insert\(\{/.test(l) || (/from\("transactions"\)\s*$/.test(l) && /^\s*\.insert\(\{/.test(lines[i + 1] ?? ""))) sites.push({ file: f, line: i + 1, text: lines.slice(i, i + 40).join("\n"), kind: "insert" });
    });
  }
  it("finds the known writers (the scan itself is not empty)", () => { expect(sites.length).toBeGreaterThanOrEqual(20); });
  it.each(sites.map((s) => [path.relative(SRC, s.file).replace(/\\/g, "/") + ":" + s.line, s] as const))("%s states its origin", (_name, s) => {
    const call = s.text.split(/\n\s*\}\);?\s*\n/)[0];   // the payload of this call (up to its closing)
    expect(ORIGIN_SPREAD.test(call), `${_name} creates a transaction without an origin`).toBe(true);
  });
  it("the database functions that create rows (_atomic_claim, process_chargeback_refund) set origin in the migration", () => {
    const sql = fs.readFileSync(path.resolve(__dirname, "../../../supabase/proposed/20261128120000_transaction_origin_actor.sql"), "utf8");
    expect(sql).toMatch(/_origin/); expect(sql).toMatch(/'admin', p_admin_id/); expect(sql).toMatch(/origin, actor_id\)/);
  });
});

describe("origin and actor rules (helpers)", () => {
  it("a customer origin needs the customer as actor; an admin origin needs the administrator; system and group never carry an actor", () => {
    expect(customerOrigin("u1")).toEqual({ origin: "customer", actor_id: "u1" }); expect(adminOrigin("a1")).toEqual({ origin: "admin", actor_id: "a1" });
    expect(systemOrigin()).toEqual({ origin: "system", actor_id: null }); expect(groupOrigin()).toEqual({ origin: "group", actor_id: null });
    expect(() => customerOrigin("")).toThrow(); expect(() => adminOrigin("")).toThrow();
  });
  it("posting metadata for the SQL functions: nothing for system (the default), the origin marker and actor for admin", () => {
    expect(postingOriginMetadata(systemOrigin())).toEqual({}); expect(postingOriginMetadata(adminOrigin("a1"))).toEqual({ _origin: "admin", _actorId: "a1" });
  });
  it("a customer never receives the administrator behind an admin-originated row; the customer's own actor id and the origin are kept", () => {
    const admin = customerSafeTransaction({ status: "success", metadata: {}, origin: "admin", actor_id: "ADMIN-ID" } as never) as Record<string, unknown>;
    expect(admin.actor_id).toBeUndefined(); expect(admin.origin).toBe("admin");
    const mine = customerSafeTransaction({ status: "success", metadata: {}, origin: "customer", actor_id: "ME" } as never) as Record<string, unknown>;
    expect(mine.actor_id).toBe("ME"); expect(mine.origin).toBe("customer");
    const legacy = customerSafeTransaction({ status: "success", metadata: {} } as never) as Record<string, unknown>;
    expect(legacy.origin).toBeUndefined(); expect(legacy.status).toBe("success");
  });
});
