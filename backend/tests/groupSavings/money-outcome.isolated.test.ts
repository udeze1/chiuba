import { describe, it, expect, vi } from "vitest";

// Classification of a THROWN ledger error (lib/moneyOutcome.ts): only a database answer that proves the function ran and rolled back is definitive.
vi.mock("../../src/lib/supabase", async () => ({ supabase: (await import("../helpers/fakeMoney")).fakeSupabase }));
vi.mock("../../src/lib/outcomes", () => ({ recordOutcome: async () => undefined }));

import { classifyThrownMoneyError, decideMoneyOutcome } from "../../src/lib/moneyOutcome";
import { LedgerCallError } from "../../src/lib/ledger";
import { db, resetAll } from "../helpers/fakeMoney";

const err = (code?: string, message = "x") => new LedgerCallError(message, code ? { code } : undefined);

describe("classifyThrownMoneyError", () => {
  it.each([
    ["P0001", "a raised refusal"], ["23505", "unique violation"], ["23503", "foreign key violation"], ["57014", "statement timeout / cancellation (rolled back)"],
    ["40001", "serialization failure (rolled back)"], ["40P01", "deadlock (rolled back)"], ["53200", "out of memory (statement aborted)"], ["22003", "numeric out of range"],
  ])("%s (%s) is DEFINITIVE: the function ran and was rolled back", (code) => { expect(classifyThrownMoneyError(err(code))).toBe("definitive"); });

  it.each([
    ["08006", "connection failure"], ["08000", "connection exception"], ["57P01", "administrator shutdown"], ["57P02", "crash shutdown"], ["57P03", "cannot connect now"],
    ["58030", "I/O error"], ["XX000", "internal error"], ["PGRST000", "PostgREST connection error"], ["PGRST003", "PostgREST pool timeout"],
  ])("%s (%s) is UNKNOWN: the statement may have committed", (code) => { expect(classifyThrownMoneyError(err(code))).toBe("unknown"); });

  it("no database code (a timeout, a dropped connection, a gateway error, an empty answer) is UNKNOWN", () => {
    expect(classifyThrownMoneyError(err(undefined, "Split contribution failed: TypeError: fetch failed"))).toBe("unknown");
    expect(classifyThrownMoneyError(new Error("Split contribution returned no result"))).toBe("unknown");
    expect(classifyThrownMoneyError("boom")).toBe("unknown"); expect(classifyThrownMoneyError(null)).toBe("unknown");
    expect(classifyThrownMoneyError(err("not-a-code"))).toBe("unknown");
  });

  it("the ledger wrappers' own refusals ('Insufficient funds', 'Debt already fully repaid') are definitive", () => {
    expect(classifyThrownMoneyError(new Error("Insufficient funds"))).toBe("definitive");
    expect(classifyThrownMoneyError(new Error("Debt already fully repaid"))).toBe("definitive");
  });
});

describe("decideMoneyOutcome: the ledger outranks the error", () => {
  const expected = [{ accountId: "a", entryType: "debit" as const }, { accountId: "b", entryType: "credit" as const }];
  const put = (acct: string, type: string) => ((db as any).ledger_entries ??= []).push({ transaction_id: "t", account_id: acct, entry_type: type, balance_before: 10, balance_after: 5 });
  it("every expected entry posted -> SUCCEEDED even when the error looks definitive", async () => {
    resetAll(); (db as any).ledger_entries = []; put("a", "debit"); put("b", "credit");
    expect((await decideMoneyOutcome("t", expected, err("P0001"))).kind).toBe("succeeded");
  });
  it("no entry + definitive error -> FAILED; no entry + lost answer -> UNKNOWN", async () => {
    resetAll(); (db as any).ledger_entries = [];
    expect((await decideMoneyOutcome("t", expected, err("P0001"))).kind).toBe("failed");
    const v = await decideMoneyOutcome("t", expected, err(undefined, "fetch failed"));
    expect(v.kind).toBe("unknown");
  });
  it("only some entries -> UNKNOWN (never guessed), whatever the error says", async () => {
    resetAll(); (db as any).ledger_entries = []; put("a", "debit");
    expect((await decideMoneyOutcome("t", expected, err("P0001"))).kind).toBe("unknown");
  });
});
