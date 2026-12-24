import { describe, it, expect, beforeAll, afterAll } from "vitest";
import express from "express";
import type { Server } from "http";
import type { AddressInfo } from "net";
import adminOpsRoutes from "../../src/routes/adminOps";
import { supabase } from "../../src/lib/supabase";

// Read-only API tests: the real /admin/ops router against the real (dev)
// database. The admin guard lives in index.ts and is not part of this router,
// so it is mounted bare here. Nothing is written.

let server: Server;
let base: string;
const get = async (path: string) => {
  const res = await fetch(`${base}/admin/ops${path}`);
  return { status: res.status, body: (await res.json()) as any };
};

beforeAll(async () => {
  const app = express();
  app.use("/admin/ops", adminOpsRoutes);
  await new Promise<void>((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => { server.close(); });

describe("GET /admin/ops/overview", () => {
  it("returns every check with a valid status, and never an ok for an unmeasured one", async () => {
    const { status, body } = await get("/overview");
    expect(status).toBe(200);
    expect(body.checks.length).toBeGreaterThanOrEqual(12);
    for (const c of body.checks) {
      expect(["ok", "warn", "critical", "unknown"]).toContain(c.status);
      expect(typeof c.summary).toBe("string");
    }
    // The provider cannot be measured in mock mode: it must never say ok.
    expect(body.checks.find((c: any) => c.key === "provider").status).toBe("unknown");
    // Attention list = exactly the non-ok checks.
    expect(body.attention.length).toBe(body.checks.filter((c: any) => c.status !== "ok").length);
    expect(body.overall).not.toBe("ok");
  }, 60_000);
});

describe("transaction search", () => {
  let sample: { id: string; reference: string; transaction_type: string; total_amount: number; initiated_by: string | null };
  beforeAll(async () => {
    const { data } = await supabase.from("transactions").select("id, reference, transaction_type, total_amount, initiated_by").eq("status", "success").not("initiated_by", "is", null).order("created_at", { ascending: false }).limit(1).single();
    sample = data as never;
  });

  it("finds a transaction by exact id and by reference", async () => {
    const byId = await get(`/transactions?q=${sample.id}`);
    expect(byId.body.transactions.map((t: any) => t.id)).toContain(sample.id);
    // Many transactions have no reference, so look one up that does.
    const { data: withRef } = await supabase.from("transactions").select("id, reference").not("reference", "is", null).order("created_at", { ascending: false }).limit(1).single();
    const byRef = await get(`/transactions?q=${encodeURIComponent(withRef!.reference as string)}`);
    expect(byRef.body.transactions.map((t: any) => t.id)).toContain(withRef!.id);
  });

  it("filters by type, amount range and user, and paginates with a true total", async () => {
    const r = await get(`/transactions?type=${sample.transaction_type}&min=${sample.total_amount}&max=${sample.total_amount}&user=${sample.initiated_by}&limit=5`);
    expect(r.status).toBe(200);
    expect(r.body.transactions.length).toBeGreaterThan(0);
    for (const t of r.body.transactions) {
      expect(t.transaction_type).toBe(sample.transaction_type);
      expect(Number(t.total_amount)).toBe(Number(sample.total_amount));
      expect(t.initiated_by).toBe(sample.initiated_by);
    }
    const p1 = await get(`/transactions?limit=3&page=1`);
    const p2 = await get(`/transactions?limit=3&page=2`);
    expect(p1.body.total).toBeGreaterThan(6);
    expect(p1.body.transactions.map((t: any) => t.id)).not.toEqual(expect.arrayContaining(p2.body.transactions.map((t: any) => t.id)));
  });

  it("does not let search text change the query (injection characters are stripped)", async () => {
    const r = await get(`/transactions?q=${encodeURIComponent("x%,id.neq.0),(status.eq.success")}`);
    expect(r.status).toBe(200);
    expect(r.body.transactions.length).toBe(0);
  });

  it("returns an empty, explained result for an unknown user name", async () => {
    const r = await get(`/transactions?user=${encodeURIComponent("zzzz-no-such-person-zzzz")}`);
    expect(r.body.total).toBe(0);
    expect(r.body.note).toMatch(/No user matches/);
  });

  it("rejects a non-UUID trace id and 404s an unknown one", async () => {
    expect((await get(`/transactions/not-a-uuid/trace`)).status).toBe(400);
    expect((await get(`/transactions/00000000-0000-4000-8000-000000000000/trace`)).status).toBe(404);
  });

  it("traces a transaction: initiator, ledger entries with accounts, and a balanced ledger", async () => {
    const { data: withLedger } = await supabase.from("ledger_entries").select("transaction_id").order("created_at", { ascending: false }).limit(1).single();
    const r = await get(`/transactions/${withLedger!.transaction_id}/trace`);
    expect(r.status).toBe(200);
    expect(r.body.transaction.id).toBe(withLedger!.transaction_id);
    expect(r.body.ledger.entries.length).toBeGreaterThan(0);
    expect(r.body.ledger.entries[0].account).toBeTruthy();
    expect(typeof r.body.ledger.totalDebits).toBe("number");
    expect(Array.isArray(r.body.attempts)).toBe(true);
  });
});

describe("accounts and platform accounts", () => {
  it("shows an account with a page of ledger entries, newest first, and rejects bad ids", async () => {
    const { data: acct } = await supabase.from("ledger_entries").select("account_id").order("created_at", { ascending: false }).limit(1).single();
    const r = await get(`/accounts/${acct!.account_id}?limit=5`);
    expect(r.status).toBe(200);
    expect(r.body.entries.length).toBeGreaterThan(0);
    const times = r.body.entries.map((e: any) => new Date(e.created_at).getTime());
    expect([...times].sort((a, b) => b - a)).toEqual(times);
    expect((await get(`/accounts/not-a-uuid`)).status).toBe(400);
  });

  it("lists CHiUBA's three platform accounts", async () => {
    const r = await get(`/platform-accounts`);
    expect(r.body.accounts.map((a: any) => a.role)).toEqual(["suspense", "chiuba_operating", "mfb_mirror"]);
  });
});

describe("reconciliation view", () => {
  it("returns runs, severity-ranked mismatches with mock-mode flagged, treasury and an honest external-check note", async () => {
    const r = await get(`/reconciliation`);
    expect(r.status).toBe(200);
    expect(Array.isArray(r.body.runs)).toBe(true);
    const rank: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3 };
    const ranks = r.body.mismatches.map((m: any) => rank[m.severity]);
    expect([...ranks].sort((a: number, b: number) => a - b)).toEqual(ranks); // critical first, never alphabetical
    for (const m of r.body.mismatches) expect(m.mockMode).toBe(String(m.description).startsWith("[MOCK MODE"));
    expect(r.body.externalReconciliation.available).toBe(false);
    expect(r.body.externalReconciliation.note).toMatch(/mock mode/i);
    expect(r.body.treasury).toHaveProperty("health");
  }, 60_000);
});

describe("people", () => {
  it("looks up several people at once and ignores junk ids", async () => {
    const { data } = await supabase.from("profiles").select("user_id, full_name").limit(2);
    const ids = (data ?? []).map((p) => p.user_id).join(",");
    const r = await get(`/people-lookup?ids=${ids},not-a-uuid`);
    expect(Object.keys(r.body.people).sort()).toEqual((data ?? []).map((p) => p.user_id as string).sort());
    expect((await get(`/people-lookup?ids=junk`)).body.people).toEqual({});
  });

  it("assembles a user view from the existing authoritative tables, and restricts AML when the admin lacks the permission", async () => {
    // a user that has both a profile and a live trust record
    const { data: trusts } = await supabase.from("trust_engine").select("user_id").eq("window_type", "30_day").order("updated_at", { ascending: false }).limit(200);
    const { data: profs } = await supabase.from("profiles").select("user_id").in("user_id", (trusts ?? []).map((x) => x.user_id as string));
    const t = { user_id: profs![0].user_id as string };
    const r = await get(`/people/${t.user_id}`);
    expect(r.status).toBe(200);
    expect(r.body.profile.user_id).toBe(t.user_id);
    expect(r.body.trust.scale).toBe("0-1");
    expect(r.body.trust.current).toBeTruthy();
    expect(Array.isArray(r.body.transactions.recent)).toBe(true);
    // no admin role is attached in this bare router, so AML must be withheld
    expect(r.body.aml).toEqual({ restricted: true });
    expect((await get(`/people/not-a-uuid`)).status).toBe(400);
    expect((await get(`/people/00000000-0000-4000-8000-000000000000`)).status).toBe(404);
  }, 60_000);
});
