import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { ACTIVATION_SWITCHES, unapprovedActivations } from "../../src/lib/productionReadinessGate";

// R-01 (Day 107): the two switches added to the production activation control. Pure and source-level: no provider call, no database.
const SRC = path.resolve(__dirname, "../../src");
const text = (f: string) => fs.readFileSync(path.join(SRC, f), "utf8").replace(/\r\n/g, "\n");
const SWITCHES = ["OUTWARD_FEE_RETRY_ENABLED", "SUSPENSE_EXTERNAL_REFUND_ENABLED"] as const;

describe("R-01 activation switches: registered, default off, never self-approving", () => {
  it("both are in the production activation list", () => { for (const k of SWITCHES) expect(ACTIVATION_SWITCHES).toContain(k); });

  it("with no configuration at all neither is reported (missing configuration is OFF, never ON)", () => {
    expect(unapprovedActivations({})).toEqual([]);
    for (const k of SWITCHES) expect(unapprovedActivations({ [k]: undefined })).toEqual([]);
  });

  it("the variable ALONE is refused: set to true without a named approval, each is reported and would stop a production boot", () => {
    for (const k of SWITCHES) {
      expect(unapprovedActivations({ [k]: "true" })).toEqual([k]);
      expect(unapprovedActivations({ [k]: "true", LAUNCH_ACTIVATIONS_APPROVED: "" })).toEqual([k]);
      expect(unapprovedActivations({ [k]: "true", LAUNCH_ACTIVATIONS_APPROVED: "SOME_OTHER_SWITCH" })).toEqual([k]);
    }
    expect(unapprovedActivations({ OUTWARD_FEE_RETRY_ENABLED: "true", SUSPENSE_EXTERNAL_REFUND_ENABLED: "true" }).sort()).toEqual([...SWITCHES].sort());
  });

  it("approving one switch by name does not approve the other, and naming a switch that is not on never turns it on", () => {
    expect(unapprovedActivations({ OUTWARD_FEE_RETRY_ENABLED: "true", SUSPENSE_EXTERNAL_REFUND_ENABLED: "true", LAUNCH_ACTIVATIONS_APPROVED: "OUTWARD_FEE_RETRY_ENABLED" })).toEqual(["SUSPENSE_EXTERNAL_REFUND_ENABLED"]);
    expect(unapprovedActivations({ OUTWARD_FEE_RETRY_ENABLED: "true", LAUNCH_ACTIVATIONS_APPROVED: " OUTWARD_FEE_RETRY_ENABLED , SUSPENSE_EXTERNAL_REFUND_ENABLED " })).toEqual([]);
    expect(unapprovedActivations({ LAUNCH_ACTIVATIONS_APPROVED: "OUTWARD_FEE_RETRY_ENABLED,SUSPENSE_EXTERNAL_REFUND_ENABLED" })).toEqual([]);
  });

  it("the features themselves treat anything other than the exact string true as OFF", () => {
    expect(text("lib/outwardPayments.ts")).toMatch(/process\.env\.OUTWARD_FEE_RETRY_ENABLED !== "true"\) return out/);
    expect(text("routes/adminSuspenseRefund.ts")).toMatch(/process\.env\.SUSPENSE_EXTERNAL_REFUND_ENABLED !== "true"\) \{ next\(\); return; \}/);
  });

  it("the only code that reads each switch is the gate itself: no scheduled job or route flips either one, and nothing sets them", () => {
    const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : /\.ts$/.test(e.name) ? [path.join(d, e.name)] : []);
    const strip = (s: string) => s.replace(/\r\n/g, "\n").replace(/\/\*[\s\S]*?\*\//g, "").split("\n").map(l => l.replace(/(^|\s)\/\/.*$/, "")).join("\n");
    for (const f of walk(SRC)) {
      const code = strip(fs.readFileSync(f, "utf8"));
      for (const k of SWITCHES) expect(new RegExp(`process\\.env\\.${k}\\s*=[^=]`).test(code), `${path.relative(SRC, f)} sets ${k}`).toBe(false);
    }
    // the fee retry is reached from exactly one place (the outward resolver sweep) and the refund executor from exactly one (the gated handlers)
    const callers = (name: string) => walk(SRC).filter(f => new RegExp(String.raw`(?<!function )\b${name}\(`).test(strip(fs.readFileSync(f, "utf8")))).map(f => path.relative(SRC, f).split(path.sep).join("/"));
    expect(callers("retryUncollectedOutwardFees")).toEqual(["lib/outwardPayments.ts"]);
    expect(callers("executeSuspenseRefund")).toEqual(["lib/suspenseRefundRoute.ts"]);
  });

  it("the paused 503 handler for the founder's suspense refund route is still in admin.ts, after the gated router", () => {
    const a = text("routes/admin.ts");
    const gate = a.indexOf('router.use("/suspense", suspenseRefundRoutes)');
    const paused = a.search(/router\.post\("\/suspense\/:transactionId\/refund"/);
    expect(gate).toBeGreaterThan(-1); expect(paused).toBeGreaterThan(gate);
  });
});
