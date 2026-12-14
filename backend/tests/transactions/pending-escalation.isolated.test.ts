import { describe, it, expect, vi, beforeEach } from "vitest";

// D-MF-07: the monitor only ALERTS. It must never change a transaction, and a type without a threshold must not get one.

type Row = { id: string; created_at: string; metadata: Record<string, unknown> | null; transaction_type: string; status: string };
let txs: Row[] = []; let ledgerFor = new Set<string>(); const writes: string[] = []; const events: any[] = [];
let readError: string | null = null;

vi.mock("../../src/lib/supabase", () => ({
  supabase: {
    from: (table: string) => {
      const q: any = { _f: [] as Array<(r: any) => boolean> };
      q.select = () => q;
      q.eq = (c: string, v: unknown) => { q._f.push((r: any) => r[c] === v); return q; };
      q.in = (c: string, vs: unknown[]) => { q._f.push((r: any) => vs.includes(r[c])); return q; };
      q.lt = (c: string, v: string) => { q._f.push((r: any) => r[c] < v); return q; };
      q.order = () => q; q.limit = () => q;
      q.update = () => { writes.push("update:" + table); return q; }; q.delete = () => { writes.push("delete:" + table); return q; }; q.insert = () => { writes.push("insert:" + table); return q; };
      q.then = (res: (v: unknown) => void) => {
        if (readError && table === "transactions") return res({ data: null, error: { message: readError } });
        if (table === "transactions") return res({ data: txs.filter(r => q._f.every((f: any) => f(r))).sort((a, b) => a.created_at.localeCompare(b.created_at)), error: null });
        if (table === "ledger_entries") return res({ data: [...ledgerFor].map(id => ({ transaction_id: id })), error: null });
        return res({ data: [], error: null });
      };
      return q;
    },
  },
}));
vi.mock("../../src/lib/systemIntelligence", () => ({ ingestSystemEvent: async (e: unknown) => { events.push(e); } }));

import { runPendingTransactionEscalation, loadPendingThresholds, DEFAULT_PENDING_THRESHOLDS } from "../../src/lib/pendingEscalation";

const NOW = new Date("2026-11-10T12:00:00Z");
const ago = (min: number) => new Date(NOW.getTime() - min * 60_000).toISOString();
const tx = (id: string, type: string, ageMin: number, status = "pending"): Row => ({ id, transaction_type: type, status, created_at: ago(ageMin), metadata: null });

beforeEach(() => { txs = []; ledgerFor = new Set(); writes.length = 0; events.length = 0; readError = null; });

describe("provisional thresholds", () => {
  it("match the approved starting points: transfers and withdrawals 24h, bills 4-8h, payouts 30 min, deposits 2h", () => {
    expect(DEFAULT_PENDING_THRESHOLDS.transfer.alertMinutes).toBe(1440); expect(DEFAULT_PENDING_THRESHOLDS.withdrawal.alertMinutes).toBe(1440);
    expect(DEFAULT_PENDING_THRESHOLDS.bill.alertMinutes).toBe(240); expect(DEFAULT_PENDING_THRESHOLDS.bill.escalateMinutes).toBe(480);
    expect(DEFAULT_PENDING_THRESHOLDS.payout.alertMinutes).toBe(30); expect(DEFAULT_PENDING_THRESHOLDS.deposit.alertMinutes).toBe(120);
  });
  it("can be overridden from the environment; a bad override never removes monitoring", () => {
    expect(loadPendingThresholds('{"withdrawal":{"alertMinutes":600}}').withdrawal).toEqual({ alertMinutes: 600, escalateMinutes: 1200 });
    expect(loadPendingThresholds("not json").payout).toEqual(DEFAULT_PENDING_THRESHOLDS.payout);
    expect(loadPendingThresholds('{"payout":{"alertMinutes":-5}}').payout).toEqual(DEFAULT_PENDING_THRESHOLDS.payout);
    expect(loadPendingThresholds(undefined)).toEqual(DEFAULT_PENDING_THRESHOLDS);
  });
});

describe("escalation", () => {
  it("is quiet when nothing is overdue", async () => {
    txs = [tx("a", "payout", 10), tx("b", "withdrawal", 100)];
    const r = await runPendingTransactionEscalation({ now: NOW }); expect(r.success).toBe(true); expect(r.overdue).toBe(0); expect(events).toHaveLength(0);
  });
  it("alerts per type at its own threshold, escalates later, and fails the job so the existing paging path fires", async () => {
    txs = [tx("p1", "payout", 31), tx("p2", "payout", 200), tx("w1", "withdrawal", 1000), tx("d1", "deposit", 119)];
    const r = await runPendingTransactionEscalation({ now: NOW });
    expect(r.success).toBe(false); expect(r.overdue).toBe(2);               // both payouts; the withdrawal (1000 min < 1440) and the deposit (119 < 120) are not yet
    const p = r.byType.find(x => x.transactionType === "payout")!; expect(p.overdue).toBe(2); expect(p.escalated).toBe(1); expect(p.oldestMinutes).toBe(200);
    expect(events).toHaveLength(1); expect(events[0].event_type).toBe("pending_transaction_overdue"); expect(events[0].severity).toBe("high");
    expect(r.errors.join(" ")).toMatch(/2 pending payout/);
  });
  it("is critical when money has already moved on an escalated transaction", async () => {
    txs = [tx("p2", "payout", 200)]; ledgerFor = new Set(["p2"]);
    const r = await runPendingTransactionEscalation({ now: NOW }); expect(events[0].severity).toBe("critical"); expect(r.byType[0].withLedgerEntries).toBe(1);
  });
  it("NEVER changes, fails, refunds, retries or deletes anything", async () => {
    txs = [tx("p1", "payout", 500), tx("w1", "withdrawal", 5000), tx("b1", "bill", 900, "processing")];
    await runPendingTransactionEscalation({ now: NOW });
    expect(writes.filter(w => w.endsWith(":transactions") || w.endsWith(":ledger_entries"))).toEqual([]);
  });
  it("gives a type with no threshold no monitoring (it is not silently invented)", async () => {
    txs = [tx("c1", "contribution", 99999)];
    const r = await runPendingTransactionEscalation({ now: NOW }); expect(r.overdue).toBe(0);
  });
  it("reports a read failure as a failed run instead of a clean one", async () => {
    readError = "db down"; const r = await runPendingTransactionEscalation({ now: NOW });
    expect(r.success).toBe(false); expect(r.errors.join(" ")).toMatch(/could not read pending/);
  });
  it("ignores transactions that are no longer pending", async () => {
    txs = [tx("s1", "payout", 999, "success"), tx("f1", "payout", 999, "failed")];
    expect((await runPendingTransactionEscalation({ now: NOW })).overdue).toBe(0);
  });
});
