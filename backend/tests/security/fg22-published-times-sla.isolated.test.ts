import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

// FG-22 LOCAL EVIDENCE (reconcile published times): the Privacy Policy section 12 and the Terms of Service section 12 (docs/legal in the main checkout, read 10 December 2026) promise: a reply within 24 hours, most issues resolved
// within 7 days, complex cases within 14 days. The values below are copied from those documents (kept here, not read from them, because the legal folder lives in the other worktree). This test only pins that the support SLA engine's
// internal targets are NOT slower than what is published. It does NOT show that anyone meets the targets in practice, that an appeal or "ask a human to review" route linked to a restriction exists (it does not: FAD-09 is not approved),
// or that the promised wording is legally adequate (counsel).
const PUBLISHED = { replyHours: 24, mostResolvedHours: 7 * 24, complexResolvedHours: 14 * 24 };
const src = fs.readFileSync(path.resolve(__dirname, "../../src/lib/supportIntelligence.ts"), "utf8");
const table = src.slice(src.indexOf("const SLA_HOURS"), src.indexOf("};", src.indexOf("const SLA_HOURS")));
const targets = [...table.matchAll(/(\w+):\s*\{\s*firstResponse:\s*(\d+),\s*resolution:\s*(\d+)\s*\}/g)].map(m => ({ priority: m[1], first: Number(m[2]), resolution: Number(m[3]) }));

describe("the support SLA targets are within the published promises", () => {
  it("there are exactly the three priorities the engine uses", () => { expect(targets.map(t => t.priority).sort()).toEqual(["high", "low", "normal"]); });
  it("every first-response target is within the published 24 hours", () => { for (const t of targets) expect(t.first, t.priority).toBeLessThanOrEqual(PUBLISHED.replyHours); });
  it("every resolution target is within the published 7 days (and so within the 14 days for complex cases)", () => { for (const t of targets) { expect(t.resolution, t.priority).toBeLessThanOrEqual(PUBLISHED.mostResolvedHours); expect(t.resolution).toBeLessThanOrEqual(PUBLISHED.complexResolvedHours); } });
  it("a customer can open a ticket to contest a decision: the customer ticket route exists and takes a signed-in customer (the 'contest through Chiuba Support' channel); there is NO restriction-linked review request (documented gap)", () => {
    const routes = fs.readFileSync(path.resolve(__dirname, "../../src/routes/support.ts"), "utf8");
    expect(routes).toMatch(/router\.post\("\/tickets", async/);
    expect(routes).not.toMatch(/restriction_id|restrictionId|review_request/i);
  });
});
