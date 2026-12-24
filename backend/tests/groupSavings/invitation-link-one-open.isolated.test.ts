import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import fs from "node:fs";
import path from "node:path";

// The database guarantee behind "one open invitation link per group" (migration 20261030120000_group_invitation_one_open_link.sql).
// ISOLATED: the REAL tracked migration files run on a REAL PostgreSQL engine (PGlite, in-process, nothing on disk or network).
// group_invitation_links is created by the real migration 20261028130000; only `auth.users` and `groups` are minimal stand-ins for the
// tables it points at.
//
// What this proves: the index refuses a second open link for a group, allows regeneration after the old one is revoked, leaves
// other groups alone, refuses to be created over unsafe existing data without changing it, is safe to re-run, and rolls back
// cleanly. What it does NOT prove: behaviour under two truly simultaneous connections (PGlite is one session); that is checked on the
// local rehearsal PostgreSQL and the hosted application is a separate, still pending step.

const SUPABASE = path.join(__dirname, "..", "..", "..", "supabase");
const TABLE_MIGRATION = fs.readFileSync(path.join(SUPABASE, "migrations", "20261028130000_group_invitation_links.sql"), "utf8");
const UP = fs.readFileSync(path.join(SUPABASE, "migrations", "20261030120000_group_invitation_one_open_link.sql"), "utf8");
const DOWN = fs.readFileSync(path.join(SUPABASE, "proposed", "20261030120000_group_invitation_one_open_link.down.sql"), "utf8");
const INDEX = "uq_group_invitation_links_one_open_per_group";

let db: PGlite;
beforeEach(async () => {
  db = new PGlite({ extensions: { pgcrypto } });
  await db.exec(`CREATE SCHEMA IF NOT EXISTS auth; CREATE TABLE auth.users (id uuid PRIMARY KEY DEFAULT gen_random_uuid()); CREATE TABLE groups (id uuid PRIMARY KEY DEFAULT gen_random_uuid());`);
  await db.exec(TABLE_MIGRATION);
});
afterEach(async () => { await db.close(); });

const one = async (sql: string, p: unknown[] = []) => (await db.query<any>(sql, p)).rows[0];
const newGroup = async () => (await one(`INSERT INTO groups DEFAULT VALUES RETURNING id`)).id as string;
const newUser = async () => (await one(`INSERT INTO auth.users DEFAULT VALUES RETURNING id`)).id as string;
let n = 0;
const addLink = (group: string, leader: string, extra = "") =>
  db.query(`INSERT INTO group_invitation_links (group_id, issued_by, token_hash, expires_at) VALUES ($1, $2, $3, now() + interval '24 hours') ${extra}`, [group, leader, `hash-${++n}-${Math.random()}`]);
const refused = async (fn: () => Promise<unknown>) => { try { await fn(); return null; } catch (e) { return e as Error & { code?: string }; } };
const hasIndex = async () => (await db.query(`SELECT 1 FROM pg_indexes WHERE indexname = $1`, [INDEX])).rows.length === 1;
const open = async (g: string) => Number((await one(`SELECT count(*) AS c FROM group_invitation_links WHERE group_id = $1 AND revoked_at IS NULL`, [g])).c);

describe("before the migration: the gap the application alone could not close", () => {
  it("two open links for one group can exist", async () => {
    const g = await newGroup(), u = await newUser();
    await addLink(g, u); await addLink(g, u);
    expect(await open(g)).toBe(2);
    expect(await hasIndex()).toBe(false);
  });
});

describe("after the migration", () => {
  beforeEach(async () => { await db.exec(UP); });

  it("creates exactly the one index, and it is a partial unique index on (group_id) where revoked_at IS NULL", async () => {
    expect(await hasIndex()).toBe(true);
    const def = (await one(`SELECT indexdef FROM pg_indexes WHERE indexname = $1`, [INDEX])).indexdef as string;
    expect(def).toMatch(/CREATE UNIQUE INDEX/); expect(def).toMatch(/\(group_id\)/); expect(def).toMatch(/WHERE \(revoked_at IS NULL\)/);
  });

  it("a second open link for the same group is refused by the database (SQLSTATE 23505), and the first is untouched", async () => {
    const g = await newGroup(), u = await newUser();
    await addLink(g, u);
    const err = await refused(() => addLink(g, u));
    expect(err).not.toBeNull();
    expect((err as any).code).toBe("23505");
    expect(err!.message).toContain(INDEX);
    expect(await open(g)).toBe(1);
  });

  it("regeneration works: once the old link is revoked a new open link can be created, and the revoked history is kept", async () => {
    const g = await newGroup(), u = await newUser();
    await addLink(g, u);
    await db.query(`UPDATE group_invitation_links SET revoked_at = now() WHERE group_id = $1 AND revoked_at IS NULL`, [g]);
    await addLink(g, u);
    await db.query(`UPDATE group_invitation_links SET revoked_at = now() WHERE group_id = $1 AND revoked_at IS NULL`, [g]);
    await addLink(g, u);
    expect(await open(g)).toBe(1);
    expect(Number((await one(`SELECT count(*) AS c FROM group_invitation_links WHERE group_id = $1`, [g])).c)).toBe(3);   // many revoked rows are fine
  });

  it("an EXPIRED link that was never revoked still counts as open, so the application must retire it first (it does)", async () => {
    const g = await newGroup(), u = await newUser();
    await addLink(g, u);
    await db.query(`UPDATE group_invitation_links SET expires_at = now() - interval '1 hour' WHERE group_id = $1`, [g]);
    expect((await refused(() => addLink(g, u)) as any).code).toBe("23505");
    await db.query(`UPDATE group_invitation_links SET revoked_at = now() WHERE group_id = $1 AND revoked_at IS NULL`, [g]);   // what generateInvitationLink does first
    expect(await refused(() => addLink(g, u))).toBeNull();
  });

  it("other groups are unaffected: every group can have its own open link", async () => {
    const u = await newUser();
    const groups = [await newGroup(), await newGroup(), await newGroup()];
    for (const g of groups) await addLink(g, u);
    for (const g of groups) expect(await open(g)).toBe(1);
  });

  it("the existing protections remain: hashes are unique, no raw token column exists, and the cap check holds", async () => {
    const g1 = await newGroup(), g2 = await newGroup(), u = await newUser();
    await db.query(`INSERT INTO group_invitation_links (group_id, issued_by, token_hash, expires_at) VALUES ($1, $2, 'same-hash', now() + interval '1 day')`, [g1, u]);
    expect((await refused(() => db.query(`INSERT INTO group_invitation_links (group_id, issued_by, token_hash, expires_at) VALUES ($1, $2, 'same-hash', now() + interval '1 day')`, [g2, u])) as any).code).toBe("23505");
    const cols = (await db.query<{ column_name: string }>(`SELECT column_name FROM information_schema.columns WHERE table_name = 'group_invitation_links'`)).rows.map(r => r.column_name);
    expect(cols).toContain("token_hash");
    expect(cols.filter(c => /token/.test(c))).toEqual(["token_hash"]);
    expect((await refused(() => db.query(`INSERT INTO group_invitation_links (group_id, issued_by, token_hash, expires_at, max_uses, use_count) VALUES ($1, $2, 'h2', now() + interval '1 day', 3, 4)`, [g2, u])) as any).code).toBe("23514");
  });

  it("running the migration again does nothing and does not fail", async () => {
    await db.exec(UP);
    expect(await hasIndex()).toBe(true);
  });

  it("the rollback removes only the index and every row survives", async () => {
    const g = await newGroup(), u = await newUser();
    await addLink(g, u);
    await db.exec(DOWN);
    expect(await hasIndex()).toBe(false);
    expect(Number((await one(`SELECT count(*) AS c FROM group_invitation_links`)).c)).toBe(1);
    await addLink(g, u);                                                       // the guarantee is gone, as intended
    expect(await open(g)).toBe(2);
  });
});

describe("applying the migration over existing data", () => {
  it("STOPS, creates no index and changes no rows if a group already has more than one open link", async () => {
    const g = await newGroup(), u = await newUser();
    await addLink(g, u); await addLink(g, u);
    const err = await refused(() => db.exec(UP));
    expect(err).not.toBeNull();
    expect(err!.message).toMatch(/more than one unrevoked link/);
    expect(await hasIndex()).toBe(false);
    expect(await open(g)).toBe(2);                                             // nothing was revoked on anyone's behalf
  });

  it("applies cleanly over a table that already has one open link per group plus revoked history", async () => {
    const g1 = await newGroup(), g2 = await newGroup(), u = await newUser();
    await addLink(g1, u); await addLink(g2, u);
    await db.query(`UPDATE group_invitation_links SET revoked_at = now() WHERE group_id = $1`, [g2]);
    await addLink(g2, u);
    expect(await refused(() => db.exec(UP))).toBeNull();
    expect(await hasIndex()).toBe(true);
    expect(Number((await one(`SELECT count(*) AS c FROM group_invitation_links`)).c)).toBe(3);
  });
});
