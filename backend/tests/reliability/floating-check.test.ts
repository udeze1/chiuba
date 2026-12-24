import { describe, it, expect } from "vitest";
import { spawnSync } from "node:child_process";
import path from "node:path";

// scripts/check-floating-promises.js: the CI guard against a dropped promise (which ends the process when it rejects).
// Run as a child process against small fixture projects, then against the real backend/src.

const script = path.resolve(__dirname, "../../scripts/check-floating-promises.js");
const fixture = path.resolve(__dirname, "../fixtures/floating");
const run = (cwd: string) => spawnSync(process.execPath, [script], { cwd, encoding: "utf8", timeout: 170_000 });

describe("check-floating-promises", () => {
  it("reports every dropped promise in the bad fixture (plain call, void, void as an arrow body, thenable, .then without a handler, callback nothing awaits, short-circuit, .then after .catch) and exits 1", () => {
    const r = run(fixture);
    expect(r.status).toBe(1);
    const out = r.stderr;
    expect(out).toContain("Floating promises found (8)");
    for (const needle of ["bad.ts:7", "bad.ts:8", "bad.ts:9", "bad.ts:10", "bad.ts:11", "bad.ts:12", "bad.ts:13", "bad.ts:14"]) expect(out, needle).toContain(needle);
    expect(out).toContain("runInBackground");              // tells the developer what to use
  }, 180_000);

  it("accepts await, return, .catch, .then(a, b), assignment, runInBackground, and an explicit floating-ok comment", () => {
    const good = path.resolve(__dirname, "../fixtures/floating-good");
    const r = run(good);
    expect({ status: r.status, out: r.stdout + r.stderr }).toMatchObject({ status: 0 });
  }, 180_000);

  it("the real backend/src has none (this is the regression guard CI runs)", () => {
    const r = run(path.resolve(__dirname, "../.."));
    expect({ status: r.status, out: r.stdout + r.stderr }).toMatchObject({ status: 0 });
    expect(r.stdout).toContain("OK: no floating promises");
  }, 180_000);
});
