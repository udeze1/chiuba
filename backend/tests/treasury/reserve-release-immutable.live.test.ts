import { describe, it, expect, vi } from "vitest";
import { execFileSync } from "node:child_process";
import path from "node:path";
import os from "node:os";
import { randomUUID } from "node:crypto";
import { lockSettlementReserve, releaseSettlementReserve, ensureTreasuryAccounts } from "../../src/lib/treasury";
import { testDb } from "../helpers/targetDb";

// OW-82 (Day 14): a settlement-reserve release is IMMUTABLE evidence. The REAL writers (lockSettlementReserve / releaseSettlementReserve in src/lib/treasury.ts) run through the real backend client as service_role against a local
// disposable database. NOT Chiuba-dev. Before the fix a second release overwrote the original reason and time (Day 12 evidence: day12_d12_g4b_case7_first_rerun_FAILED_second_release_overwrites.log); this file proves it no longer can.
const LOCAL = /^http:\/\/127\.0\.0\.1/.test(process.env.SUPABASE_URL ?? "");
const d = describe.skipIf(!LOCAL);
const PSQL = path.join(os.homedir(), "chiuba-tools", "pgsql", "bin", "psql.exe");
const sql = (q: string): string => execFileSync(PSQL, ["-h", "127.0.0.1", "-p", "5432", "-U", "postgres", "-d", testDb(), "-At", "-v", "ON_ERROR_STOP=1", "-c", q], { encoding: "utf8" }).replace(/\r/g, "").trim();
const row = (id: string) => sql(`select locked||'|'||coalesce(release_reason,'')||'|'||coalesce(released_at::text,'')||'|'||amount from settlement_reserves where id='${id}'`);
const lockedTotal = () => Number(sql("select coalesce(sum(amount),0) from settlement_reserves where locked and (expires_at is null or expires_at > now())"));
const events = () => Number(sql("select count(*) from liquidity_events"));
const counters = () => sql("select coalesce(string_agg(account_type||':'||balance, ',' order by account_type),'') from treasury_accounts");

d("OW-82: settlement reserve release is immutable (real writers, disposable database)", () => {
  it("1 FIRST RELEASE succeeds: it reports true, unlocks the reserve and records the reason and time", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await ensureTreasuryAccounts();
    const id = await lockSettlementReserve({ purpose: "withdrawal_pending", amount: 700, expiresAt: new Date(Date.now() + 3600_000).toISOString() }) as string; expect(id).toBeTruthy();
    expect(row(id)).toMatch(/^true\|\|\|700$/);
    const before = lockedTotal();
    expect(await releaseSettlementReserve(id, "withdrawal_completed")).toBe(true);
    expect(row(id)).toMatch(/^false\|withdrawal_completed\|.+\|700$/);
    expect(before - lockedTotal(), "the released reserve leaves the locked total once").toBe(700);
  });

  it("2 SECOND RELEASE is refused: it reports false and the ORIGINAL reason and time are unchanged, byte for byte; the locked total and the treasury are unchanged; no event is written", async () => {
    const id = await lockSettlementReserve({ purpose: "withdrawal_pending", amount: 500, expiresAt: new Date(Date.now() + 3600_000).toISOString() }) as string;
    await releaseSettlementReserve(id, "provider_transfer_failed");
    const original = row(id); const total = lockedTotal(); const ev = events(); const ctr = counters();
    expect(await releaseSettlementReserve(id, "withdrawal_completed"), "a different later reason").toBe(false);
    expect(await releaseSettlementReserve(id, "provider_transfer_failed"), "the same reason again").toBe(false);
    expect(row(id), "reason, time, amount and lock state are exactly as the first release left them").toBe(original);
    expect(lockedTotal()).toBe(total); expect(events(), "no treasury event is written by a refused release").toBe(ev); expect(counters(), "no treasury balance moves").toBe(ctr);
  });

  it("3 CONCURRENT releases (four at once): exactly one wins, the stored reason is the winner's and never changes afterwards", async () => {
    const id = await lockSettlementReserve({ purpose: "withdrawal_pending", amount: 300, expiresAt: new Date(Date.now() + 3600_000).toISOString() }) as string;
    const reasons = ["r_a", "r_b", "r_c", "r_d"];
    const results = await Promise.all(reasons.map(r => releaseSettlementReserve(id, r)));
    expect(results.filter(Boolean)).toHaveLength(1);
    const winner = reasons[results.indexOf(true)]; const stored = row(id);
    expect(stored.split("|")[1]).toBe(winner);
    await releaseSettlementReserve(id, "r_late"); expect(row(id)).toBe(stored);
  });

  it("4 UNKNOWN reserve: reports false, does not throw, creates nothing", async () => {
    const before = Number(sql("select count(*) from settlement_reserves"));
    await expect(releaseSettlementReserve(randomUUID(), "x")).resolves.toBe(false);
    expect(Number(sql("select count(*) from settlement_reserves"))).toBe(before);
  });

  it("5 EXISTING VALID BEHAVIOUR intact: a reserve that is still locked is released with each real caller's reason, other reserves stay locked and counted, and a new lock after a release works", async () => {
    const a = await lockSettlementReserve({ purpose: "withdrawal_pending", amount: 111, expiresAt: new Date(Date.now() + 3600_000).toISOString() }) as string;
    const b = await lockSettlementReserve({ purpose: "withdrawal_pending", amount: 222, expiresAt: new Date(Date.now() + 3600_000).toISOString() }) as string;
    const t0 = lockedTotal();
    expect(await releaseSettlementReserve(a, "ledger_debit_failed")).toBe(true);
    expect(t0 - lockedTotal()).toBe(111); expect(row(b)).toMatch(/^true\|\|\|222$/);
    const c = await lockSettlementReserve({ purpose: "withdrawal_pending", amount: 333, expiresAt: new Date(Date.now() + 3600_000).toISOString() }) as string;
    expect(row(c)).toMatch(/^true\|\|\|333$/);
    expect(await releaseSettlementReserve(b, "release_not_claimed")).toBe(true); expect(await releaseSettlementReserve(c, "interrupted_before_debit")).toBe(true);
  });
});
