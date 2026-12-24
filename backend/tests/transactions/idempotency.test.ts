import { describe, it, expect, vi, beforeEach } from "vitest";

// Unit tests for the shared idempotency layer (src/lib/idempotency.ts). The database client is replaced by
// a small in-memory stand-in with the same UNIQUE(idempotency_key) behaviour as the live `transactions`
// table, so nothing here touches the network or the live project.

type Row = { id: string; status: string; reference: string | null; idempotency_key?: string | null; initiated_by?: string | null };
const store: { rows: Row[]; forcedInsertError: { code?: string; message: string } | null; selectCalls: number } = { rows: [], forcedInsertError: null, selectCalls: 0 };

vi.mock("../../src/lib/supabase", () => {
  const from = () => {
    const filters: Record<string, unknown> = {};
    const chain: Record<string, unknown> = {};
    chain.select = () => chain;
    chain.eq = (col: string, val: unknown) => { filters[col] = val; return chain; };
    chain.maybeSingle = async () => {
      store.selectCalls += 1;
      const found = store.rows.find(r => Object.entries(filters).every(([k, v]) => (r as Record<string, unknown>)[k] === v));
      return { data: found ? { id: found.id, status: found.status, reference: found.reference } : null, error: null };
    };
    chain.insert = (payload: Row) => ({
      select: () => ({
        single: async () => {
          if (store.forcedInsertError) return { data: null, error: store.forcedInsertError };
          if (payload.idempotency_key && store.rows.some(r => r.idempotency_key === payload.idempotency_key)) {
            return { data: null, error: { code: "23505", message: 'duplicate key value violates unique constraint "transactions_idempotency_key_key"' } };
          }
          const row: Row = { ...payload, status: payload.status ?? "pending", reference: payload.reference ?? null };
          store.rows.push(row);
          return { data: { id: row.id, status: row.status, reference: row.reference }, error: null };
        },
      }),
    });
    return chain;
  };
  return { supabase: { from } };
});

import {
  findIdempotentReplay, insertIdempotentTransaction, describeIdempotentReplay, resolveIdempotencyKey,
} from "../../src/lib/idempotency";
import { NEW_DEVICE_CAP_DB_MESSAGE, NewDeviceCapExceededError } from "../../src/lib/deviceBinding";

beforeEach(() => { store.rows = []; store.forcedInsertError = null; store.selectCalls = 0; });

describe("describeIdempotentReplay: a retry reports the transaction's real state, never an assumed success", () => {
  const base = { transactionId: "t1", reference: "REF-1" };

  it("success -> 200, success: true", () => {
    const r = describeIdempotentReplay({ ...base, status: "success" }, "transfer");
    expect(r.statusCode).toBe(200);
    expect(r.body).toMatchObject({ success: true, status: "success", idempotentReplay: true, transactionId: "t1" });
  });

  it.each(["transfer", "purchase", "payment", "withdrawal", "deposit", "contribution"])("reversed (%s) -> 200, success: false, the real status, a new request is invited", (label) => {
    const r = describeIdempotentReplay({ ...base, status: "reversed" }, label);
    expect(r.statusCode).toBe(200);
    expect(r.body).toMatchObject({ success: false, status: "reversed", idempotentReplay: true, requiresRetry: true, transactionId: "t1", reference: "REF-1" });
    expect(r.body.message).toContain(label);
    expect(r.body.message).toMatch(/money was returned/);
  });

  it("all 14 call sites go through this helper and nothing builds its own 'already processed' answer", async () => {
    const fs = await import("node:fs"); const path = await import("node:path");
    const dir = path.join(__dirname, "..", "..", "src", "routes");
    const expected: Record<string, number> = { "groups.ts": 2, "utilities.ts": 6, "wallet.ts": 6 };
    let total = 0;
    for (const [file, n] of Object.entries(expected)) {
      const src = fs.readFileSync(path.join(dir, file), "utf8");
      expect((src.match(/describeIdempotentReplay\(/g) ?? []).length, file).toBe(n);
      // the one allowed literal: groups.ts paid-early-access, which records a request and moves no money
      expect((src.match(/idempotentReplay:\s*true/g) ?? []).length, file).toBe(file === "groups.ts" ? 1 : 0);
      expect(src, file).not.toMatch(/already processed/i);
      total += n;
    }
    expect(total).toBe(14);
    const others = fs.readdirSync(dir).filter(f => f.endsWith(".ts") && !(f in expected));
    for (const f of others) expect(fs.readFileSync(path.join(dir, f), "utf8"), f).not.toMatch(/describeIdempotentReplay\(/);
  });

  it("failed -> 200, success: false and requiresRetry (never a false 'already processed')", () => {
    const r = describeIdempotentReplay({ ...base, status: "failed" }, "transfer");
    expect(r.statusCode).toBe(200);
    expect(r.body.success).toBe(false);
    expect(r.body.requiresRetry).toBe(true);
  });

  it.each(["pending", "processing"])("%s -> 202, neither confirmed nor denied", (status) => {
    const r = describeIdempotentReplay({ ...base, status }, "withdrawal");
    expect(r.statusCode).toBe(202);
    expect(r.body.message).toMatch(/still processing/);
    expect(r.body.requiresRetry).toBeUndefined();
  });
});

describe("findIdempotentReplay", () => {
  it.each([undefined, null, ""])("a missing key (%s) never queries and is never a replay", async (key) => {
    expect(await findIdempotentReplay(key as string | null | undefined)).toBeNull();
    expect(store.selectCalls).toBe(0);
  });

  it("finds an existing transaction by key and reports its state", async () => {
    store.rows.push({ id: "t1", status: "success", reference: "REF-1", idempotency_key: "k1" });
    expect(await findIdempotentReplay("k1")).toEqual({ transactionId: "t1", status: "success", reference: "REF-1" });
    expect(await findIdempotentReplay("other")).toBeNull();
  });
});

describe("insertIdempotentTransaction", () => {
  it("a fresh key inserts and is not a replay", async () => {
    const r = await insertIdempotentTransaction({ id: "t1", reference: "R1", status: "pending", idempotency_key: "k1" });
    expect(r.isReplay).toBe(false);
    expect(store.rows).toHaveLength(1);
  });

  it("two identical requests: the loser of the race gets the winner's transaction as a replay and no second row is created", async () => {
    const first = await insertIdempotentTransaction({ id: "t1", reference: "R1", status: "pending", idempotency_key: "k1" });
    const second = await insertIdempotentTransaction({ id: "t2", reference: "R2", status: "pending", idempotency_key: "k1" });
    expect(first.isReplay).toBe(false);
    expect(second.isReplay).toBe(true);
    expect(second.transaction.transactionId).toBe("t1");
    expect(store.rows).toHaveLength(1);
  });

  it("a unique violation with no idempotency key is an error, not a silent replay", async () => {
    store.forcedInsertError = { code: "23505", message: "duplicate key" };
    await expect(insertIdempotentTransaction({ id: "t1", status: "pending" })).rejects.toThrow(/duplicate key/);
  });

  it("the new-device outflow cap trigger surfaces as its own error", async () => {
    store.forcedInsertError = { message: NEW_DEVICE_CAP_DB_MESSAGE };
    await expect(insertIdempotentTransaction({ id: "t1", status: "pending" })).rejects.toBeInstanceOf(NewDeviceCapExceededError);
  });

  it("any other database error is thrown, never swallowed", async () => {
    store.forcedInsertError = { code: "22P02", message: 'invalid input syntax for type bigint: "1.5"' };
    await expect(insertIdempotentTransaction({ id: "t1", status: "pending", idempotency_key: "k9" })).rejects.toThrow(/bigint/);
    expect(store.rows).toHaveLength(0);
  });
});

describe("resolveIdempotencyKey", () => {
  beforeEach(() => { vi.spyOn(console, "warn").mockImplementation(() => undefined); });

  it("namespaces a client key by the authenticated user", () => {
    expect(resolveIdempotencyKey({ clientKey: "abc", route: "wallet.transfer", userId: "u1" })).toBe("u1:abc");
  });

  it("the same user sending the same key gets the same effective key every time (retries still match)", () => {
    const a = resolveIdempotencyKey({ clientKey: "abc", route: "wallet.transfer", userId: "u1" });
    const b = resolveIdempotencyKey({ clientKey: "abc", route: "wallet.transfer", userId: "u1" });
    expect(a).toBe(b);
  });

  it("generates a distinct server key (prefixed srv-) when the client sent none", () => {
    const a = resolveIdempotencyKey({ clientKey: undefined, route: "wallet.transfer", userId: "u1" });
    const b = resolveIdempotencyKey({ clientKey: null, route: "wallet.transfer", userId: "u1" });
    const c = resolveIdempotencyKey({ clientKey: "", route: "wallet.transfer", userId: "u1" });
    expect(a).toMatch(/^srv-/);
    expect(new Set([a, b, c]).size).toBe(3);
  });

  it("a key that is not a string is treated as missing, never coerced (an object would otherwise collide across requests)", () => {
    const k = resolveIdempotencyKey({ clientKey: { evil: true } as unknown as string, route: "wallet.transfer", userId: "u1" });
    expect(k).toMatch(/^srv-/);
    const n = resolveIdempotencyKey({ clientKey: 12345 as unknown as string, route: "wallet.transfer", userId: "u1" });
    expect(n).toMatch(/^srv-/);
  });
});

// D3 (found in Step 1, fixed 2026-10-25): transactions.idempotency_key is UNIQUE across ALL users and a replay is
// looked up by key alone. Before the fix, user B sending a key user A already used was told A's transaction "was
// already processed" and shown its id and reference, and nothing happened for B.
describe("D3: one user's idempotency key can never collide with, or reveal, another user's transaction", () => {
  beforeEach(() => { vi.spyOn(console, "warn").mockImplementation(() => undefined); });

  it("two users sending the SAME client key get different effective keys", () => {
    const a = resolveIdempotencyKey({ clientKey: "same-key", route: "wallet.transfer", userId: "user-A" });
    const b = resolveIdempotencyKey({ clientKey: "same-key", route: "wallet.transfer", userId: "user-B" });
    expect(a).not.toBe(b);
  });

  it("a client key cannot be crafted to land in another user's namespace", () => {
    const a = resolveIdempotencyKey({ clientKey: "k1", route: "wallet.transfer", userId: "user-A" });
    const forged = resolveIdempotencyKey({ clientKey: "user-A:k1", route: "wallet.transfer", userId: "user-B" });
    expect(forged).not.toBe(a);
  });

  it("end to end: user B reusing user A's key gets NO replay of A's transaction and creates their own", async () => {
    const keyA = resolveIdempotencyKey({ clientKey: "shared", route: "wallet.transfer", userId: "user-A" });
    const keyB = resolveIdempotencyKey({ clientKey: "shared", route: "wallet.transfer", userId: "user-B" });

    const a = await insertIdempotentTransaction({ id: "tx-A", reference: "REF-A", status: "success", idempotency_key: keyA, initiated_by: "user-A" });
    expect(a.isReplay).toBe(false);

    expect(await findIdempotentReplay(keyB)).toBeNull(); // B is not told anything about A's transaction
    const b = await insertIdempotentTransaction({ id: "tx-B", reference: "REF-B", status: "pending", idempotency_key: keyB, initiated_by: "user-B" });
    expect(b.isReplay).toBe(false);
    expect(b.transaction.transactionId).toBe("tx-B");
    expect(store.rows).toHaveLength(2);
  });

  it("end to end: the SAME user retrying with the same key still gets their own transaction back as a replay", async () => {
    const key = resolveIdempotencyKey({ clientKey: "retry-me", route: "wallet.transfer", userId: "user-A" });
    await insertIdempotentTransaction({ id: "tx-1", reference: "REF-1", status: "success", idempotency_key: key, initiated_by: "user-A" });
    const retryKey = resolveIdempotencyKey({ clientKey: "retry-me", route: "wallet.transfer", userId: "user-A" });
    const replay = await findIdempotentReplay(retryKey);
    expect(replay).toMatchObject({ transactionId: "tx-1", status: "success" });
  });
});
