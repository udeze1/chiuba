import { describe, it, expect } from "vitest";
import { isUuid, sanitizeSearchTerm, clampInt, parseAmount, parseDateBound } from "../../src/lib/opsSearch";

describe("opsSearch helpers", () => {
  it("isUuid", () => {
    expect(isUuid("3f2b8c1e-9d4a-4b7e-8a1c-2d5e6f7a8b9c")).toBe(true);
    expect(isUuid("not-a-uuid")).toBe(false);
    expect(isUuid("")).toBe(false);
  });
  it("sanitizeSearchTerm strips filter-grammar characters and caps length", () => {
    expect(sanitizeSearchTerm("a,b(c)%d*e")).toBe("a b c d e");
    expect(sanitizeSearchTerm("x'; drop")).toBe("x drop");
    expect(sanitizeSearchTerm("a".repeat(500)).length).toBe(64);
    expect(sanitizeSearchTerm(undefined)).toBe("");
    expect(sanitizeSearchTerm(["a"])).toBe("");
  });
  it("clampInt", () => {
    expect(clampInt("5", 1, 1, 10)).toBe(5);
    expect(clampInt("500", 1, 1, 100)).toBe(100);
    expect(clampInt("-3", 1, 1, 100)).toBe(1);
    expect(clampInt("abc", 7, 1, 100)).toBe(7);
  });
  it("parseAmount", () => {
    expect(parseAmount("1,500")).toBe(1500);
    expect(parseAmount("₦2000")).toBe(2000);
    expect(parseAmount("")).toBeNull();
    expect(parseAmount("abc")).toBeNull();
    expect(parseAmount("-5")).toBeNull();
    expect(parseAmount("0")).toBe(0);
  });
  it("parseDateBound reads a bare date as a Lagos day", () => {
    expect(parseDateBound("2026-10-04", false)).toBe("2026-10-03T23:00:00.000Z");
    expect(parseDateBound("2026-10-04", true)).toBe("2026-10-04T22:59:59.999Z");
    expect(parseDateBound("nonsense", false)).toBeNull();
    expect(parseDateBound(undefined, true)).toBeNull();
  });
});
