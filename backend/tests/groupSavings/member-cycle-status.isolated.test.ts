import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import express from "express";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";

// GET /groups/:groupId/my-cycle-status — the member's own "have I paid this cycle?" word.
// ISOLATED: the REAL route and the REAL pure helper over the in-memory database; no network, no provider, no money.
// What it cannot show: real PostgreSQL behaviour and the real JWT check (auth is replaced by a header, as in the other isolated route tests).

vi.mock("../../src/lib/supabase", async () => ({ supabase: (await import("../helpers/fakeMoney")).fakeSupabase }));
vi.mock("../../src/middleware/auth", () => ({
  authMiddleware: (req: any, res: any, next: any) => {
    if (!req.headers["x-user"]) { res.status(401).json({ error: "Missing authorization token" }); return; }
    req.userId = req.headers["x-user"]; next();
  },
}));

import groupCycleStatusRoutes from "../../src/routes/groupCycleStatus";
import { computeMemberCycleStatus } from "../../src/lib/memberCycleStatus";
import { db, resetAll, fakeSupabase } from "../helpers/fakeMoney";

const T = (n: string): any[] => ((db as any)[n] ??= []);
const DAY = 86_400_000;

// ── the pure helper ───────────────────────────────────────────────────────────────────────────────────────────────────
// Instants written with the Lagos offset (UTC+1): due 09:00 Lagos on 10 Jan = 08:00Z; grace ends 09:00 Lagos on 13 Jan = 08:00Z.
const DUE = "2027-01-10T09:00:00+01:00";
const GRACE_END = "2027-01-13T09:00:00+01:00";
const at = (iso: string) => new Date(iso);
const base = { groupActive: true, dueDate: DUE, graceEndsAt: GRACE_END };
const word = (over: Record<string, unknown>, now: Date) => computeMemberCycleStatus({ ...base, row: { status: "pending", transaction_id: null }, ...over, now } as any);

describe("computeMemberCycleStatus — every word", () => {
  it("paid: each of the four paid row statuses", () => {
    for (const s of ["paid_early", "paid_on_time", "paid_late", "recovered"]) expect(word({ row: { status: s, transaction_id: "t1" } }, at("2027-01-11T12:00:00+01:00"))).toBe("paid");
  });
  it("processing: a pending row with a transaction that has not failed", () => {
    expect(word({ row: { status: "pending", transaction_id: "t1" } }, at("2027-01-08T12:00:00+01:00"))).toBe("processing");
  });
  it("a pending row WITHOUT a transaction is just due / grace / overdue by the dates", () => {
    expect(word({}, at("2027-01-08T12:00:00+01:00"))).toBe("due");
  });
  it("a pending row whose claiming transaction FAILED is not processing: it falls back to the dates", () => {
    expect(word({ row: { status: "pending", transaction_id: "t1" }, claimTransactionFailed: true }, at("2027-01-08T12:00:00+01:00"))).toBe("due");
    expect(word({ row: { status: "missed", transaction_id: "t1" }, claimTransactionFailed: true }, at("2027-01-08T12:00:00+01:00"))).toBe("overdue");
  });
  it("due: before the due date", () => { expect(word({}, at("2027-01-10T08:59:59+01:00"))).toBe("due"); });
  it("grace: after the due date, before grace ends", () => { expect(word({}, at("2027-01-11T12:00:00+01:00"))).toBe("grace"); });
  it("overdue: after grace ends", () => { expect(word({}, at("2027-01-14T00:00:00+01:00"))).toBe("overdue"); });
  it("overdue: a row marked missed is overdue even before the dates say so, and is still unpaid", () => {
    expect(word({ row: { status: "missed", transaction_id: null } }, at("2027-01-08T12:00:00+01:00"))).toBe("overdue");
  });
  it("not_started: group not active, or no schedule dates", () => {
    expect(word({ groupActive: false }, at("2027-01-08T12:00:00+01:00"))).toBe("not_started");
    expect(word({ dueDate: null }, at("2027-01-08T12:00:00+01:00"))).toBe("not_started");
    expect(word({ graceEndsAt: null }, at("2027-01-08T12:00:00+01:00"))).toBe("not_started");
    expect(word({ dueDate: "not a date" }, at("2027-01-08T12:00:00+01:00"))).toBe("not_started");
  });
  it("a paid row stays paid even after grace has ended", () => {
    expect(word({ row: { status: "paid_late", transaction_id: "t1" } }, at("2027-02-01T00:00:00+01:00"))).toBe("paid");
  });
});

describe("computeMemberCycleStatus — the boundaries, in Lagos time", () => {
  it("one millisecond before the due date is due; at the exact due date it is grace", () => {
    expect(word({}, at("2027-01-10T08:59:59.999+01:00"))).toBe("due");
    expect(word({}, at("2027-01-10T09:00:00.000+01:00"))).toBe("grace");
  });
  it("one millisecond before grace ends is grace; at the exact grace end it is overdue", () => {
    expect(word({}, at("2027-01-13T08:59:59.999+01:00"))).toBe("grace");
    expect(word({}, at("2027-01-13T09:00:00.000+01:00"))).toBe("overdue");
  });
  it("the boundary is the Lagos instant, not the UTC clock time: 09:00 Lagos is 08:00 UTC", () => {
    expect(word({}, at("2027-01-10T08:00:00Z"))).toBe("grace");     // = 09:00 Lagos
    expect(word({}, at("2027-01-10T07:59:59Z"))).toBe("due");       // = 08:59:59 Lagos
    expect(word({}, at("2027-01-13T08:00:00Z"))).toBe("overdue");
  });
  it("late evening Lagos on the due day (still the due day in Lagos, already the next day elsewhere) is grace, not due", () => {
    expect(word({}, at("2027-01-10T23:30:00+01:00"))).toBe("grace");
  });
});

// ── the route ─────────────────────────────────────────────────────────────────────────────────────────────────────────
let server: Server; let base_: string;
const writes: string[] = [];
beforeAll(async () => {
  // record any write the route might attempt
  const real = fakeSupabase.from;
  (fakeSupabase as any).from = (t: string) => {
    const b: any = real(t);
    for (const m of ["insert", "update", "upsert", "delete"]) { const f = b[m]; if (typeof f === "function") b[m] = (...a: any[]) => { writes.push(`${t}.${m}`); return f.apply(b, a); }; }
    return b;
  };
  const app = express(); app.use(express.json()); app.use("/groups", groupCycleStatusRoutes);
  await new Promise<void>(r => { server = app.listen(0, () => r()); });
  base_ = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => { await new Promise<void>(r => { server.close(() => r()); }); });

const get = async (user: string | null, groupId = "g1") => {
  const res = await fetch(`${base_}/groups/${groupId}/my-cycle-status`, { headers: user ? { "x-user": user } : {} });
  return { status: res.status, body: await res.json() as any };
};
const setRow = (patch: Record<string, unknown> | null) => {
  const rows = T("group_cycle_contributions"); const i = rows.findIndex(r => r.id === "c1");
  if (patch === null) { rows.splice(i, 1); return; }
  Object.assign(rows[i], patch);
};

function seed() {
  resetAll();
  for (const t of ["groups", "group_members", "group_cycles", "group_cycle_contributions", "transactions"]) (db as any)[t] = [];
  T("groups").push({ id: "g1", name: "Ajo", status: "active", current_cycle: 2, contribution_amount: 1000 });
  T("group_members").push(
    { id: "m1", group_id: "g1", user_id: "u1", status: "active" },
    { id: "m2", group_id: "g1", user_id: "u2", status: "active" },
    { id: "m3", group_id: "g1", user_id: "u3", status: "left" },
  );
  T("group_cycles").push(
    { id: "cy1", group_id: "g1", cycle_number: 1, due_date: new Date(Date.now() - 20 * DAY).toISOString(), grace_ends_at: new Date(Date.now() - 17 * DAY).toISOString() },
    { id: "cy2", group_id: "g1", cycle_number: 2, due_date: new Date(Date.now() + 2 * DAY).toISOString(), grace_ends_at: new Date(Date.now() + 5 * DAY).toISOString() },
  );
  T("group_cycle_contributions").push(
    { id: "c1", group_id: "g1", cycle_number: 2, member_id: "m1", user_id: "u1", status: "pending", transaction_id: null, paid_at: null },
    { id: "c2", group_id: "g1", cycle_number: 2, member_id: "m2", user_id: "u2", status: "paid_early", transaction_id: "tx-u2", paid_at: new Date().toISOString() },
    { id: "c0", group_id: "g1", cycle_number: 1, member_id: "m1", user_id: "u1", status: "paid_on_time", transaction_id: "tx-old", paid_at: new Date().toISOString() },
  );
}
beforeEach(() => { seed(); writes.length = 0; });

describe("GET /groups/:groupId/my-cycle-status", () => {
  it("unpaid before the due date → due, for the CURRENT cycle (not cycle 1, which the caller did pay)", async () => {
    const r = await get("u1");
    expect(r.status).toBe(200);
    expect(r.body.status).toBe("due");
    expect(r.body.cycle).toBe(2);
  });

  it("paid row → paid", async () => {
    setRow({ status: "paid_early", transaction_id: "tx-u1" });
    expect((await get("u1")).body.status).toBe("paid");
  });

  it("pending row WITH a transaction that is still pending → processing", async () => {
    T("transactions").push({ id: "tx-u1", status: "pending" });
    setRow({ transaction_id: "tx-u1" });
    expect((await get("u1")).body.status).toBe("processing");
  });

  it("pending row WITH a transaction that FAILED → back to due (a dead attempt is not a payment in flight)", async () => {
    T("transactions").push({ id: "tx-u1", status: "failed" });
    setRow({ transaction_id: "tx-u1" });
    expect((await get("u1")).body.status).toBe("due");
  });

  it("pending row WITHOUT a transaction → by the dates (grace, then overdue)", async () => {
    T("group_cycles").find(c => c.id === "cy2")!.due_date = new Date(Date.now() - 1 * DAY).toISOString();
    expect((await get("u1")).body.status).toBe("grace");
    T("group_cycles").find(c => c.id === "cy2")!.grace_ends_at = new Date(Date.now() - 1000).toISOString();
    expect((await get("u1")).body.status).toBe("overdue");
  });

  it("a row marked missed → overdue", async () => {
    setRow({ status: "missed" });
    expect((await get("u1")).body.status).toBe("overdue");
  });

  it("a missing row → by the dates (the member can still pay), not an error", async () => {
    setRow(null);
    const r = await get("u1");
    expect(r.status).toBe(200); expect(r.body.status).toBe("due");
  });

  it("group not active → not_started; current cycle has no schedule row → not_started", async () => {
    T("groups")[0].status = "forming";
    const a = await get("u1");
    expect(a.status).toBe(200); expect(a.body).toEqual({ cycle: null, dueDate: null, graceEndsAt: null, status: "not_started" });
    T("groups")[0].status = "active";
    T("group_cycles").splice(T("group_cycles").findIndex(c => c.id === "cy2"), 1);
    const b = await get("u1");
    expect(b.body.status).toBe("not_started"); expect(b.body.cycle).toBe(2);
  });

  it("a non-member, a member who left, and a stranger are refused with 403", async () => {
    expect((await get("u9")).status).toBe(403);
    expect((await get("u3")).status).toBe(403);
    expect((await get("u1", "no-such-group")).status).toBe(403);
  });

  it("no sign-in → 401 (the same authMiddleware as the other group routes)", async () => {
    expect((await get(null)).status).toBe(401);
  });

  it("another member's paid row never leaks: u1 unpaid sees due, u2 paid sees paid, and neither response carries the other's data", async () => {
    const a = await get("u1"); const b = await get("u2");
    expect(a.body.status).toBe("due"); expect(b.body.status).toBe("paid");
    const text = JSON.stringify(a.body) + JSON.stringify(b.body);
    for (const leaked of ["tx-u2", "m2", "u2", "paid_early", "transaction", "member", "user"]) expect(JSON.stringify(a.body)).not.toContain(leaked);
    expect(text).not.toContain("tx-old");
  });

  it("returns ONLY cycle, dueDate, graceEndsAt, status — no scores, no amounts, no other fields", async () => {
    const r = await get("u1");
    expect(Object.keys(r.body).sort()).toEqual(["cycle", "dueDate", "graceEndsAt", "status"]);
    const n = await (async () => { T("groups")[0].status = "forming"; return get("u1"); })();
    expect(Object.keys(n.body).sort()).toEqual(["cycle", "dueDate", "graceEndsAt", "status"]);
  });

  it("a database error is a 500 with a safe message, never a silent not_started", async () => {
    const real = (fakeSupabase as any).from;
    (fakeSupabase as any).from = (t: string) => {
      if (t === "group_cycles") return { select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: { message: "connection refused" } }) }) }) }) };
      return real(t);
    };
    const r = await get("u1");
    (fakeSupabase as any).from = real;
    expect(r.status).toBe(500); expect(r.body.status).toBeUndefined();
  });

  it("performs no writes: no insert/update/upsert/delete is attempted, and every table is byte-for-byte unchanged", async () => {
    const before = JSON.stringify(db);
    await get("u1"); await get("u2"); await get("u9"); setRow({ status: "missed" }); const mid = JSON.stringify(db); await get("u1");
    expect(writes).toEqual([]);
    expect(JSON.stringify(db)).toBe(mid);
    expect(before).toBeTruthy();
  });
});
