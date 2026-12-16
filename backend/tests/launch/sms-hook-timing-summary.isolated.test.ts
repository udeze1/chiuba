import { describe, it, expect } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";

// Evidence class: SIMULATED. Synthetic log lines only. Review finding 3: the offline summariser must never pool records across ledger type and mock mode, and only PostgreSQL-ledger records may produce shared-ledger
// RPC statistics. It must also survive malformed, incomplete and mixed input.
const req = createRequire(import.meta.url ?? __filename); const S = req("../../scripts/summarise-sms-hook-timing.js");
const TAG = "[SMS_HOOK_TIMING] ";
const line = (o: Record<string, unknown>) => "2026-12-16T10:00:00Z noise " + TAG + JSON.stringify({ v: 1, status: 200, path: "accepted_sent", up: 500, n: 50, ...o });
const step = (ms: number, result = "ok", atCap = false) => ({ ms, result, atCap });
const pg = (i: number, o: Record<string, unknown> = {}) => line({ n: 100 + i, mock: false, ledger: "postgres", totalMs: 400 + i, signatureMs: 0.3, claim: step(100 + i, "owned"), mark: step(80 + i), provider: step(150, "accepted"), finish: step(60 + i, "done"), ...o });
const mem = (i: number) => line({ n: 100 + i, mock: true, ledger: "memory", totalMs: 305, signatureMs: 0.2, claim: step(0.1, "owned"), mark: step(0.1), provider: step(300, "accepted"), finish: step(0.1, "done") });
const find = (res: any, ledger: string, mode: string) => res.groups.find((g: any) => g.ledger === ledger && g.mode === mode);

describe("grouping by ledger type and mock mode", () => {
  const rows = [...Array.from({ length: 50 }, (_, i) => pg(i)), ...Array.from({ length: 500 }, (_, i) => mem(i))];
  const res = S.summarise(S.parse(rows.join("\n")).rows);
  it("never pools: memory/mock records do not touch the PostgreSQL percentiles", () => {
    const g = find(res, "postgres", "live"); expect(g.requests).toBe(50); expect(res.groups).toHaveLength(2);
    const claim = g.timings.warm.claim; expect(claim.n).toBe(50); expect(claim.p50).toBeGreaterThan(100); expect(claim.max).toBe(149);        // were 500 near-zero in-memory samples mixed in, the median would be about 0.1
    expect(res.sharedLedgerRecords).toBe(50); expect(res.otherRecords).toBe(500);
  });
  it("memory and mock groups are identified, show NO claim/mark/finish percentiles and NO provider percentiles", () => {
    const g = find(res, "memory", "mock"); expect(g.sharedLedgerRpc).toBe(false); expect(g.timings.warm.claim).toBeUndefined(); expect(g.timings.warm.mark).toBeUndefined(); expect(g.timings.warm.finish).toBeUndefined(); expect(g.timings.warm.provider).toBeUndefined();
    expect(g.timings.warm.totalMs.p50).toBe(305); expect(g.suppressed.join(" ")).toMatch(/not database timings/); expect(g.suppressed.join(" ")).toMatch(/not Termii/);
  });
  it("the text report labels each group and states which statistics are shared-ledger RPC performance", () => {
    const out = S.render(res, 0); expect(out).toMatch(/postgres ledger, LIVE provider path.*\[SHARED-LEDGER RPC STATISTICS\]/); expect(out).toMatch(/memory ledger, MOCK mode \(nothing sent\).*\[NOT shared-ledger RPC performance\]/);
    expect(out).toMatch(/50 PostgreSQL-ledger record\(s\) feed the shared-ledger statistics; the 500 other record\(s\)/); expect(out).toMatch(/not shown: claim\/mark\/finish \(not database timings\)/);
  });
  it("postgres records from a MOCK run (measure mode) form their own group: RPC statistics yes, provider statistics no", () => {
    const r = S.summarise(S.parse([pg(1, { mock: true }), pg(2, { mock: true }), pg(3)].join("\n")).rows); expect(r.groups).toHaveLength(2);
    const m = find(r, "postgres", "mock"); expect(m.requests).toBe(2); expect(m.sharedLedgerRpc).toBe(true); expect(m.timings.all.claim.n).toBe(2); expect(m.timings.all.provider).toBeUndefined(); expect(find(r, "postgres", "live").timings.all.provider.n).toBe(1);
  });
  it("input with NO postgres records says so and prints no shared-ledger statistics", () => {
    const r = S.summarise(S.parse(Array.from({ length: 3 }, (_, i) => mem(i)).join("\n")).rows); const out = S.render(r, 0); expect(r.sharedLedgerRecords).toBe(0); expect(out).toMatch(/NO PostgreSQL-ledger records/); expect(out).not.toMatch(/SHARED-LEDGER RPC STATISTICS\]/);
  });
  it("early failures (no ledger field) and unexpected ledger names are kept in their own groups", () => {
    const r = S.summarise(S.parse([line({ mock: false, status: 400, path: "invalid_payload", totalMs: 1, signatureMs: 0.1 }), line({ mock: false, ledger: "weird", totalMs: 2 }), line({ mock: false, ledger: "injected", totalMs: 3 }), line({ mock: false, ledger: "unconfigured", status: 503, path: "ledger_unavailable", totalMs: 4 })].join("\n")).rows);
    expect(r.groups.map((g: any) => g.ledger).sort()).toEqual(["injected", "none", "unconfigured", "unrecognised"]); expect(r.sharedLedgerRecords).toBe(0);
  });
  it("a record with no mock flag is never treated as live", () => { const r = S.summarise(S.parse(line({ ledger: "postgres", totalMs: 5, claim: step(1, "owned") })).rows); expect(r.groups[0].mode).toBe("mock-unknown"); expect(r.groups[0].timings.all.provider).toBeUndefined(); });
  it("cold and warm are separated inside each group", () => {
    const r = S.summarise(S.parse([pg(1, { n: 1, up: 3, claim: step(900, "owned") }), pg(2), pg(3)].join("\n")).rows); const g = find(r, "postgres", "live"); expect(g.timings.cold.claim.max).toBe(900); expect(g.timings.warm.claim.n).toBe(2); expect(g.timings.warm.claim.max).toBeLessThan(200);
  });
  it("steps that hit their cap are counted per group", () => { const r = S.summarise(S.parse([pg(1, { claim: step(601, "unavailable", true), status: 503, path: "ledger_unavailable" }), pg(2)].join("\n")).rows); expect(find(r, "postgres", "live").atCap.claim).toBe(1); });
});

describe("malformed, incomplete and mixed input", () => {
  it("skips unreadable lines and wrong versions, counts them, never throws, and does not pollute prototypes", () => {
    const text = [pg(1), "unrelated", "", TAG, TAG + "{", TAG + "[1,2]", TAG + "5", TAG + "null", TAG + '"s"', TAG + '{"v":2,"status":200}', TAG + '{"v":1,"__proto__":{"polluted":1},"path":"__proto__","status":"__proto__","ledger":"postgres","mock":false}', line({ ledger: "postgres", mock: false, totalMs: "slow", claim: "nope", mark: { ms: "3" }, provider: { ms: null, atCap: true }, status: { a: 1 }, path: null })].join("\n");
    const { rows, bad } = S.parse(text); const res = S.summarise(rows); const out = S.render(res, bad);
    expect(bad).toBe(7); expect(rows).toHaveLength(3); expect(out).toMatch(/7 unreadable line\(s\) skipped/); expect(({} as any).polluted).toBeUndefined(); expect(Object.prototype.hasOwnProperty.call(Object.prototype, "polluted")).toBe(false);
  });
  it("ignores negative, non-numeric and non-finite durations in the percentiles", () => {
    expect(S.stats([5, -1, "x" as any, NaN, Infinity, null as any, 7])).toMatchObject({ n: 2, p50: 5, max: 7 }); expect(S.summarise([]).groups).toEqual([]); expect(S.render(S.summarise([]), 0)).toMatch(/NO PostgreSQL-ledger records/);
  });
  it("the report contains only numbers, fixed words and counts: no field of a record is echoed back", () => {
    const out = S.render(S.summarise(S.parse([pg(1, { secretish: "2348012345678", otp: "654321", webhookId: "abc" })].join("\n")).rows), 0); expect(out).not.toContain("2348012345678"); expect(out).not.toContain("654321"); expect(out).not.toContain("abc");
  });
  it("runs as a script from a file, prints grouped output and exits 1 when there are no lines", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tim-")); const f = path.join(dir, "log.txt"); const script = path.join(__dirname, "../../scripts/summarise-sms-hook-timing.js"); fs.writeFileSync(f, pg(1) + "\n" + mem(2) + "\n");
    const ok = spawnSync(process.execPath, [script, f], { encoding: "utf8" }); expect(ok.status).toBe(0); expect(ok.stdout).toMatch(/Composition: postgres\/live=1, memory\/mock=1/); fs.writeFileSync(f, "nothing here\n"); expect(spawnSync(process.execPath, [script, f], { encoding: "utf8" }).status).toBe(1); fs.rmSync(dir, { recursive: true, force: true });
  });
});
