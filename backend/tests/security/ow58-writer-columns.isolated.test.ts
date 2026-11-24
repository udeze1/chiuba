import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

// ISOLATED (OW-58 W0-B, Day 73; reads source only, no database). The OW-58 privilege model lets service_role UPDATE only: transactions (status, updated_at, metadata, reference, settlement_batch_id),
// payment_references (status, response_payload), transaction_attempts (status, error_code, error_message, metadata). This test pins that EVERY application update of those tables stays inside those columns, that the application never
// deletes from them, and that the one spread-built update (lib/outwardPayments.ts mergeMetadata, `...extra`) can never carry a column outside the list because no caller passes a third argument.
// It is a static guard against a future writer that the migration would only reveal at run time (permission denied). It proves nothing about the database; ow58-transaction-evidence.live.test.ts does.
const SRC = path.resolve(__dirname, "../../src");
const ALLOWED: Record<string, Set<string>> = {
  transactions: new Set(["status", "updated_at", "metadata", "reference", "settlement_batch_id"]),
  payment_references: new Set(["status", "response_payload"]),
  transaction_attempts: new Set(["status", "error_code", "error_message", "metadata"]),
};
function files(dir: string, out: string[] = []): string[] { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) files(p, out); else if (p.endsWith(".ts")) out.push(p); } return out; }
function topKeys(body: string): string[] {
  const keys: string[] = []; let depth = 0, cur = "";
  for (const ch of body) { if ("{([".includes(ch)) depth++; if ("})]".includes(ch)) depth--; if (depth === 0 && ch === ",") { keys.push(cur); cur = ""; } else cur += ch; }
  keys.push(cur);
  return keys.map((k) => k.trim()).filter(Boolean).map((k) => (k.startsWith("...") ? "...spread" : (/^["']?([A-Za-z_][A-Za-z0-9_]*)["']?/.exec(k)?.[1] ?? k.slice(0, 20))));
}
type Site = { at: string; table: string; keys: string[] };
function updateSites(): Site[] {
  const sites: Site[] = [];
  for (const f of files(SRC)) {
    const t = fs.readFileSync(f, "utf8"); const re = /from\("(transactions|payment_references|transaction_attempts)"\)\s*\.update\(\s*\{/g; let m: RegExpExecArray | null;
    while ((m = re.exec(t))) { let i = re.lastIndex, depth = 1; while (i < t.length && depth > 0) { if (t[i] === "{") depth++; else if (t[i] === "}") depth--; i++; }
      sites.push({ at: path.relative(SRC, f).replace(/\\/g, "/") + ":" + t.slice(0, m.index).split("\n").length, table: m[1], keys: topKeys(t.slice(re.lastIndex, i - 1)) }); }
  }
  return sites;
}

describe("OW-58: application writers stay inside the permitted columns", () => {
  const sites = updateSites();
  it("finds the known writers (a scan that finds nothing would prove nothing)", () => {
    expect(sites.filter((s) => s.table === "transactions").length).toBeGreaterThan(50);
    expect(sites.filter((s) => s.table === "payment_references").length).toBeGreaterThan(0);
    expect(sites.filter((s) => s.table === "transaction_attempts").length).toBeGreaterThan(0);
  });
  it("no update of transactions, payment_references or transaction_attempts names a column outside the permitted list", () => {
    const bad = sites.map((s) => ({ at: s.at, bad: s.keys.filter((k) => k !== "...spread" && !ALLOWED[s.table].has(k)) })).filter((x) => x.bad.length);
    expect(bad).toEqual([]);
  });
  it("the only spread inside an update object is outwardPayments.ts mergeMetadata `...extra`, and no caller passes it a third argument", () => {
    const spreads = sites.filter((s) => s.keys.includes("...spread")).map((s) => s.at.split(":")[0]);
    expect(spreads).toEqual(["lib/outwardPayments.ts"]);
    const text = fs.readFileSync(path.join(SRC, "lib", "outwardPayments.ts"), "utf8");
    const calls = [...text.matchAll(/await mergeMetadata\(/g)];
    expect(calls.length).toBeGreaterThanOrEqual(3);
    for (const c of calls) {
      let i = c.index! + c[0].length, depth = 1, args = 0, hasTop = false;
      while (i < text.length && depth > 0) { const ch = text[i]; if ("{([".includes(ch)) depth++; else if ("})]".includes(ch)) depth--; else if (ch === "," && depth === 1) { args++; } hasTop = true; i++; }
      expect(hasTop).toBe(true);
      // a trailing comma would count one extra; a third argument means at least two top-level commas followed by more text
      const inner = text.slice(c.index! + c[0].length, i - 1).trim().replace(/,\s*$/, "");
      let d2 = 0, commas = 0; for (const ch of inner) { if ("{([".includes(ch)) d2++; else if ("})]".includes(ch)) d2--; else if (ch === "," && d2 === 0) commas++; }
      expect(commas, `mergeMetadata call at index ${c.index} passes more than (transactionId, patch)`).toBeLessThanOrEqual(1);
    }
  });
  it("the application never deletes from these tables", () => {
    const hits: string[] = [];
    for (const f of files(SRC)) { const t = fs.readFileSync(f, "utf8"); if (/from\("(transactions|payment_references|transaction_attempts)"\)\s*\.delete\(/.test(t)) hits.push(path.relative(SRC, f)); }
    expect(hits).toEqual([]);
  });
});
