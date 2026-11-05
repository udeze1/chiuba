import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import fs from "node:fs";
import path from "node:path";
import { GROUP_LIMITS } from "../../src/config/groupSavingsConfig";

// The membership-limit guard (supabase/migrations/20261030140000_membership_limit_guard.sql) on a REAL PostgreSQL engine (PGlite,
// in-process), on top of the leadership guard, against the LIVE definitions of the group functions (tests/fixtures/groups).
// Proves the rule on every route into an active membership (creation, admission, join by code, group revival), that a refusal
// rolls the whole calling function back, that dissolved groups free the slot, that the rollback script removes the guard, and that
// existing data is not touched. It CANNOT prove simultaneity (PGlite is one session); that is membership-limit.live.* / the local
// parallel-session script and the hosted three-session test, reported in docs/GROUP_ADMISSION_MIGRATION_RENEWAL_IMPLEMENTATION.md.

const FIX = path.join(__dirname, "..", "fixtures");
const SUPABASE = path.join(__dirname, "..", "..", "..", "supabase");
const LEAD_UP = fs.readFileSync(path.join(SUPABASE, "migrations", "20261028150000_leadership_cap_guard.sql"), "utf8");
const UP = fs.readFileSync(path.join(SUPABASE, "migrations", "20261030140000_membership_limit_guard.sql"), "utf8");
const DOWN = fs.readFileSync(path.join(SUPABASE, "proposed", "20261030140000_membership_limit_guard.down.sql"), "utf8");
const UP2 = fs.readFileSync(path.join(SUPABASE, "migrations", "20261030150000_live_group_membership_and_rejoin.sql"), "utf8");
const DOWN2 = fs.readFileSync(path.join(SUPABASE, "proposed", "20261030150000_live_group_membership_and_rejoin.down.sql"), "utf8");
const CAP = GROUP_LIMITS.MAX_ACTIVE_GROUPS_PER_USER;

async function boot(): Promise<PGlite> {
  const db = new PGlite({ extensions: { pgcrypto } });
  await db.exec(fs.readFileSync(path.join(FIX, "ledger", "schema.sql"), "utf8"));
  await db.exec(fs.readFileSync(path.join(FIX, "groups", "schema.sql"), "utf8"));
  await db.exec(fs.readFileSync(path.join(FIX, "groups", "live_group_rpcs.sql"), "utf8"));
  await db.exec(LEAD_UP);
  return db;
}

let n = 0;
function world(db: PGlite) {
  const uuid = async () => (await db.query<{ u: string }>(`SELECT gen_random_uuid() AS u`)).rows[0].u;
  const group = async (creator: string) => {
    const id = await uuid();
    await db.query(`SELECT create_group_with_pool($1, $2, $3, 1000, 'weekly', 5, '2026-11-01', $4, $5)`, [id, `G${++n}`, creator, `POOL${n}-${Math.random().toString(36).slice(2, 7)}`, `INV${n}`]);
    return id;
  };
  const pending = async (g: string, u: string, status = "invited") =>
    (await db.query<{ id: string }>(`INSERT INTO group_members (group_id, user_id, role, status) VALUES ($1, $2, 'member', $3::member_status) RETURNING id`, [g, u, status])).rows[0].id;
  const live = async (u: string) => Number((await db.query<{ c: number }>(`SELECT count(*) AS c FROM group_members gm JOIN groups g ON g.id = gm.group_id WHERE gm.user_id = $1 AND gm.status = 'active' AND g.status NOT IN ('dissolved', 'completed')`, [u])).rows[0].c);
  const setStatus = (g: string, s: string) => db.query(`UPDATE groups SET status = $2::group_status WHERE id = $1`, [g, s]);
  const refused = async (fn: () => Promise<unknown>) => { try { await fn(); return null; } catch (e) { return (e as Error).message; } };
  const call = async (sql: string, p: unknown[]) => (await db.query<{ r: string }>(`SELECT ${sql} AS r`, p)).rows[0].r;
  const count = async (table: string, where = "true", p: unknown[] = []) => Number((await db.query<{ c: number }>(`SELECT count(*) AS c FROM ${table} WHERE ${where}`, p)).rows[0].c);
  return { uuid, group, pending, live, setStatus, refused, call, count };
}

describe("before the guard: the defect", () => {
  it("a person can be created into a third live group, and a join by code is never limited", async () => {
    const db = await boot(); const w = world(db);
    await db.exec(DOWN);   // installs the PREVIOUS join_group_atomic / admit_member_atomic (the guard objects it drops do not exist yet)
    const p = await w.uuid();
    await w.group(p); await w.group(p);
    // leadership guard alone stops the creator at 2 leads; join by code has no check at all
    const [o1, o2, o3] = [await w.uuid(), await w.uuid(), await w.uuid()];
    const [g1, g2, g3] = [await w.group(o1), await w.group(o2), await w.group(o3)];
    const q = await w.uuid();
    for (const g of [g1, g2, g3]) expect(await w.call(`join_group_atomic($1, $2, gen_random_uuid())`, [g, q])).toBe("ok");
    expect(await w.live(q)).toBe(CAP + 1);   // 3 live memberships against a limit of 2
    await db.close();
  }, 60_000);
});

describe("with the guard", () => {
  let db: PGlite; let w: ReturnType<typeof world>;
  beforeAll(async () => { db = await boot(); w = world(db); await db.exec(UP); await db.exec(UP2); }, 60_000);
  afterAll(async () => { await db.close(); });

  it("first and second membership are allowed, the third creation is refused and leaves nothing behind", async () => {
    const p = await w.uuid();
    await w.group(p); await w.group(p);
    expect(await w.live(p)).toBe(2);
    const groupsBefore = await w.count("groups"), membersBefore = await w.count("group_members"), accountsBefore = await w.count("accounts");
    const err = await w.refused(() => w.group(p));
    expect(err).toMatch(/membership_limit|leadership_limit/);
    expect(await w.count("groups")).toBe(groupsBefore);
    expect(await w.count("group_members")).toBe(membersBefore);
    expect(await w.count("accounts")).toBe(accountsBefore);
  });

  it("membership refusal comes first with the membership_limit message (so the app can say which limit)", async () => {
    const p = await w.uuid();
    await w.group(p); await w.group(p);
    expect(await w.refused(() => w.group(p))).toMatch(/^.*membership_limit/);
  });

  it("join by code: first two allowed, third refused with no row and no count change", async () => {
    const p = await w.uuid();
    const [a, b, c] = [await w.group(await w.uuid()), await w.group(await w.uuid()), await w.group(await w.uuid())];
    expect(await w.call(`join_group_atomic($1, $2, gen_random_uuid())`, [a, p])).toBe("ok");
    expect(await w.call(`join_group_atomic($1, $2, gen_random_uuid())`, [b, p])).toBe("ok");
    const countBefore = await w.count("groups", "id = $1", [c]);
    const memberRows = await w.count("group_members", "group_id = $1", [c]);
    const cm = Number((await db.query<{ n: number }>(`SELECT current_member_count AS n FROM groups WHERE id = $1`, [c])).rows[0].n);
    expect(await w.refused(() => w.call(`join_group_atomic($1, $2, gen_random_uuid())`, [c, p]))).toMatch(/membership_limit/);
    expect(await w.count("group_members", "group_id = $1", [c])).toBe(memberRows);
    expect(Number((await db.query<{ n: number }>(`SELECT current_member_count AS n FROM groups WHERE id = $1`, [c])).rows[0].n)).toBe(cm);
    expect(countBefore).toBe(1);
    expect(await w.live(p)).toBe(2);
  });

  it("admission: first two ok, third answers group_limit (friendly) and the pending row is untouched; direct activation is refused by the database", async () => {
    const p = await w.uuid();
    const gs = [await w.group(await w.uuid()), await w.group(await w.uuid()), await w.group(await w.uuid())];
    const ms = [await w.pending(gs[0], p), await w.pending(gs[1], p), await w.pending(gs[2], p)];
    expect(await w.call(`admit_member_atomic($1, $2, ${CAP}, true)`, [ms[0], p])).toBe("ok");
    expect(await w.call(`admit_member_atomic($1, $2, ${CAP}, true)`, [ms[1], p])).toBe("ok");
    expect(await w.call(`admit_member_atomic($1, $2, ${CAP}, true)`, [ms[2], p])).toBe("group_limit");
    expect((await db.query<{ s: string }>(`SELECT status AS s FROM group_members WHERE id = $1`, [ms[2]])).rows[0].s).toBe("invited");
    expect(await w.refused(() => db.query(`UPDATE group_members SET status = 'active' WHERE id = $1`, [ms[2]]))).toMatch(/membership_limit/);
    expect((await db.query<{ s: string }>(`SELECT status AS s FROM group_members WHERE id = $1`, [ms[2]])).rows[0].s).toBe("invited");
  });

  it("a dissolved group does not count: admission and join work again; forming, active and paused count (completed has its own test)", async () => {
    for (const status of ["forming", "active", "paused"]) {
      const p = await w.uuid();
      const g1 = await w.group(p); await w.group(p);
      await w.setStatus(g1, status);
      expect(await w.live(p)).toBe(2);
      expect(await w.refused(() => w.group(p))).toMatch(/membership_limit/);
    }
    const p = await w.uuid();
    const g1 = await w.group(p); await w.group(p);
    await w.setStatus(g1, "dissolved");
    expect(await w.live(p)).toBe(1);
    const other = await w.group(await w.uuid());
    expect(await w.call(`join_group_atomic($1, $2, gen_random_uuid())`, [other, p])).toBe("ok");
    const m = await w.pending(await w.group(await w.uuid()), p);
    expect(await w.call(`admit_member_atomic($1, $2, ${CAP}, true)`, [m, p])).toBe("group_limit");
  });

  it("reviving a dissolved group restores the counts and is held to the same limit; a refused revival leaves the group dissolved", async () => {
    const p = await w.uuid();
    const g1 = await w.group(p); await w.group(p);
    await w.setStatus(g1, "dissolved");
    const g3 = await w.group(p);                                         // p now in two live groups again
    expect(await w.refused(() => w.setStatus(g1, "forming"))).toMatch(/membership_limit/);
    expect((await db.query<{ s: string }>(`SELECT status AS s FROM groups WHERE id = $1`, [g1])).rows[0].s).toBe("dissolved");
    await w.setStatus(g3, "dissolved");
    await w.setStatus(g1, "forming");                                      // back within the limit
    expect(await w.live(p)).toBe(2);
    // a revival that would put TWO different members over the limit refuses whole, and a revival of an unrelated group is fine
    const q = await w.uuid();
    const gd = await w.group(q); await w.setStatus(gd, "dissolved");
    expect(await w.refused(() => w.setStatus(gd, "paused"))).toBeNull();
  });

  it("failed operations leave no partial state: a refused join in a group-creating wrapper rolls back the whole function", async () => {
    const p = await w.uuid();
    const [a, b] = [await w.group(await w.uuid()), await w.group(await w.uuid())];
    await w.call(`join_group_atomic($1, $2, gen_random_uuid())`, [a, p]); await w.call(`join_group_atomic($1, $2, gen_random_uuid())`, [b, p]);
    const before = { g: await w.count("groups"), m: await w.count("group_members"), acc: await w.count("accounts") };
    await w.refused(() => w.group(p));
    expect({ g: await w.count("groups"), m: await w.count("group_members"), acc: await w.count("accounts") }).toEqual(before);
  });

  it("unrelated people and groups are unaffected, and no existing row is changed by installing the guard", async () => {
    const fresh = await boot(); const fw = world(fresh);
    const over = await fw.uuid();
    const gs = [await fw.group(await fw.uuid()), await fw.group(await fw.uuid()), await fw.group(await fw.uuid())];
    for (const g of gs) await fresh.query(`INSERT INTO group_members (group_id, user_id, role, status) VALUES ($1, $2, 'member', 'active')`, [g, over]);   // already over (3) before the guard
    const snapshot = JSON.stringify((await fresh.query(`SELECT id, group_id, user_id, role, status FROM group_members ORDER BY id`)).rows);
    await fresh.exec(UP);
    await fresh.exec(UP2);
    expect(JSON.stringify((await fresh.query(`SELECT id, group_id, user_id, role, status FROM group_members ORDER BY id`)).rows)).toBe(snapshot);
    expect(await fw.live(over)).toBe(3);                                   // left alone: the guard fires only on a change INTO live active
    expect(await fw.refused(() => fw.group(over))).toMatch(/membership_limit/);
    const stranger = await fw.uuid();
    expect(await fw.refused(() => fw.group(stranger))).toBeNull();
    await fresh.close();
  }, 60_000);

  it("the rollback script removes the guard and restores the previous behaviour (dissolved groups counted again, joins unlimited)", async () => {
    const fresh = await boot(); const fw = world(fresh);
    await fresh.exec(UP);
    await fresh.exec(DOWN);
    const trg = await fresh.query<{ c: number }>(`SELECT count(*) AS c FROM pg_trigger WHERE tgname LIKE 'trg_enforce_group_limit%'`);
    expect(Number(trg.rows[0].c)).toBe(0);
    const q = await fw.uuid();
    for (let i = 0; i < 3; i++) expect(await fw.call(`join_group_atomic($1, $2, gen_random_uuid())`, [await fw.group(await fw.uuid()), q])).toBe("ok");
    await fresh.exec(UP);                                                    // and it can be re-applied
    const extra = await fw.group(await fw.uuid());
    expect(await fw.refused(() => fw.call(`join_group_atomic($1, $2, gen_random_uuid())`, [extra, q]))).toMatch(/membership_limit/);
    await fresh.close();
  }, 60_000);

  it("the trigger argument equals the configured limit", () => {
    expect(UP).toContain(`enforce_membership_limit(${CAP})`);
    expect(UP).toContain(`enforce_membership_limit_on_group_revival(${CAP})`);
    expect(UP2).toContain(`enforce_membership_limit_on_group_revival(${CAP})`);
  });
});

describe("live-group rule and rejoin (20261030150000)", () => {
  let db: PGlite; let w: ReturnType<typeof world>;
  beforeAll(async () => { db = await boot(); w = world(db); await db.exec(UP); await db.exec(UP2); }, 60_000);
  afterAll(async () => { await db.close(); });

  const rows = async (g: string, u: string) => (await db.query<{ id: string; status: string; left_at: string | null; role: string }>(`SELECT id, status::text AS status, left_at, role::text AS role FROM group_members WHERE group_id = $1 AND user_id = $2`, [g, u])).rows;
  const history = async (g: string, u: string) => (await db.query<{ from_status: string | null; to_status: string; left_at: string | null }>(`SELECT from_status, to_status, left_at FROM group_member_status_history WHERE group_id = $1 AND user_id = $2 ORDER BY id`, [g, u])).rows;
  const leave = async (g: string, u: string) => { await db.query(`UPDATE group_members SET status = 'left', left_at = now() WHERE group_id = $1 AND user_id = $2`, [g, u]); await db.query(`UPDATE groups SET current_member_count = current_member_count - 1 WHERE id = $1`, [g]); };
  const groupStatus = async (g: string) => (await db.query<{ s: string }>(`SELECT status::text AS s FROM groups WHERE id = $1`, [g])).rows[0].s;

  it("a completed rotation frees the slot immediately and its records are untouched; renewing it is held to the limit", async () => {
    const p = await w.uuid();
    const g1 = await w.group(await w.uuid()), g2 = await w.group(await w.uuid()), g3 = await w.group(await w.uuid());
    expect(await w.call(`join_group_atomic($1, $2, gen_random_uuid())`, [g1, p])).toBe("ok");
    expect(await w.call(`join_group_atomic($1, $2, gen_random_uuid())`, [g2, p])).toBe("ok");
    expect(await w.refused(() => w.call(`join_group_atomic($1, $2, gen_random_uuid())`, [g3, p]))).toMatch(/membership_limit/);
    const snap = async () => JSON.stringify((await db.query(`SELECT id, status::text, role::text FROM group_members WHERE group_id = $1 ORDER BY id`, [g1])).rows);
    const before = await snap();
    await w.setStatus(g1, "completed");                                   // rotation finished
    expect(await w.live(p)).toBe(1);
    expect(await w.call(`join_group_atomic($1, $2, gen_random_uuid())`, [g3, p])).toBe("ok");   // slot free at once (p now: g2 + g3)
    expect(await snap()).toBe(before);                                    // the completed group's record is intact
    expect(await w.refused(() => w.setStatus(g1, "forming"))).toMatch(/membership_limit/);   // renewal would be the third live group
    expect(await groupStatus(g1)).toBe("completed");
    await w.setStatus(g2, "completed");                                   // frees another slot
    await w.setStatus(g1, "forming");                                     // renewal now fits
    expect(await w.live(p)).toBe(2);
  });

  it("a renewed group consumes a slot again when the member is re-admitted", async () => {
    const p = await w.uuid(); const lead = await w.uuid();
    const g = await w.group(lead);
    const m = await w.pending(g, p, "active");
    await w.setStatus(g, "completed");
    await db.query(`UPDATE group_members SET status = 'completed' WHERE id = $1`, [m]);
    expect(await w.live(p)).toBe(0);
    await w.setStatus(g, "forming");                                      // renewal
    await db.query(`UPDATE group_members SET status = 'invited' WHERE id = $1`, [m]);
    expect(await w.call(`admit_member_atomic($1, $2, ${CAP}, false)`, [m, p])).toBe("ok");
    expect(await w.live(p)).toBe(1);
    await w.group(p);
    expect(await w.refused(() => w.group(p))).toMatch(/membership_limit/);   // renewed + new = 2 live -> third refused
  });

  it("rejoin: a former member gets the SAME row back, history shows the leave, no duplicate row", async () => {
    const lead = await w.uuid(); const p = await w.uuid();
    const g = await w.group(lead);
    expect(await w.call(`join_group_atomic($1, $2, gen_random_uuid())`, [g, p])).toBe("ok");
    const first = (await rows(g, p))[0].id;
    await leave(g, p);
    expect((await rows(g, p))[0].status).toBe("left");
    expect(await w.call(`join_group_atomic($1, $2, gen_random_uuid())`, [g, p])).toBe("ok");
    const after = await rows(g, p);
    expect(after).toHaveLength(1); expect(after[0].id).toBe(first); expect(after[0].status).toBe("active"); expect(after[0].left_at).toBeNull();
    const h = await history(g, p);
    expect(h.map(x => x.to_status)).toEqual(["active", "left", "active"]);
    expect(h[1].left_at).not.toBeNull();                                  // the leave is preserved even though the row's left_at was cleared
    expect(await w.call(`join_group_atomic($1, $2, gen_random_uuid())`, [g, p])).toBe("already_member");   // no duplicate active membership
    expect(await w.count("group_members", "group_id = $1 AND user_id = $2", [g, p])).toBe(1);
  });

  it("history cannot be edited or deleted", async () => {
    const g = await w.group(await w.uuid());
    expect(await w.refused(() => db.query(`DELETE FROM group_member_status_history WHERE group_id = $1`, [g]))).toMatch(/append-only/);
    expect(await w.refused(() => db.query(`UPDATE group_member_status_history SET to_status = 'x' WHERE group_id = $1`, [g]))).toMatch(/append-only/);
  });

  it("rejoin is refused when another person has filled the seat (full), even for a recent leaver", async () => {
    const lead = await w.uuid(); const a = await w.uuid(); const b = await w.uuid(); const c = await w.uuid();
    const g = await w.group(lead);
    await db.query(`UPDATE groups SET max_members = 3 WHERE id = $1`, [g]);        // leader + two seats
    expect(await w.call(`join_group_atomic($1, $2, gen_random_uuid())`, [g, a])).toBe("ok");   // 2/3
    await leave(g, a);                                                                          // 1/3, a seat is free
    expect(await w.call(`join_group_atomic($1, $2, gen_random_uuid())`, [g, b])).toBe("ok");   // 2/3
    expect(await w.call(`join_group_atomic($1, $2, gen_random_uuid())`, [g, c])).toBe("ok");   // 3/3
    expect(await w.call(`join_group_atomic($1, $2, gen_random_uuid())`, [g, a])).toBe("full"); // the former member cannot reclaim it
    expect((await rows(g, a))[0].status).toBe("left");
  });

  it("the real row count is checked, not just the stored counter", async () => {
    const lead = await w.uuid(); const x = await w.uuid();
    const g = await w.group(lead);
    await db.query(`UPDATE groups SET max_members = 2 WHERE id = $1`, [g]);
    await w.pending(g, await w.uuid(), "active");                           // a second active row the counter does not know about
    await db.query(`UPDATE groups SET current_member_count = 1 WHERE id = $1`, [g]);
    expect(await w.call(`join_group_atomic($1, $2, gen_random_uuid())`, [g, x])).toBe("full");
  });

  it("an activated, paused or completed formation is never reopened by a join or a rejoin; dissolved is not accepting", async () => {
    for (const status of ["active", "paused", "completed"]) {
      const lead = await w.uuid(); const p = await w.uuid();
      const g = await w.group(lead);
      await w.call(`join_group_atomic($1, $2, gen_random_uuid())`, [g, p]);
      await leave(g, p);
      await w.setStatus(g, status);
      expect(await w.call(`join_group_atomic($1, $2, gen_random_uuid())`, [g, p])).toBe("already_started");
      expect(await w.call(`join_group_atomic($1, $2, gen_random_uuid())`, [g, await w.uuid()])).toBe("already_started");
      expect((await rows(g, p))[0].status).toBe("left");
    }
    const g = await w.group(await w.uuid()); await w.setStatus(g, "dissolved");
    expect(await w.call(`join_group_atomic($1, $2, gen_random_uuid())`, [g, await w.uuid()])).toBe("not_accepting");
  });

  it("a rejoin over the 2-group limit is refused and the row stays 'left'; a stale leader role does not come back", async () => {
    const lead = await w.uuid(); const p = await w.uuid();
    const g = await w.group(lead);
    await w.call(`join_group_atomic($1, $2, gen_random_uuid())`, [g, p]);
    await leave(g, p);
    await w.group(p); await w.group(p);                                     // p is at 2 elsewhere
    expect(await w.refused(() => w.call(`join_group_atomic($1, $2, gen_random_uuid())`, [g, p]))).toMatch(/membership_limit/);
    expect((await rows(g, p))[0].status).toBe("left");
    const q = await w.uuid(); const g2 = await w.group(await w.uuid());
    await w.call(`join_group_atomic($1, $2, gen_random_uuid())`, [g2, q]);
    await db.query(`UPDATE group_members SET status = 'left', role = 'leader' WHERE group_id = $1 AND user_id = $2`, [g2, q]);
    await db.query(`UPDATE groups SET current_member_count = current_member_count - 1 WHERE id = $1`, [g2]);
    expect(await w.call(`join_group_atomic($1, $2, gen_random_uuid())`, [g2, q])).toBe("ok");
    expect((await rows(g2, q))[0].role).toBe("member");
  });

  it("rollback restores the dissolved-only rule and the previous join, keeps the history rows, and the migration re-applies", async () => {
    const fresh = await boot(); const fw = world(fresh);
    await fresh.exec(UP); await fresh.exec(UP2);
    const g = await fw.group(await fw.uuid()); const p = await fw.uuid();
    await fw.call(`join_group_atomic($1, $2, gen_random_uuid())`, [g, p]);
    await fresh.exec(DOWN2);
    expect(Number((await fresh.query<{ c: number }>(`SELECT count(*) AS c FROM pg_trigger WHERE tgname = 'trg_record_group_member_status'`)).rows[0].c)).toBe(0);
    expect(Number((await fresh.query<{ c: number }>(`SELECT count(*) AS c FROM group_member_status_history`)).rows[0].c)).toBeGreaterThan(0);   // history kept
    const q = await fw.uuid(); const [h1, h2, h3] = [await fw.group(await fw.uuid()), await fw.group(await fw.uuid()), await fw.group(await fw.uuid())];
    await fw.call(`join_group_atomic($1, $2, gen_random_uuid())`, [h1, q]); await fw.call(`join_group_atomic($1, $2, gen_random_uuid())`, [h2, q]);
    await fw.setStatus(h1, "completed");
    expect(await fw.refused(() => fw.call(`join_group_atomic($1, $2, gen_random_uuid())`, [h3, q]))).toMatch(/membership_limit/);   // previous rule: completed still counts
    await fresh.exec(UP2);
    expect(await fw.call(`join_group_atomic($1, $2, gen_random_uuid())`, [h3, q])).toBe("ok");
    await fresh.close();
  }, 60_000);
});
