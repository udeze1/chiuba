import { describe, it, expect, vi, beforeEach } from "vitest";

// D-MF-04: gap detection and idempotent retry for the bank mirror. Mocked database and ledger; the real ledger behaviour (movement-key uniqueness, non-negative mirror) is exercised live in mirror-controls.live.test.ts.

type Ev = { id: string; event_type: string; amount: number; reference_id: string | null; created_at: string; treasury_account_id: string };
let events: Ev[] = []; let postedKeys = new Set<string>(); let openingEntry = false; let mirrorBalance = 100;
const writes: Array<{ dir: string; key: string }> = []; let behave: (dir: string, key: string) => Error | null = () => null;

vi.mock("../../src/lib/supabase", () => ({
  supabase: {
    from: (t: string) => {
      const q: any = { _f: [] as Array<(r: any) => boolean> };
      q.select = () => q; q.eq = (c: string, v: unknown) => { q._f.push((r: any) => r[c] === v); return q; };
      q.gte = () => q; q.not = () => q; q.order = () => q; q.limit = () => q; q.range = () => q;
      q.in = (c: string, vs: string[]) => { q._in = vs; return q; };
      q.maybeSingle = async () => {
        if (t === "treasury_accounts") return { data: { id: "float1" }, error: null };
        if (t === "ledger_entries") return { data: openingEntry ? { metadata: { mirror_opening_balance: "true" } } : null, error: null };
        return { data: null, error: null };
      };
      q.then = (res: (v: unknown) => void) => {
        if (t === "liquidity_events") return res({ data: events, error: null });
        if (t === "ledger_entries") return res({ data: (q._in ?? []).filter((k: string) => postedKeys.has(k)).map((k: string) => ({ metadata: { movement_key: k } })), error: null });
        return res({ data: [], error: null });
      };
      return q;
    },
  },
}));
vi.mock("../../src/lib/platformAccounts", () => ({ getMfbMirrorAccount: async () => ({ id: "mirror1", balance: mirrorBalance, account_number: "M" }) }));
vi.mock("../../src/lib/ledger", () => {
  const w = (dir: string) => async (p: any) => { const key = p.metadata.movement_key; const err = behave(dir, key); if (err) throw err; writes.push({ dir, key }); postedKeys.add(key); return {}; };
  return { creditAccount: w("credit"), debitAccount: w("debit") };
});

import { findMirrorGaps, retryMirrorGaps, getMirrorReport, movementKeyOf } from "../../src/lib/mirrorControls";

const ev = (id: string, type: string, amount: number, ref: string | null = id): Ev => ({ id, event_type: type, amount, reference_id: ref, created_at: "2026-11-01T00:00:00Z", treasury_account_id: "float1" });
beforeEach(() => { events = []; postedKeys = new Set(); openingEntry = false; mirrorBalance = 100; writes.length = 0; behave = () => null; });

describe("gap detection", () => {
  it("finds a cash movement whose mirror entry is missing, with the right direction, and ignores posted, neutral and reference-less events", async () => {
    events = [ev("t1", "deposit_received", 500), ev("t2", "withdrawal_processed", 200), ev("t3", "deposit_received", 50), ev("t4", "payout_disbursed", 999), ev("t5", "deposit_received", 70, null)];
    postedKeys.add(movementKeyOf("deposit_received", "t3"));
    const gaps = await findMirrorGaps();
    expect(gaps.map(g => `${g.transactionId}:${g.direction}:${g.amount}`).sort()).toEqual(["t1:credit:500", "t2:debit:200"]);
  });
});

describe("retry", () => {
  it("posts each gap once under its movement key, and a second run finds nothing to do", async () => {
    events = [ev("t1", "deposit_received", 500), ev("t2", "withdrawal_processed", 80)];
    const r1 = await retryMirrorGaps(); expect(r1).toMatchObject({ examined: 2, posted: 2, failed: 0, success: true });
    expect(writes.map(w => w.key).sort()).toEqual([movementKeyOf("deposit_received", "t1"), movementKeyOf("withdrawal_processed", "t2")].sort());
    const r2 = await retryMirrorGaps(); expect(r2.examined).toBe(0); expect(writes).toHaveLength(2);
  });
  it("a duplicate refusal from the ledger is counted as already posted, not an error", async () => {
    events = [ev("t1", "deposit_received", 500)]; behave = () => new Error('duplicate key value violates unique constraint "ledger_entries_movement_key_uniq"');
    const r = await retryMirrorGaps(); expect(r).toMatchObject({ alreadyPosted: 1, posted: 0, failed: 0, success: true });
  });
  it("a debit the mirror cannot cover is NOT forced: it stays a counted gap, and is not an alarm-by-itself failure", async () => {
    events = [ev("t2", "withdrawal_processed", 5000)]; behave = (d) => (d === "debit" ? new Error("Insufficient funds") : null);
    const r = await retryMirrorGaps(); expect(r).toMatchObject({ blockedInsufficient: 1, posted: 0, failed: 0 }); expect(writes).toHaveLength(0);
    expect((await findMirrorGaps()).length).toBe(1);
  });
  it("any other posting error is reported", async () => {
    events = [ev("t1", "deposit_received", 500)]; behave = () => new Error("connection reset");
    const r = await retryMirrorGaps(); expect(r.failed).toBe(1); expect(r.success).toBe(false); expect(r.errors[0]).toMatch(/connection reset/);
  });
});

describe("report", () => {
  it("says in plain words that no opening balance is established and that customer money is unaffected, and never claims a clean state", async () => {
    events = [ev("t1", "deposit_received", 500), ev("t2", "withdrawal_processed", 200)];
    const r = await getMirrorReport(); expect(r.openingBalance.established).toBe(false);
    expect(r.unposted).toMatchObject({ count: 2, credits: 500, debits: 200 }); expect(r.expectedFromEvents).toBe(100 + 500 - 200);
    expect(r.plain.join(" ")).toMatch(/No verified opening balance/); expect(r.plain.join(" ")).toMatch(/Customer money is not affected/);
  });
  it("only reports a clean state with a verified opening balance AND no gaps", async () => {
    openingEntry = true; const r = await getMirrorReport(); expect(r.plain).toEqual(["The bank mirror reflects every recorded cash movement and has a verified opening balance."]);
  });
});
