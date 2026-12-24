import { describe, it, expect, beforeAll } from "vitest";
import os from "node:os";
import path from "node:path";
import fs from "node:fs";
import { execFile, execFileSync } from "node:child_process";

// Onboarding Stage F4 on a REAL local PostgreSQL: the shared rate-limit function is atomic under truly parallel sessions (these stand in for several backend instances),
// starts a new window when one ends, and is closed to the API roles. Local engine ONLY (127.0.0.1:54350), throwaway database.
const BIN = path.join(os.homedir(), "chiuba-tools", "pgsql", "bin"); const EXE = process.platform === "win32" ? ".exe" : "";
const PSQL = path.join(BIN, "psql" + EXE); const DB = "rl_test";
const BASE = ["-h", "127.0.0.1", "-p", "54350", "-U", "postgres", "-X", "-q", "-A", "-t", "-v", "ON_ERROR_STOP=1"];
const run = (sql: string, db = DB) => execFileSync(PSQL, [...BASE, "-d", db, "-c", sql], { encoding: "utf8" }).trim();
const session = (sql: string) => new Promise<{ ok: boolean; out: string; err: string }>(res => execFile(PSQL, [...BASE, "-d", DB, "-c", sql], (e, o, se) => res({ ok: !e, out: String(o).trim(), err: String(se) })));
const hit = (b: string, ms = 600000) => `set role service_role; select total_hits from public.rate_limit_hit('${b}', ${ms})`;
const last = (s: string) => s.split("\n").map(l => l.trim()).filter(l => /^\d+$/.test(l)).pop();

beforeAll(() => {
  const exists = execFileSync(PSQL, [...BASE, "-d", "postgres", "-c", `select count(*) from pg_database where datname='${DB}'`], { encoding: "utf8" }).trim();
  if (exists === "0") execFileSync(PSQL, [...BASE, "-d", "postgres", "-c", `create database ${DB}`]);
  execFileSync(PSQL, [...BASE, "-d", DB, "-f", path.join(__dirname, "..", "..", "supabase", "migrations", "20261107110000_shared_rate_limits.sql")]);
  run("grant usage on schema public to service_role, anon, authenticated; delete from public.rate_limit_counters");
}, 120_000);

describe("rate_limit_hit on a real engine", () => {
  it("24 parallel sessions hitting one bucket are each counted exactly once (counts 1..24, no duplicates, no lost update)", async () => {
    const rs = await Promise.all(Array.from({ length: 24 }, () => session(hit("race"))));
    expect(rs.every(r => r.ok)).toBe(true);
    const counts = rs.map(r => Number(last(r.out))).sort((a, b) => a - b);
    expect(counts).toEqual(Array.from({ length: 24 }, (_, i) => i + 1));
    expect(run("select hits from public.rate_limit_counters where bucket='race'")).toBe("24");
  }, 120_000);

  it("persists across connections (a backend restart reconnects and sees the same count)", async () => {
    await session(hit("persist")); await session(hit("persist"));
    expect(last((await session(hit("persist"))).out)).toBe("3");
  });

  it("a finished window starts a new one", async () => {
    await session(hit("win", 1000)); await session(hit("win", 1000));
    await new Promise(r => setTimeout(r, 1300));
    expect(last((await session(hit("win", 1000))).out)).toBe("1");
  });

  it("independent buckets do not interfere", async () => {
    const [a, b] = await Promise.all([session(hit("bucket-a")), session(hit("bucket-b"))]);
    expect(last(a.out)).toBe("1"); expect(last(b.out)).toBe("1");
  });

  it("the API roles cannot call it or read the table; only the backend role can", async () => {
    for (const role of ["anon", "authenticated"]) {
      const r = await session(`set role ${role}; select * from public.rate_limit_hit('x', 1000)`); expect(r.ok, role).toBe(false); expect(r.err).toMatch(/permission denied/);
      const t = await session(`set role ${role}; select * from public.rate_limit_counters`); expect(t.ok, role).toBe(false);
    }
  });

  it("refuses an empty bucket or a non-positive window", async () => {
    expect((await session("set role service_role; select * from public.rate_limit_hit('', 1000)")).ok).toBe(false);
    expect((await session("set role service_role; select * from public.rate_limit_hit('x', 0)")).ok).toBe(false);
  });

  it("reset clears a bucket", async () => {
    await session(hit("rst")); await session("set role service_role; select public.rate_limit_reset('rst')");
    expect(run("select count(*) from public.rate_limit_counters where bucket='rst'")).toBe("0");
  });
});
