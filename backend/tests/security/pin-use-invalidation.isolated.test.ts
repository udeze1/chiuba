import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

// SOURCE GUARD: every successful PIN or payment confirmation must close an open lost-phone request. The behaviour is tested in lost-phone-journey.
const read = (f: string) => fs.readFileSync(path.join(__dirname, "../../src", f), "utf8").replace(/\r\n/g, "\n");
const body = (f: string, from: string) => { const s = read(f); const i = s.indexOf(from); expect(i).toBeGreaterThan(-1); return s.slice(i, s.indexOf("\n}\n", i)); };
describe("PIN use closes lost-phone requests", () => {
  it.each([["lib/pinService.ts", "export async function checkAccountPin"], ["lib/pinService.ts", "export async function markPinVerified"], ["lib/transactionPin.ts", "export async function checkTransactionPin("]])("%s %s", (f, fn) => {
    expect(body(f, fn)).toContain("await invalidateLostNumberRequests(userId)");
  });
  it("fingerprint or Face ID payment confirmation", () => { expect(read("routes/transactionAuth.ts")).toMatch(/await invalidateLostNumberRequests\(userId\);[^\n]*\n\s+method = "biometric"/); });
});
