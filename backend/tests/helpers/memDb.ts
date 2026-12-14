// A tiny in-memory stand-in for the Supabase query builder, enough for the PIN / session-proof / phone-change tables. SIMULATED: it behaves like the real tables for the
// operations these routes use (select / insert / upsert / update, eq / neq / is / in filters, order, limit, maybeSingle / single) and nothing more.
export type Row = Record<string, unknown>;
export class MemDb {
  tables = new Map<string, Row[]>();
  /** unique(column-list) rules per table; insert/upsert-insert that breaks one answers { code: "23505" } like Postgres. */
  unique: Record<string, string[][]> = {};
  /** extra uniqueness predicate for partial unique indexes: return true if inserting `row` into `existing` would violate */
  partialUnique: Record<string, (existing: Row[], row: Row) => boolean> = {};
  rows(t: string): Row[] { if (!this.tables.has(t)) this.tables.set(t, []); return this.tables.get(t)!; }
  reset() { this.tables.clear(); this.rpcError = null; this.rpcCalls = []; }
  /** SIMULATED rpc: only public.aml_case_transition (migration 20261204100000), with the same outcomes and the same single-transaction effect (status and event together, or neither). */
  rpcError: { message: string; code?: string } | null = null; rpcCalls: { fn: string; args: Record<string, unknown> }[] = [];
  async rpc(fn: string, args: Record<string, unknown> = {}): Promise<{ data: unknown; error: { message: string; code?: string } | null }> {
    this.rpcCalls.push({ fn, args });
    if (this.rpcError) return { data: null, error: this.rpcError };
    if (fn !== "aml_case_transition") return { data: null, error: null };
    const { p_case_id, p_expected_status, p_new_status, p_actor, p_reason, p_assign_to } = args as Record<string, string | null | undefined>;
    if (!p_actor || !p_reason || p_reason.trim().length === 0) return { data: { outcome: "actor_and_reason_required" }, error: null };
    const c = this.rows("aml_cases").find(r => r.id === p_case_id); if (!c) return { data: { outcome: "not_found" }, error: null };
    if (c.case_status !== p_expected_status) return { data: { outcome: "stale", status: c.case_status }, error: null };
    if (!["open", "investigating", "escalated"].includes(String(c.case_status))) return { data: { outcome: "already_decided", status: c.case_status }, error: null };
    if (!["investigating", "escalated", "cleared", "closed"].includes(String(p_new_status))) return { data: { outcome: "invalid_status" }, error: null };
    const type = p_assign_to ? "assigned" : "resolution";
    if (type === "resolution" && p_new_status === c.case_status) return { data: { outcome: "no_change" }, error: null };
    const id = crypto.randomUUID(); const from = c.case_status;
    c.case_status = p_new_status; if (p_assign_to) c.assigned_to = p_assign_to; c.updated_at = new Date().toISOString();
    this.rows("aml_case_events").push({ id, case_id: c.id, event_type: type, actor_id: p_actor, from_status: from, to_status: p_new_status, reason: p_reason, payload: p_assign_to ? { assigned_to: p_assign_to } : {} });
    return { data: { outcome: "recorded", event_id: id, status: p_new_status }, error: null };
  }

  from(table: string) {
    const db = this;
    type Op = "select" | "insert" | "update" | "upsert" | "delete";
    let op: Op = "select"; let payload: Row = {}; let conflict: string | undefined;
    const filters: ((r: Row) => boolean)[] = []; let order: { col: string; asc: boolean } | null = null; let lim: number | null = null; let wantRows = false;
    const run = () => {
      const all = db.rows(table);
      if (op === "insert" || op === "upsert") {
        const row = { ...payload };
        if (op === "upsert" && conflict) {
          const hit = all.find(r => r[conflict!] === row[conflict!]);
          if (hit) { Object.assign(hit, row); return { data: wantRows ? [hit] : null, error: null }; }
        }
        for (const cols of db.unique[table] ?? []) if (all.some(r => cols.every(c => r[c] === row[c]))) return { data: null, error: { code: "23505", message: "duplicate key" } };
        if (db.partialUnique[table]?.(all, row)) return { data: null, error: { code: "23505", message: "duplicate key (partial)" } };
        if (row.id === undefined && table === "phone_change_requests") row.id = crypto.randomUUID();
        if (table === "phone_change_requests") { row.status ??= "pending"; row.attempts ??= 0; }
        row.created_at ??= new Date().toISOString();
        all.push(row); return { data: wantRows ? [row] : null, error: null };
      }
      let rows = all.filter(r => filters.every(f => f(r)));
      if (op === "update") { rows.forEach(r => Object.assign(r, payload)); return { data: wantRows ? rows : null, error: null }; }
      if (op === "delete") { db.tables.set(table, all.filter(r => !rows.includes(r))); return { data: null, error: null }; }
      if (order) rows = [...rows].sort((a, b) => (String(a[order!.col] ?? "") < String(b[order!.col] ?? "") ? -1 : 1) * (order!.asc ? 1 : -1));
      if (lim !== null) rows = rows.slice(0, lim);
      return { data: rows.map(r => ({ ...r })), error: null };
    };
    const b: Record<string, unknown> = {};
    b.select = () => { wantRows = true; return b; };
    b.insert = (p: Row) => { op = "insert"; payload = p; return b; };
    b.update = (p: Row) => { op = "update"; payload = p; return b; };
    b.upsert = (p: Row, o?: { onConflict?: string }) => { op = "upsert"; payload = p; conflict = o?.onConflict; return b; };
    b.delete = () => { op = "delete"; return b; };
    b.eq = (c: string, v: unknown) => { const [col, key] = c.split("->>"); filters.push(key ? r => String((r[col] as Row | undefined)?.[key]) === String(v) : r => r[c] === v); return b; };
    b.neq = (c: string, v: unknown) => { filters.push(r => r[c] !== v); return b; };
    b.is = (c: string, v: unknown) => { filters.push(r => (r[c] ?? null) === v); return b; };
    b.gte = (c: string, v: unknown) => { filters.push(r => r[c] !== undefined && r[c] !== null && String(r[c]) >= String(v)); return b; };      // ISO timestamps compare as strings
    b.lt = (c: string, v: unknown) => { filters.push(r => Number(r[c]) < Number(v)); return b; };
    b.gt = (c: string, v: unknown) => { filters.push(r => (typeof v === "string" && Number.isNaN(Number(v)) ? typeof r[c] === "string" && (r[c] as string) > v : Number(r[c]) > Number(v))); return b; };   // timestamps compare as ISO text
    b.not = (c: string, op: string, v: unknown) => { if (op !== "is") throw new Error("memDb.not supports only is"); filters.push(r => (r[c] ?? null) !== v); return b; };
    b.in = (c: string, vs: unknown[]) => { filters.push(r => vs.includes(r[c])); return b; };
    b.order = (col: string, o?: { ascending?: boolean }) => { order = { col, asc: o?.ascending !== false }; return b; };
    b.limit = (n: number) => { lim = n; return b; };
    const one = async () => { const r = run(); return { data: Array.isArray(r.data) ? (r.data[0] ?? null) : r.data, error: r.error }; };
    b.maybeSingle = one; b.single = one;
    b.then = (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => Promise.resolve(run()).then(res, rej);
    return b;
  }
}

/** An unsigned JWT-shaped token carrying a session_id, as decodeSupabaseSessionId reads it. */
export function fakeToken(sessionId: string): string {
  const seg = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
  return `${seg({ alg: "none" })}.${seg({ session_id: sessionId })}.sig`;
}
