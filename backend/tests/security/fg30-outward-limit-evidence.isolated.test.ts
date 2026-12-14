import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

// FG-30 (large-transaction report) LOCAL EVIDENCE ONLY. The schedule records the statutory figure as N5,000,000 for an individual and N10,000,000 for a corporate customer, "in excess of", per single transaction (the schedule's own
// verified reading; applicability to CHiUBA, VFD's own filing and any later amendment are COUNSEL and VFD questions and are NOT decided here). This test only pins what the source allows OUTWARD today, so a future change that
// lets one customer movement exceed N5,000,000 fails loudly and triggers the open decision instead of slipping through. It says NOTHING about inbound bank credits, which Chiuba does not cap (see the schedule: unowned until counsel and VFD answer).
const root = path.resolve(__dirname, "../..");
const src = (p: string) => fs.readFileSync(path.join(root, p), "utf8");
const STATUTORY_INDIVIDUAL = 5_000_000;
const num = (s: string) => Number(s.replace(/_/g, ""));

describe("what the source lets one customer move out in a day or in one deposit", () => {
  const rules = src("src/lib/rules.ts");
  const block = rules.slice(rules.indexOf("export const CBN_LIMITS"), rules.indexOf("};", rules.indexOf("export const CBN_LIMITS")));
  it("every tier's daily limit is at or below N5,000,000, so no single outward movement can be 'in excess of' the individual figure", () => {
    const limits = [...block.matchAll(/dailyLimit:\s*([\d_]+)/g)].map(m => num(m[1])); expect(limits).toHaveLength(3);
    for (const l of limits) expect(l).toBeLessThanOrEqual(STATUTORY_INDIVIDUAL);
  });
  it("the wallet deposit route refuses a single amount above N5,000,000", () => {
    expect(src("src/routes/wallet.ts")).toMatch(/if \(amount > 5_000_000\) \{\s*res\.status\(400\)\.json\(\{ error: "Single deposit cannot exceed ₦5,000,000" \}\)/);
  });
  it("the daily limit is enforced against cumulative spend plus the request, so one request can never exceed it either", () => {
    expect(rules).toMatch(/todaySpend \+ amount > limits\.dailyLimit/);
  });
});
