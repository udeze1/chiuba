import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";

// DAY 101, F-D100-2: the verify_*.ts scripts are MANUAL live-verification scripts (they need a running backend and an approved test project, so they are never executed by the test suites, and they sit outside tsconfig, so
// the backend build never parses them). One of them (verify_suspense_deletion_recovery_reversal.ts) carried a broken string literal for days without anything noticing. This test only PARSES every verify script (no execution,
// no network, no database) so a syntax error can never go unseen again.
const dir = path.resolve(__dirname, "../../scripts");
const scripts = fs.readdirSync(dir).filter((f) => /^verify_.*\.ts$/.test(f));

describe("manual verification scripts stay syntactically valid", () => {
  it("there are verification scripts to check", () => { expect(scripts.length).toBeGreaterThan(5); });
  it.each(scripts)("%s parses without syntax errors", (file) => {
    const out = ts.transpileModule(fs.readFileSync(path.join(dir, file), "utf8"), { reportDiagnostics: true, fileName: file, compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS } });
    const errors = (out.diagnostics ?? []).filter((d) => d.category === ts.DiagnosticCategory.Error).map((d) => `${file}:${d.start}: ${ts.flattenDiagnosticMessageText(d.messageText, "\n")}`);
    expect(errors).toEqual([]);
  });
  it("the suspense script keeps its paused-refund section (C) on one line per statement: the console.log banner is a single string", () => {
    const src = fs.readFileSync(path.join(dir, "verify_suspense_deletion_recovery_reversal.ts"), "utf8");
    expect(src).toMatch(/console\.log\("\\n\[C\] Refunding a Suspense item/);
    expect(src).toMatch(/suspense_refund_paused/);
  });
});
