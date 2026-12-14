import { describe, it, expect } from "vitest";
import { eachPage, readAll, chunk, PAGE_SIZE } from "../../src/lib/pagedRead";

// Scheduled jobs used to read "all users" with one bare select, which stops at
// 1,000 rows. These tests use a fake table that behaves the same way (never
// returns more than 1,000 rows per request) to prove every row is reached.

function fakeTable(n: number) {
  const rows = Array.from({ length: n }, (_, i) => ({ id: i }));
  const requests: [number, number][] = [];
  const page = async (from: number, to: number) => {
    requests.push([from, to]);
    return { data: rows.slice(from, Math.min(to, from + PAGE_SIZE - 1) + 1), error: null };
  };
  return { page, requests, rows };
}

describe("pagedRead", () => {
  it("reaches every row of a table larger than the 1,000-row cap, in order, with none repeated", async () => {
    const t = fakeTable(2500);
    const all = await readAll(t.page);
    expect(all.length).toBe(2500);
    expect(all.map((r) => r.id)).toEqual(t.rows.map((r) => r.id));
    expect(t.requests).toEqual([[0, 999], [1000, 1999], [2000, 2999]]);
  });

  it("a table that is an exact multiple of the page size needs one more (empty) request, and still returns every row", async () => {
    const t = fakeTable(2000);
    expect((await readAll(t.page)).length).toBe(2000);
    expect(t.requests.length).toBe(3);
  });

  it("small and empty tables work", async () => {
    expect((await readAll(fakeTable(7).page)).length).toBe(7);
    expect((await readAll(fakeTable(0).page)).length).toBe(0);
  });

  it("eachPage hands over one page at a time and reports the total", async () => {
    const t = fakeTable(2500);
    const sizes: number[] = [];
    const total = await eachPage(t.page, async (rows) => { sizes.push(rows.length); });
    expect(sizes).toEqual([1000, 1000, 500]);
    expect(total).toBe(2500);
  });

  it("a failed page throws, so a job fails visibly instead of quietly processing a partial list", async () => {
    let calls = 0;
    const page = async () => (++calls === 2 ? { data: null, error: { message: "boom" } } : { data: Array.from({ length: 1000 }, (_, i) => ({ id: i })), error: null });
    await expect(readAll(page)).rejects.toThrow(/Paged read failed at row 1000: boom/);
  });

  it("chunk splits into groups of at most the size", () => {
    expect(chunk([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
    expect(chunk([], 3)).toEqual([]);
  });
});
