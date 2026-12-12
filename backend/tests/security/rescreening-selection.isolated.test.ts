import { describe, it, expect } from "vitest";
import { planRescreening, type EligibleCustomer } from "../../src/lib/rescreeningSelection";

// FG-12: the PURE ranking (scenarios 14 and the selection rules). No database, no provider, no clock: planRescreening only ranks what the caller read.
const c = (id: string, name: string | null = `Name ${id}`): EligibleCustomer => ({ userId: id, fullName: name, dateOfBirth: null });
const ids = (xs: EligibleCustomer[]) => xs.map(x => x.userId);
const plan = (over: Partial<Parameters<typeof planRescreening>[0]> & { eligible: EligibleCustomer[] }) => planRescreening({ recentlyScreened: new Set(), lastGenuineCheck: new Map(), unreadable: new Set(), cap: 50, ...over });

describe("ranking order", () => {
  it("never screened first, then unreadable history (kept distinct), then the OLDEST previous screening first, user id as the final tie-break", () => {
    const eligible = ["d", "b", "a", "e", "c", "f", "g"].map(x => c(x));
    const p = plan({
      eligible, unreadable: new Set(["e", "c"]),
      lastGenuineCheck: new Map([["a", "2026-10-01T00:00:00Z"], ["b", "2026-09-01T00:00:00Z"], ["d", "2026-10-01T00:00:00Z"]]),       // a and d tie; b is older; f and g were never screened
    });
    expect(ids(p.selected)).toEqual(["f", "g", "c", "e", "b", "a", "d"]);
    expect(p.unreadableCount).toBe(2); expect(p.candidateCount).toBe(7); expect(p.incomplete).toBe(false);
  });
  it("the order does not depend on the order the customers were read in", () => {
    const base = ["m", "k", "z", "a", "q"].map(x => c(x)); const last = new Map([["k", "2026-01-01T00:00:00Z"]]);
    const a = ids(plan({ eligible: base, lastGenuineCheck: last }).selected), b = ids(plan({ eligible: [...base].reverse(), lastGenuineCheck: last }).selected);
    expect(a).toEqual(b); expect(a).toEqual(["a", "m", "q", "z", "k"]);
  });
  it("a timestamp that cannot be read ranks as the oldest screening, never as never-screened", () => {
    const p = plan({ eligible: [c("a"), c("b"), c("n")], lastGenuineCheck: new Map([["a", "not a date"], ["b", "2026-01-01T00:00:00Z"]]) });
    expect(ids(p.selected)).toEqual(["n", "a", "b"]);
  });
});

describe("what is excluded and counted", () => {
  it("customers with no name (or only spaces) never become candidates, are counted, and use no slot", () => {
    const p = plan({ eligible: [c("a", null), c("b", "   "), c("c"), c("d")], cap: 1 }); expect(ids(p.selected)).toEqual(["c"]); expect(p.skippedNoName).toBe(2); expect(p.candidateCount).toBe(2); expect(p.incomplete).toBe(true);
  });
  it("customers screened inside the window are excluded BEFORE the cap", () => {
    const p = plan({ eligible: ["a", "b", "c", "d"].map(x => c(x)), recentlyScreened: new Set(["a", "b"]), cap: 2 }); expect(ids(p.selected)).toEqual(["c", "d"]); expect(p.incomplete).toBe(false);
  });
  it("a recently screened customer with no name is counted as no-name, not silently dropped", () => {
    const p = plan({ eligible: [c("a", null), c("b")], recentlyScreened: new Set(["a"]) }); expect(p.skippedNoName).toBe(1); expect(ids(p.selected)).toEqual(["b"]);
  });
  it("duplicate rows of the same customer count once", () => { const p = plan({ eligible: [c("a"), c("a"), c("b")] }); expect(ids(p.selected)).toEqual(["a", "b"]); expect(p.candidateCount).toBe(2); });
});

describe("the cap and the incomplete flag", () => {
  it("selects at most the cap and is incomplete only while candidates remain", () => {
    const eligible = Array.from({ length: 120 }, (_, i) => c(`u${String(i).padStart(3, "0")}`));
    const p = plan({ eligible }); expect(p.selected).toHaveLength(50); expect(p.incomplete).toBe(true); expect(ids(p.selected)[0]).toBe("u000"); expect(ids(p.selected)[49]).toBe("u049");
    const exact = plan({ eligible: eligible.slice(0, 50) }); expect(exact.selected).toHaveLength(50); expect(exact.incomplete).toBe(false);
  });
  it("a zero or negative cap selects nobody and reports the rest as incomplete", () => { const p = plan({ eligible: [c("a")], cap: 0 }); expect(p.selected).toEqual([]); expect(p.incomplete).toBe(true); expect(plan({ eligible: [c("a")], cap: -3 }).selected).toEqual([]); });
  it("nothing to do is a clean empty plan", () => { const p = plan({ eligible: [c("a")], recentlyScreened: new Set(["a"]) }); expect(p).toEqual({ selected: [], candidateCount: 0, skippedNoName: 0, unreadableCount: 0, incomplete: false }); });
});
