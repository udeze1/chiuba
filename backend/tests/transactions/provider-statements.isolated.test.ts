import { describe, it, expect } from "vitest";
import { normalizeVfdAccountTransactions, statementHash, lineKey, assertModeAllowed, type NormalisedLine } from "../../src/lib/providerStatements";

// The VFD adapter reads VFD's DOCUMENTED account-transactions row (VfdAccountTransaction). Rows are fixtures in that documented shape; they are NOT samples of real VFD output.
const row = (over: Record<string, unknown> = {}) => ({ time: "2026-11-09T10:15:00.000Z", transactionType: "INFLOW", transactionId: "TX-1", amount: "1000", fromAccountNo: "2910292882", sessionId: "00001111222233334455", transactionResponse: "00", ...over });

describe("normalizeVfdAccountTransactions", () => {
  it("maps a documented INFLOW and OUTFLOW row: direction, numeric amount, ISO time, reference, session id, masked counterparty", () => {
    const { lines, rejected } = normalizeVfdAccountTransactions([row(), row({ transactionType: "OUTFLOW", transactionId: "TX-2", amount: "2500.50", toAccountNo: "0123456789", fromAccountNo: undefined })]);
    expect(rejected).toEqual([]);
    expect(lines[0]).toMatchObject({ providerRef: "TX-1", sessionId: "00001111222233334455", direction: "inflow", amount: 1000, occurredAt: "2026-11-09T10:15:00.000Z", statusClass: "success", statusCode: "00" });
    expect(lines[0].counterparty).toEqual({ account: "****2882" });
    expect(lines[1]).toMatchObject({ direction: "outflow", amount: 2500.5, counterparty: { account: "****6789" } });
    expect(JSON.stringify(lines.map(l => l.counterparty))).not.toContain("0123456789");     // a full account number is never kept in the normalised columns
  });
  it("a documented status code is classified; an unknown vocabulary is 'unknown', never guessed", () => {
    const cls = (code: unknown) => normalizeVfdAccountTransactions([row({ transactionResponse: code })]).lines[0].statusClass;
    expect(cls("00")).toBe("success"); expect(cls("26")).toBe("success"); expect(cls("09")).toBe("pending"); expect(cls("99")).toBe("failed"); expect(cls("97")).toBe("failed");
    expect(cls("SUCCESSFUL")).toBe("unknown"); expect(cls("Approved")).toBe("unknown"); expect(cls(undefined)).toBe("unknown"); expect(cls("")).toBe("unknown");
  });
  it("unreadable rows are REJECTED with a reason, never dropped silently and never turned into a line", () => {
    const { lines, rejected } = normalizeVfdAccountTransactions([
      row({ transactionType: "SIDEWAYS" }), row({ transactionId: "" }), row({ amount: "abc" }), row({ amount: "0" }), row({ amount: "-5" }), row({ time: "not a time" }), null, row({ transactionId: "OK-1" }),
    ]);
    expect(lines.map(l => l.providerRef)).toEqual(["OK-1"]);
    expect(rejected.map(r => r.reason)).toEqual(["unknown_transaction_type", "missing_transaction_id", "invalid_amount", "invalid_amount", "invalid_amount", "unreadable_time", "unknown_transaction_type"]);
    expect(rejected.map(r => r.index)).toEqual([0, 1, 2, 3, 4, 5, 6]);
  });
  it("the original row is kept verbatim as evidence", () => { const r = row({ extra: "kept" }); expect(normalizeVfdAccountTransactions([r]).lines[0].raw).toEqual(r); });
});

describe("statement hashing and line keys (idempotent ingestion)", () => {
  const mk = (ref: string, amount = 100): NormalisedLine => ({ providerRef: ref, sessionId: null, direction: "inflow", amount, occurredAt: "2026-11-09T10:00:00.000Z", statusCode: "00", statusClass: "success", counterparty: null, raw: {} });
  it("the same statement hashes the same in any order; a changed line, amount or provider changes it", () => {
    const a = [mk("A"), mk("B"), mk("C")];
    expect(statementHash("vfd", [...a].reverse())).toBe(statementHash("vfd", a));
    expect(statementHash("vfd", [mk("A"), mk("B", 101), mk("C")])).not.toBe(statementHash("vfd", a));
    expect(statementHash("other", a)).not.toBe(statementHash("vfd", a));
    expect(statementHash("vfd", [mk("A"), mk("B")])).not.toBe(statementHash("vfd", a));
  });
  it("a line key is stable, 64 hex characters, and depends on reference, direction, amount and time", () => {
    const l = mk("A"); const k = lineKey("vfd", l);
    expect(k).toMatch(/^[0-9a-f]{64}$/); expect(lineKey("vfd", { ...l })).toBe(k);
    expect(lineKey("vfd", { ...l, direction: "outflow" })).not.toBe(k); expect(lineKey("vfd", { ...l, amount: 101 })).not.toBe(k);
    expect(lineKey("vfd", { ...l, occurredAt: "2026-11-09T10:00:01.000Z" })).not.toBe(k); expect(lineKey("vfd", { ...l, providerRef: "B" })).not.toBe(k);
  });
});

describe("evidence mode", () => {
  it("live evidence is refused while the provider is in mock mode; mock evidence is always allowed; live is allowed only when the provider is live", () => {
    expect(() => assertModeAllowed("live", { VFD_MOCK_MODE: "true" } as NodeJS.ProcessEnv)).toThrow(/mock mode/);
    expect(() => assertModeAllowed("live", {} as NodeJS.ProcessEnv)).toThrow(/mock mode/);                      // unset counts as mock, as everywhere else
    expect(() => assertModeAllowed("mock", { VFD_MOCK_MODE: "true" } as NodeJS.ProcessEnv)).not.toThrow();
    expect(() => assertModeAllowed("live", { VFD_MOCK_MODE: "false" } as NodeJS.ProcessEnv)).not.toThrow();
  });
});
