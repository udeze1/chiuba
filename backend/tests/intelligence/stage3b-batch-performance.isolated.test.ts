import { describe, it, expect, vi, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";

// Stage 3B H: benchmark and behaviour of the shared batch loader at realistic group sizes. ISOLATED: an in-memory evidence log and exemption table with a QUERY COUNTER; the REAL loaders
// (pagination, chunking), classifier and resolver run. This measures the application's reads, work and memory; it does NOT measure PostgreSQL latency (that needs a real engine under load).
// Results are written to the test output (one JSON line per scenario) and asserted only against generous ceilings so the suite is not flaky.
const PAGE = 1000;   // loadObligationEvents page size (obligationClassification.ts)
type Row = Record<string, any>;
const store = { events: [] as Row[], exemptions: [] as Row[] };
const q = { eventQueries: 0, exemptionQueries: 0, rowsReturned: 0, failEvents: null as null | "always" | number, failExemptions: false, eventCalls: 0 };
class Query {
  private f: Array<(r: Row) => boolean> = []; private lo = 0; private hi = Infinity; constructor(private t: string) {}
  select() { return this; } order() { return this; }
  eq(k: string, v: any) { this.f.push(r => r[k] === v); return this; }
  in(k: string, arr: any[]) { this.f.push(r => arr.includes(r[k])); return this; }
  range(a: number, b: number) { this.lo = a; this.hi = b; return this; }
  then(ok: any, bad: any) {
    return Promise.resolve().then(() => {
      if (this.t === "group_obligation_events") {
        q.eventQueries++; q.eventCalls++;
        if (q.failEvents === "always" || (typeof q.failEvents === "number" && q.eventCalls === q.failEvents)) return { data: null, error: { message: "simulated read failure" } };
        const out = store.events.filter(r => this.f.every(g => g(r))).sort((a, b) => a.seq - b.seq).slice(this.lo, this.hi + 1); q.rowsReturned += out.length; return { data: out, error: null };
      }
      if (this.t === "group_obligation_exemptions") {
        q.exemptionQueries++; if (q.failExemptions) return { data: null, error: { message: "simulated exemption read failure" } };
        const out = store.exemptions.filter(r => this.f.every(g => g(r))); q.rowsReturned += out.length; return { data: out, error: null };
      }
      return { data: [], error: null };
    }).then(ok, bad);
  }
}
vi.mock("../../src/lib/supabase", () => ({ supabase: { from: (t: string) => new Query(t) } }));
import { assessObligationsBatch, effectiveCountersFor, memberKey } from "../../src/lib/obligationAssessment";

let seq = 0; const ago = (d: number) => new Date(Date.now() - d * 86400000).toISOString();
/** members x cycles obligations; each obligation = opened + paid (or missed for every 7th), i.e. ~2 events per obligation */
function seedGroup(groupId: string, members: number, cycles: number) {
  const counters = new Map<string, { made: number; missed: number }>();
  for (let m = 0; m < members; m++) {
    const user = `${groupId}-u${m}`; let made = 0, missed = 0;
    for (let c = 1; c <= cycles; c++) {
      const base = { obligation_id: `${groupId}-${m}-${c}`, group_id: groupId, cycle_number: c, member_id: `m-${user}`, user_id: user, provenance: "live", due_at: ago(200 - c * 5), grace_ends_at: ago(197 - c * 5), transaction_id: null, recovers_seq: null, occurred_at: ago(200 - c * 5), detail: null };
      store.events.push({ ...base, seq: ++seq, event_type: "opened", from_status: null, to_status: "pending", payment_at_ledger: null });
      if ((m + c) % 7 === 0) { store.events.push({ ...base, seq: ++seq, event_type: "missed", from_status: "pending", to_status: "missed", payment_at_ledger: null }); missed++; }
      else { store.events.push({ ...base, seq: ++seq, event_type: "paid", from_status: "pending", to_status: "paid_on_time", payment_at_ledger: ago(200 - c * 5) }); made++; }
      if (c % 11 === 0) store.exemptions.push({ obligation_id: base.obligation_id, cause: "provider_failure", note: "n", recorded_at: ago(1) });
    }
    counters.set(memberKey(groupId, user), { made, missed });
  }
  return counters;
}
const reset = () => { store.events.length = 0; store.exemptions.length = 0; q.eventQueries = 0; q.exemptionQueries = 0; q.rowsReturned = 0; q.failEvents = null; q.failExemptions = false; q.eventCalls = 0; };
beforeEach(() => { reset(); });
const heap = () => { (globalThis as any).gc?.(); return process.memoryUsage().heapUsed; };
const bench = async (label: string, run: () => Promise<unknown>) => {
  const h0 = heap(); const t0 = performance.now(); await run(); const ms = performance.now() - t0; const h1 = process.memoryUsage().heapUsed;
  const rec = { evt: "batch_benchmark", label, ms: Math.round(ms * 10) / 10, eventQueries: q.eventQueries, exemptionQueries: q.exemptionQueries, rowsReturned: q.rowsReturned, heapDeltaMB: Math.round(((h1 - h0) / 1048576) * 10) / 10 };
  console.info(JSON.stringify(rec)); return rec;
};
const expectedEventPages = (events: number) => Math.floor(events / PAGE) + 1;   // a short (or empty) final page ends the loop

describe("one evidence read and one exemption read per group (independent of member count)", () => {
  for (const [label, members, cycles] of [["small 5x10", 5, 10], ["medium 30x12", 30, 12], ["large 200x24", 200, 24]] as const) {
    it(`${label}: query count follows the data volume (pages / chunks), never the member count`, async () => {
      const counters = seedGroup("g", members, cycles); const events = store.events.length, obligations = members * cycles;
      const rec = await bench(label, async () => { const out = await assessObligationsBatch({ groupId: "g" }, counters); expect(out.size).toBe(members); for (const r of out.values()) expect(["evidence", "counters"]).toContain(r.source); });
      expect(rec.eventQueries).toBe(expectedEventPages(events));                         // 1 for small/medium, a few pages for large: pagination, not per-member
      const missedObligations = [...counters.values()].reduce((t, v) => t + v.missed, 0); expect(rec.exemptionQueries).toBe(Math.ceil(missedObligations / 100));   // chunks of 100 obligation ids - only MISSED obligations (about 1 in 7) are looked up for exemptions (Stage 3B Task 8)
      expect(rec.eventQueries).toBeLessThan(members);                                     // strictly fewer reads than members (the N+1 would be >= members)
      expect(rec.ms).toBeLessThan(5000);
    });
  }
  it("a group with MORE members but the SAME event volume costs the same evidence reads (member count does not multiply reads)", async () => {
    const a = seedGroup("g", 10, 20); const evA = store.events.length; const ra = await bench("10x20", () => assessObligationsBatch({ groupId: "g" }, a)); reset();
    const b = seedGroup("g", 40, 5); const evB = store.events.length; const rb = await bench("40x5", () => assessObligationsBatch({ groupId: "g" }, b));
    expect(evA).toBe(evB); expect(rb.eventQueries).toBe(ra.eventQueries);
  });
  it("pagination: 5,000+ events are read in pages of 1,000 with no row dropped or duplicated", async () => {
    const counters = seedGroup("g", 150, 18); const events = store.events.length; expect(events).toBeGreaterThan(5000);
    const out = await assessObligationsBatch({ groupId: "g" }, counters);
    expect(q.rowsReturned - [...store.exemptions].length * 0).toBeGreaterThanOrEqual(events); expect(q.eventQueries).toBe(expectedEventPages(events));
    const total = [...out.values()].reduce((s, r) => s + (r.obligations?.total ?? 0), 0); expect(total).toBe(150 * 18);   // every obligation seen exactly once
  });
  it("MULTIPLE SIMULTANEOUS groups: each batch is independent and costs its own reads (no sharing, no cache, no cross-talk)", async () => {
    const groups = Array.from({ length: 20 }, (_, i) => `G${i}`); const cs = groups.map(g => seedGroup(g, 30, 12));
    const rec = await bench("20 groups x 30 x 12 in parallel", async () => {
      const outs = await Promise.all(groups.map((g, i) => assessObligationsBatch({ groupId: g }, cs[i])));
      outs.forEach((o, i) => { for (const k of o.keys()) expect(k.startsWith(groups[i] + ":")).toBe(true); });   // no member of another group leaked in
    });
    expect(rec.eventQueries).toBe(groups.length * 1);       // 30 members x 12 cycles x 2 events = 720 events per group -> one page each
    expect(rec.exemptionQueries).toBe(cs.reduce((t, c) => t + Math.ceil([...c.values()].reduce((u, v) => u + v.missed, 0) / 100), 0));   // only missed obligations are looked up
  });
  it("no staleness: a second request after the data changed sees the change (nothing is cached)", async () => {
    const counters = seedGroup("g", 3, 4); const first = await assessObligationsBatch({ groupId: "g" }, counters);
    const key = memberKey("g", "g-u0"); const before = first.get(key)!.obligations!.fulfilled;
    store.events.filter(e => e.user_id === "g-u0" && e.event_type === "paid").slice(0, 1).forEach(e => { e.event_type = "opened"; e.to_status = "pending"; e.payment_at_ledger = null; });
    const second = await assessObligationsBatch({ groupId: "g" }, counters); expect(second.get(key)!.obligations!.fulfilled).not.toBe(before);
  });
});

describe("failure handling: atomic fallback for the whole group, never a mix", () => {
  it("full evidence read failure: every member uses the legacy source together", async () => {
    const counters = seedGroup("g", 40, 12); q.failEvents = "always";
    const out = await assessObligationsBatch({ groupId: "g" }, counters); expect(out.size).toBe(40);
    for (const r of out.values()) { expect(r.source).toBe("counters"); expect(r.obligations).toBeNull(); expect(r.reason).toMatch(/evidence_unavailable/); }
  });
  it("PARTIAL read failure (the 2nd page of a paged read fails): the pages already read are NOT used - all members fall back, no member gets partial evidence", async () => {
    const counters = seedGroup("g", 150, 18); q.failEvents = 2;     // page 1 succeeds, page 2 fails
    const out = await assessObligationsBatch({ groupId: "g" }, counters); const sources = new Set([...out.values()].map(r => r.source));
    expect([...sources]).toEqual(["counters"]); for (const r of out.values()) expect(r.obligations).toBeNull();
  });
  it("exemption read failure: the evidence is not used for anyone (an exemption-less read would overstate personal defaults)", async () => {
    const counters = seedGroup("g", 30, 12); q.failExemptions = true;
    const out = await assessObligationsBatch({ groupId: "g" }, counters); expect([...new Set([...out.values()].map(r => r.source))]).toEqual(["counters"]);
  });
  it("through the consumer entry point: a failed read returns the legacy numbers for every member, with source 'counters' (switch ON), never a mixture", async () => {
    const counters = seedGroup("g", 25, 12); q.failEvents = "always";
    const eff = await effectiveCountersFor("ranking", { groupId: "g" }, counters, { OBLIGATION_RESOLVER_RANKING: "true" });
    for (const [k, e] of eff!) { expect(e.source).toBe("counters"); expect(e.made).toBe(counters.get(k)!.made); expect(e.missed).toBe(counters.get(k)!.missed); }
  });
  it("a healthy read afterwards is unaffected by an earlier failure (no sticky state)", async () => {
    const counters = seedGroup("g", 10, 12); q.failEvents = "always"; await assessObligationsBatch({ groupId: "g" }, counters);
    q.failEvents = null; const ok = await assessObligationsBatch({ groupId: "g" }, counters); expect([...ok.values()].every(r => r.source === "evidence")).toBe(true);
  });
});

describe("no caching can create a stale financial assessment", () => {
  it("the gateway has no module-level state, timers or caches", () => {
    const src = fs.readFileSync(path.join(__dirname, "..", "..", "src", "lib", "obligationAssessment.ts"), "utf8");
    expect(/^(const|let|var) \w+ = new (Map|WeakMap|Set)/m.test(src)).toBe(false); expect(/\b(setInterval|setTimeout|lru|cache)\b/i.test(src.replace(/\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, ""))).toBe(false);
  });
});
