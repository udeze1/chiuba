import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

// ISOLATED (OW-92 W3, Day 75; source scan only, no database). The FRESH WRITER INVENTORY the insert guard (20261120130000, W5) depends on: it lists every place in src that INSERTS a transaction of type fee, fee_reversal,
// reversal, refund or reward with status 'success'. Such an insert is refused by the guard (CG006). After W3 the ONLY remaining one was the suspense refund-out in routes/admin.ts; since the F5/F3 containment (Day 76) that endpoint is PAUSED (503) and
// inserts nothing, so NO direct success insert of a fee-like row remains reachable and the insert guard (W5) is technically unblocked (it still needs its own precheck). If this test fails, a writer was added or changed: it must go through the atomic functions (or pending-first) before the guard can be applied.
const SRC = path.resolve(__dirname, "../../src");
function files(dir: string, out: string[] = []): string[] { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) files(p, out); else if (p.endsWith(".ts")) out.push(p); } return out; }
type Hit = { file: string; line: number; type: string; success: boolean };
function scan(): Hit[] {
  const hits: Hit[] = [];
  for (const f of files(SRC)) {
    const lines = fs.readFileSync(f, "utf8").split("\n");
    lines.forEach((l, i) => {
      const m = /transaction_type:\s*"(fee|fee_reversal|reversal|refund|reward)"/.exec(l);
      if (!m) return;
      if (!/insert|\.from\("transactions"\)|insertIdempotentTransaction/.test(lines.slice(Math.max(0, i - 8), i + 1).join("\n"))) return;   // only inside an insert call
      const window = lines.slice(Math.max(0, i - 3), i + 4).join("\n");
      hits.push({ file: path.relative(SRC, f).replace(/\\/g, "/"), line: i + 1, type: m[1], success: /status:\s*"success"/.test(window) });
    });
  }
  return hits;
}

describe("OW-92 writer inventory: direct 'success' inserts of fee-like transactions", () => {
  const hits = scan();
  it("finds the known fee-like writers (a scan that finds nothing would prove nothing)", () => {
    expect(hits.length).toBeGreaterThanOrEqual(2);
    expect(hits.map((h) => h.file)).toEqual(expect.arrayContaining(["lib/outwardPayments.ts", "lib/adminGroupDissolution.ts"]));
  });
  it("NO direct SUCCESS insert of a fee-like row remains (the suspense refund-out is paused, F5/F3 containment); every remaining fee-like writer is pending-first or atomic", () => {
    const direct = hits.filter((h) => h.success).map((h) => `${h.file} (${h.type})`);
    expect(direct).toEqual([]);
  });
  it("lib/outwardPayments.ts no longer inserts a reversal row (Day 81: its reversal goes through post_reversal_credit); its only fee-like insert is the pending-first fee", () => {
    expect(hits.filter((h) => h.file === "lib/outwardPayments.ts").map((h) => h.type)).toEqual(["fee"]);
  });
  it("routes/admin.ts contains no fee-like transaction insert of any status (the paused suspense refund route writes nothing)", () => {
    expect(hits.filter((h) => h.file === "routes/admin.ts")).toEqual([]);
  });
  it("the cut-over writers no longer insert fee-like rows themselves", () => {
    const cut = ["routes/wallet.ts", "routes/utilities.ts", "routes/groups.ts", "lib/withdrawalRelease.ts", "lib/strandedTransactionRecovery.ts", "lib/feeReversal.ts", "lib/referrals.ts", "lib/devEdition/simulation.ts"];
    expect(hits.filter((h) => cut.includes(h.file))).toEqual([]);
  });
});
