import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

// Offset paging (`.range(...)`) over a table without a stable ORDER BY can skip or repeat rows across page boundaries, so a total, a reconciliation check or a recovery scan silently
// mis-states. This was found in treasury total float (2026-11-11: ledger-remediation-e2e's delta changed on every run) and in two reconciliation reads and the Command Center
// pending sum. Every Supabase `.range(` in backend/src must have an `.order(` within the preceding 10 lines (plain JS helpers named range() are excluded explicitly).
const EXCLUDED = new Set(["src/lib/payments/vfdStatus.ts"]);   // a local integer-range helper, not a database read
const walk = (d: string, out: string[] = []): string[] => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p, out); else if (p.endsWith(".ts")) out.push(p); } return out; };

describe("every database offset page has a stable order", () => {
  it("no unordered .range() read remains in backend/src", () => {
    const root = path.resolve(__dirname, "../..");
    const bad: string[] = [];
    for (const f of walk(path.join(root, "src"))) {
      const rel = path.relative(root, f).split(path.sep).join("/"); if (EXCLUDED.has(rel)) continue;
      const L = fs.readFileSync(f, "utf8").split(/\r?\n/);
      L.forEach((l, i) => { if (/\.range\(/.test(l) && !/\.order\(/.test(L.slice(Math.max(0, i - 10), i + 1).join("\n"))) bad.push(`${rel}:${i + 1}`); });
    }
    expect(bad).toEqual([]);
  });
});
