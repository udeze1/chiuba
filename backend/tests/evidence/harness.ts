import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import fs from "node:fs";
import path from "node:path";

// Shared harness for the Stage 1 evidence-protection tests (docs/STAGE1_EVIDENCE_PROTECTION_DESIGN.md).
// The engine is real PostgreSQL (PGlite, in-process). It runs the TRACKED migration files, over fixtures whose columns were read
// from the live Chiuba-dev catalog, with the same API roles and default privileges the Supabase platform creates. PGlite is a single
// session, so it cannot prove concurrency, replication or the Management API path; those are covered by the local-cluster and hosted runs.

const FIX = path.join(__dirname, "..", "fixtures");
const SUPA = path.join(__dirname, "..", "..", "..", "supabase");

export const MIGRATIONS = {
  M1: "20261030160000_group_obligation_evidence",
  M1b: "20261030161000_group_emergency_fund_evidence",
  M2a: "20261030162000_group_schedule_events",
  M2b: "20261030163000_group_member_payout_evidence",
  M2bBaseline: "20261030164000_group_member_payout_baseline",
  M3: "20261030170000_evidence_derivation_protection",
  M4: "20261031100000_evidence_ef_abort_conditions",
  M5: "20261031110000_evidence_member_default_state",
} as const;
export type MigKey = keyof typeof MIGRATIONS;
export const ALL: MigKey[] = ["M1", "M1b", "M2a", "M2b", "M2bBaseline"];

// R-01 (Day 107): SQL text is matched and mutated as MULTI-LINE text; a Windows checkout may hold CRLF, so line endings are normalised to LF when read (the files themselves are untouched).
export const upSql = (k: MigKey) => fs.readFileSync(path.join(SUPA, "migrations", MIGRATIONS[k] + ".sql"), "utf8").replace(/\r\n/g, "\n");
export const downSql = (k: MigKey) => fs.readFileSync(path.join(SUPA, "proposed", MIGRATIONS[k] + ".down.sql"), "utf8").replace(/\r\n/g, "\n");
export type Mutator = (key: MigKey, sql: string) => string;

/** Fixtures + API roles + Supabase-style default privileges, but no evidence migration yet. */
export async function bootBase(): Promise<PGlite> {
  const db = new PGlite({ extensions: { pgcrypto } });
  await db.exec(`
    CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;
    GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO anon, authenticated, service_role;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon, authenticated, service_role;`);
  await db.exec(fs.readFileSync(path.join(FIX, "ledger", "schema.sql"), "utf8"));
  await db.exec(fs.readFileSync(path.join(FIX, "groups", "schema.sql"), "utf8"));
  await db.exec(fs.readFileSync(path.join(FIX, "evidence", "schema.sql"), "utf8"));
  return db;
}

export async function bootEvidence(keys: MigKey[] = ["M1"], mutate?: Mutator): Promise<PGlite> {
  const db = await bootBase();
  for (const k of keys) await db.exec(mutate ? mutate(k, upSql(k)) : upSql(k));
  if (process.env.PILLAR3_GUARD === "1") await db.exec(guardSql());
  return db;
}

// Pillar 3: the proposed guard (supabase/proposed/20261130100000_contribution_paid_requires_transaction.sql) can be installed on top of the evidence database for a run
// by setting PILLAR3_GUARD=1; without it the suites run exactly as before. A fixture that needs a LEGACY row (a paid status with no transaction, which is what the
// historical rows are) writes it through legacyContributionWrite, which switches the guard off for that one statement only, so the scenario under test is kept.
export const PAID_GUARD = "trg_contribution_paid_requires_transaction";
export const guardSql = () => fs.readFileSync(path.join(SUPA, "proposed", "20261130100000_contribution_paid_requires_transaction.sql"), "utf8").replace(/\r\n/g, "\n");
export async function legacyContributionWrite(db: PGlite, sql: string, params: unknown[] = []) {
  const has = (await db.query(`SELECT 1 FROM pg_trigger WHERE tgname = '${PAID_GUARD}' AND NOT tgisinternal`)).rows.length > 0;
  if (has) await db.exec(`ALTER TABLE group_cycle_contributions DISABLE TRIGGER ${PAID_GUARD}`);
  try { return await db.query(sql, params); } finally { if (has) await db.exec(`ALTER TABLE group_cycle_contributions ENABLE TRIGGER ${PAID_GUARD}`); }
}

type Row = Record<string, any>;
export function world(db: PGlite) {
  let n = 0;
  const one = async <T = Row>(sql: string, p: unknown[] = []) => (await db.query<T>(sql, p)).rows[0];
  const rows = async <T = Row>(sql: string, p: unknown[] = []) => (await db.query<T>(sql, p)).rows;
  const uuid = async () => (await one<{ u: string }>(`SELECT gen_random_uuid() AS u`)).u;

  const group = async () => {
    const id = await uuid();
    await db.query(`INSERT INTO groups (id, name, created_by, contribution_amount, contribution_frequency, start_date) VALUES ($1, $2, $3, 5000, 'weekly', '2026-01-01')`, [id, `G${++n}`, await uuid()]);
    return id;
  };
  const member = async (g: string, userId?: string, status = "active") => {
    const u = userId ?? (await uuid());
    const m = (await one<{ id: string }>(`INSERT INTO group_members (group_id, user_id, status) VALUES ($1, $2, $3::member_status) RETURNING id`, [g, u, status])).id;
    return { id: m, userId: u };
  };
  const cycle = async (g: string, cycleNumber: number, dueIso = "2026-02-01T09:00:00Z", graceIso = "2026-02-04T09:00:00Z") =>
    (await one<{ id: string }>(`INSERT INTO group_cycles (group_id, cycle_number, due_date, grace_ends_at, status) VALUES ($1, $2, $3, $4, 'collecting') RETURNING id`, [g, cycleNumber, dueIso, graceIso])).id;
  const obligation = async (g: string, cycleNumber: number, m: { id: string; userId: string }, status = "pending") =>
    (await one<{ id: string }>(`INSERT INTO group_cycle_contributions (group_id, cycle_number, member_id, user_id, status) VALUES ($1, $2, $3, $4, $5) RETURNING id`, [g, cycleNumber, m.id, m.userId, status])).id;

  /** A successful contribution transaction with its ledger entry at an exact instant (the authoritative payment time). */
  const pay = async (g: string, cycleNumber: number, m: { id: string; userId: string }, atIso: string, overrides: Row = {}) => {
    const tx = (await one<{ id: string }>(
      `INSERT INTO transactions (transaction_type, status, total_amount, initiated_by, metadata, created_at)
       VALUES ($1, $2::transaction_status, 5000, $3, $4::jsonb, $5) RETURNING id`,
      [overrides.type ?? "contribution", overrides.status ?? "success", overrides.initiatedBy ?? m.userId,
       JSON.stringify(overrides.metadata ?? { group_id: g, cycle: cycleNumber, member_id: m.id }), atIso])).id;
    if (overrides.ledger !== false) {
      const acct = (await one<{ id: string }>(`INSERT INTO accounts (account_number, owner_type, account_type, balance) VALUES ($1, 'user', 'user_main', 0) RETURNING id`, [`A${++n}-${Math.random()}`])).id;
      await db.query(
        `INSERT INTO ledger_entries (transaction_id, account_id, entry_type, amount, balance_before, balance_after, created_at, entry_hash, previous_hash)
         VALUES ($1, $2, 'debit', 5000, 0, 0, $3, repeat('a', 64), 'GENESIS')`, [tx, acct, atIso]);
    }
    return tx;
  };

  const events = (obligationId: string) => rows(`SELECT * FROM group_obligation_events WHERE obligation_id = $1 ORDER BY seq`, [obligationId]);
  const types = async (obligationId: string) => (await events(obligationId)).map(e => e.event_type as string);
  const refused = async (fn: () => Promise<unknown>): Promise<string | null> => { try { await fn(); return null; } catch (e) { return (e as Error).message; } };
  const refusedCode = async (fn: () => Promise<unknown>): Promise<string | null> => { try { await fn(); return null; } catch (e) { return (e as { code?: string }).code ?? (e as Error).message; } };
  const count = async (sql: string, p: unknown[] = []) => Number((await one<{ c: number }>(sql, p)).c);
  return { one, rows, uuid, group, member, cycle, obligation, pay, events, types, refused, refusedCode, count };
}
