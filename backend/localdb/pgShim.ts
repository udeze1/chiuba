import { spawnSync } from "node:child_process";
import os from "node:os";
import path from "node:path";

// A minimal Supabase-client look-alike that talks to the DISPOSABLE local database s3_verify (127.0.0.1:54350) through the psql command line (the repository has no
// PostgreSQL driver and none was installed). It exists so the REAL application modules (attributionAuthority, failureAttribution, obligationClassification, postPayoutPerformance ...)
// can be run against the REAL engine, with its real constraints and triggers, in the local-database verification. It is NOT the production client and is not used anywhere else.
// Hard guard: it refuses to run unless the connected database identifies itself as s3_verify on 127.0.0.1:54350, checked on first use. No credentials are used (loopback trust).

const HOST = "127.0.0.1", PORT = "54350", DB = "s3_verify";
const PSQL = path.join(os.homedir(), "chiuba-tools", "pgsql", "bin", process.platform === "win32" ? "psql.exe" : "psql");
let verified = false;
export type PgResult = { data: any; error: { code?: string; message: string } | null };

function run(sql: string): { ok: boolean; out: string; code?: string; message?: string } {
  const r = spawnSync(PSQL, ["-h", HOST, "-p", PORT, "-U", "postgres", "-d", DB, "-X", "-A", "-t", "-q", "-v", "VERBOSITY=verbose", "-c", sql], { encoding: "utf8", env: { ...process.env, PGCONNECT_TIMEOUT: "10" }, maxBuffer: 64 * 1024 * 1024 });
  if (r.status === 0) return { ok: true, out: r.stdout.trim() };
  const m = /ERROR:\s+([0-9A-Z]{5}):\s+(.*)/.exec(r.stderr ?? "");
  return { ok: false, out: "", code: m?.[1], message: (m?.[2] ?? r.stderr ?? "psql failed").split("\n")[0] };
}
function verifyTarget() {
  if (verified) return;
  if (process.env.VFD_MOCK_MODE !== "true") throw new Error("localdb shim: VFD_MOCK_MODE must be true");
  const r = run("select current_database() || '@' || host(inet_server_addr()) || ':' || inet_server_port()");
  if (!r.ok || r.out !== `${DB}@${HOST}:${PORT}`) throw new Error(`localdb shim REFUSES: target is '${r.out || r.message}', expected ${DB}@${HOST}:${PORT}`);
  verified = true;
}
const ident = (s: string) => { if (!/^[a-z_][a-z0-9_]*$/i.test(s)) throw new Error("bad identifier " + s); return `"${s}"`; };
export function lit(v: unknown): string {
  if (v === null || v === undefined) return "NULL";
  if (typeof v === "number" || typeof v === "bigint") return String(v);
  if (typeof v === "boolean") return v ? "TRUE" : "FALSE";
  if (typeof v === "object") return `'${JSON.stringify(v).replace(/'/g, "''")}'::jsonb`;
  return `'${String(v).replace(/'/g, "''")}'`;
}
const cols = (s?: string) => (!s || s.trim() === "*" ? "*" : s.split(",").map(c => { const t = c.trim(); if (!/^[a-z_][a-z0-9_]*$/i.test(t)) throw new Error("shim supports plain column lists only: " + t); return ident(t); }).join(", "));

class Query implements PromiseLike<PgResult> {
  private kind: "select" | "insert" = "select"; private conflict: string[] | null = null; private columns = "*"; private where: string[] = []; private orders: string[] = []; private lim?: number; private off = 0; private rows: Record<string, unknown>[] = []; private single = false; private returning = false;
  constructor(private table: string) {}
  select(c?: string) { if (this.kind === "insert") { this.returning = true; return this; } this.columns = cols(c); return this; }
  insert(rowOrRows: Record<string, unknown> | Record<string, unknown>[]) { this.kind = "insert"; this.rows = Array.isArray(rowOrRows) ? rowOrRows : [rowOrRows]; return this; }
  upsert(rowOrRows: Record<string, unknown> | Record<string, unknown>[], opts?: { onConflict?: string; ignoreDuplicates?: boolean }) { this.insert(rowOrRows); this.conflict = (opts?.onConflict ?? "id").split(",").map(x => x.trim()); if (opts?.ignoreDuplicates) this.conflict.push("__ignore__"); return this; }
  eq(k: string, v: unknown) { this.where.push(v === null ? `${ident(k)} IS NULL` : `${ident(k)} = ${lit(v)}`); return this; }
  neq(k: string, v: unknown) { this.where.push(`${ident(k)} <> ${lit(v)}`); return this; }
  gt(k: string, v: unknown) { this.where.push(`${ident(k)} > ${lit(v)}`); return this; }
  gte(k: string, v: unknown) { this.where.push(`${ident(k)} >= ${lit(v)}`); return this; }
  lt(k: string, v: unknown) { this.where.push(`${ident(k)} < ${lit(v)}`); return this; }
  lte(k: string, v: unknown) { this.where.push(`${ident(k)} <= ${lit(v)}`); return this; }
  in(k: string, arr: unknown[]) { this.where.push(arr.length ? `${ident(k)} IN (${arr.map(lit).join(",")})` : "FALSE"); return this; }
  contains(k: string, v: unknown) { this.where.push(`${ident(k)} @> ${lit(v)}`); return this; }
  order(k: string, o?: { ascending?: boolean }) { this.orders.push(`${ident(k)} ${o?.ascending === false ? "DESC" : "ASC"}`); return this; }
  limit(n: number) { this.lim = n; return this; }
  range(a: number, b: number) { this.off = a; this.lim = b - a + 1; return this; }
  maybeSingle() { this.single = true; return this; }
  then<R1 = PgResult, R2 = never>(ok?: ((v: PgResult) => R1 | PromiseLike<R1>) | null, bad?: ((e: unknown) => R2 | PromiseLike<R2>) | null): PromiseLike<R1 | R2> { return Promise.resolve().then(() => this.exec()).then(ok, bad); }
  private exec(): PgResult {
    verifyTarget();
    const t = `public.${ident(this.table)}`;
    let sql: string;
    if (this.kind === "insert") {
      const keys = [...new Set(this.rows.flatMap(r => Object.keys(r)))];
      const values = this.rows.map(r => `(${keys.map(k => lit(r[k])).join(", ")})`).join(", ");
      const ignore = this.conflict?.includes("__ignore__"); const target = (this.conflict ?? []).filter(c => c !== "__ignore__");
      const onConflict = !target.length ? "" : ignore ? ` ON CONFLICT (${target.map(ident).join(", ")}) DO NOTHING` : ` ON CONFLICT (${target.map(ident).join(", ")}) DO UPDATE SET ${keys.filter(k => !target.includes(k)).map(k => `${ident(k)} = EXCLUDED.${ident(k)}`).join(", ")}`;
      sql = `WITH ins AS (INSERT INTO ${t} (${keys.map(ident).join(", ")}) VALUES ${values}${onConflict} RETURNING *) SELECT coalesce(json_agg(ins), '[]'::json) FROM ins`;
    } else {
      sql = `SELECT coalesce(json_agg(q), '[]'::json) FROM (SELECT ${this.columns} FROM ${t}${this.where.length ? " WHERE " + this.where.join(" AND ") : ""}${this.orders.length ? " ORDER BY " + this.orders.join(", ") : ""}${this.lim !== undefined ? ` LIMIT ${this.lim}` : ""}${this.off ? ` OFFSET ${this.off}` : ""}) q`;
    }
    const r = run(sql);
    if (!r.ok) return { data: null, error: { code: r.code, message: r.message ?? "error" } };
    const arr = JSON.parse(r.out || "[]") as unknown[];
    if (this.kind === "insert" && !this.returning) return { data: null, error: null };
    return { data: this.single ? (arr[0] ?? null) : arr, error: null };
  }
}
export const pgShim = { from: (table: string) => new Query(table), rpc: async () => ({ data: null, error: { message: "rpc is not supported by the local shim" } }) };
/** Runs raw SQL on the disposable database (used by tests to seed fixtures and to read state back). Same target guard. */
export function sql(statement: string): { ok: boolean; out: string; code?: string; message?: string } { verifyTarget(); return run(statement); }
