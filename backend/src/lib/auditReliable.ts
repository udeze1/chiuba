// Stage 3 (Batch 3, founder Decision 5): reliable administrator audit, in three tiers. logAdminAction (lib/security.ts) is NOT changed and keeps its fail-open behaviour for every call
// site that has not been migrated; this module is used site by site, in controlled groups.
//
//  Tier A  fail closed         auditIntentFirst() BEFORE the action: if the intent row is not persisted the action does not run. auditCompletion() AFTER: a completed or failed record.
//                              (Where the action is a database function that writes its own audit row in the same transaction, e.g. apply_kyc_decision -> kyc_actions, that IS the
//                              Tier A record and no intent row is needed.)
//  Tier B  alert + fallback    auditBestEffort(): the action completes; a failed audit write goes to the durable fallback table, then to a local append-only file, and always raises an alert.
//  Tier C  asynchronous        auditAsync(): queued with bounded retry; on exhaustion it falls back like Tier B; loss raises an alert.
//
// Duplicates: every row carries a deterministic idempotency key (unique index); a retry of the same key is a success, never a second row.
import fs from "node:fs";
import { randomUUID } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { supabase } from "./supabase";

const ORG_ID = process.env.CHIUBA_ORG_ID ?? "chiuba-main";

export type AuditParams = {
  actorId: string;
  actionType: string;
  targetEntityType: string;
  targetEntityId?: string;
  beforeState?: Record<string, unknown> | null;
  afterState?: Record<string, unknown> | null;
  reason?: string;
  metadata?: Record<string, unknown>;
  /** Deterministic key for THIS audited operation (e.g. actor + action + target + request id). */
  key: string;
};

/** A fresh idempotency key for an operation that has no client request id (each call is its own audited event). */
export const newAuditKey = (): string => `adm:${randomUUID()}`;

// Stage 3 closure: a log line alone is not enough for a CRITICAL audit failure (an audit record stored nowhere, or a protected action refused because its intent could not be saved). Those also page every active
// administrator through the existing ops-alert path (the same fan-out as failed essential jobs), at most once per window per kind. Carries only the kind, the action name and the key, never a payload or an identifier.
// A page that reached nobody is forgotten so the next failure tries again. Never throws and never blocks the caller. This is NOT proof that anyone was reached: delivery must be tested in the real environment.
export const AUDIT_PAGE_WINDOW_MS = 15 * 60_000;
const lastAuditPage = new Map<string, number>();
const lastAuditPageAccepted = new Map<string, Promise<boolean>>();
export function pageAuditFailure(kind: string, detail: { actionType?: string; key?: string }, now: number = Date.now()): boolean {
  const last = lastAuditPage.get(kind); if (last !== undefined && now - last < AUDIT_PAGE_WINDOW_MS) return false;
  lastAuditPage.set(kind, now);
  lastAuditPageAccepted.set(kind, import("./opsAlerts").then(m => m.alertOpsAdmins("scheduled_job_failure_alert", { jobName: `audit:${kind}`, errors: [`${detail.actionType ?? "unknown action"} ${detail.key ?? ""}`.trim()] }))
    .then(sent => { if (sent && sent.reachedAnyone === false) lastAuditPage.delete(kind); return sent?.reachedAnyone === true; })
    .catch(() => { lastAuditPage.delete(kind); return false; }));
  return true;
}

/** Was the latest page of this kind handed to at least one operator? Waits a bounded time. Accepted is NOT proof that a person received or read it. */
export async function auditPageAccepted(kind: string, timeoutMs = 5_000): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<boolean>(resolve => { timer = setTimeout(() => resolve(false), timeoutMs); });
  try { return await Promise.race([lastAuditPageAccepted.get(kind) ?? Promise.resolve(false), late]); } finally { clearTimeout(timer); }
}
export function resetAuditPagingForTests(): void { lastAuditPage.clear(); lastAuditPageAccepted.clear(); }

export function auditAlert(what: string, detail: Record<string, unknown>): void {
  // The searchable line operators alert on. Never includes document content or identifiers beyond ids.
  console.error(`[AUDIT][ALERT] ${what}`, detail);
}

type InsertResult = { ok: true; duplicate: boolean } | { ok: false; error: string };

async function insertRow(p: AuditParams, phase: string, key: string): Promise<InsertResult> {
  try {
    const { error } = await supabase.from("admin_actions").insert({
      org_id: ORG_ID, actor_id: p.actorId, action_type: p.actionType, target_entity_type: p.targetEntityType, target_entity_id: p.targetEntityId ?? null,
      before_state: p.beforeState ?? null, after_state: p.afterState ?? null, reason: p.reason ?? null,
      metadata: { ...(p.metadata ?? {}), phase }, idempotency_key: key,
    });
    if (!error) return { ok: true, duplicate: false };
    if ((error as { code?: string }).code === "23505") return { ok: true, duplicate: true };   // already recorded under this key: a retry is a success
    return { ok: false, error: (error as { code?: string }).code ?? error.message ?? "audit write failed" };
  } catch (e) { return { ok: false, error: (e as Error).message }; }
}

async function toFallback(tier: "A_FAILURE" | "B" | "C", p: AuditParams, phase: string, failure: string): Promise<boolean> {
  let kept = true;
  const key = `${p.key}:${phase}`;
  const payload = { actorId: p.actorId, actionType: p.actionType, targetEntityType: p.targetEntityType, targetEntityId: p.targetEntityId ?? null, beforeState: p.beforeState ?? null, afterState: p.afterState ?? null, reason: p.reason ?? null, metadata: { ...(p.metadata ?? {}), phase }, key };
  try {
    const { error } = await supabase.from("admin_audit_fallback").insert({ tier, action_type: p.actionType, actor_id: p.actorId, idempotency_key: key, payload, failure });
    if (!error || (error as { code?: string }).code === "23505") return true;
    throw new Error((error as { code?: string }).code ?? error.message);
  } catch (e) {
    // second fallback: a local append-only file (the database itself may be the failure)
    try { fs.appendFileSync(process.env.AUDIT_FALLBACK_FILE ?? path.join(os.tmpdir(), "chiuba-audit-fallback.ndjson"), JSON.stringify({ at: new Date().toISOString(), tier, key, failure, payload }) + "\n"); }
    catch (f) { kept = false; auditAlert("audit record could not be stored anywhere (database and local file both failed)", { key, actionType: p.actionType, tier, db: (e as Error).message, file: (f as Error).message }); pageAuditFailure("stored_nowhere", { actionType: p.actionType, key }); return false; }
  }
  auditAlert(kept ? "audit write failed; the record was kept in the fallback" : "audit write failed and the record was NOT kept", { key, actionType: p.actionType, tier, failure });
  return kept;
}

/** Tier A, step 1: persist the intent BEFORE the action. Returns ok:false => the caller must NOT perform the action. */
export async function auditIntentFirst(p: AuditParams): Promise<{ ok: true } | { ok: false; error: string }> {
  const r = await insertRow(p, "intent", `${p.key}:intent`);
  if (r.ok) return { ok: true };
  auditAlert("Tier A audit intent could not be persisted; the action was refused", { key: p.key, actionType: p.actionType, error: r.error });
  pageAuditFailure("intent_refused", { actionType: p.actionType, key: p.key });
  await toFallback("A_FAILURE", p, "intent", r.error);   // keeps evidence of the refused attempt; never blocks the refusal
  return { ok: false, error: r.error };
}

/** Tier A, step 2: record how the action ended. Never throws; a failure here is kept in the fallback and alerted (the action already happened). */
export async function auditCompletion(p: AuditParams, outcome: "completed" | "failed", detail?: Record<string, unknown>): Promise<void> {
  const q: AuditParams = { ...p, metadata: { ...(p.metadata ?? {}), ...(detail ?? {}), outcome } };
  const r = await insertRow(q, outcome, `${p.key}:${outcome}`);
  if (!r.ok) await toFallback("A_FAILURE", q, outcome, r.error);
}

/** Tier B: the action is not blocked; a failed audit write is kept in the fallback and alerted. Never throws. */
export async function auditBestEffort(p: AuditParams): Promise<void> {
  const r = await insertRow(p, "recorded", `${p.key}:recorded`);
  if (!r.ok) await toFallback("B", p, "recorded", r.error);
}

/** For views of sensitive records: where did the record end up? "recorded" = audit table; "fallback" = kept elsewhere, not yet in the audit table; "lost" = kept nowhere. */
export async function auditViewRecord(p: AuditParams): Promise<"recorded" | "fallback" | "lost"> {
  const r = await insertRow(p, "recorded", `${p.key}:recorded`);
  if (r.ok) return "recorded";
  return (await toFallback("B", p, "recorded", r.error)) ? "fallback" : "lost";
}

/** Tier C: asynchronous with bounded retry; exhaustion falls back like Tier B and alerts. */
const queue: Array<{ p: AuditParams; attempt: number }> = [];
let draining = false;
export const auditQueueLength = () => queue.length;
export function auditAsync(p: AuditParams, opts: { maxAttempts?: number; backoffMs?: number } = {}): void {
  queue.push({ p, attempt: 0 });
  if (draining) return;
  draining = true;
  const max = opts.maxAttempts ?? 3, back = opts.backoffMs ?? 500;
  (async () => {
    while (queue.length) {
      const item = queue.shift()!;
      const r = await insertRow(item.p, "async", `${item.p.key}:async`);
      if (r.ok) continue;
      item.attempt++;
      if (item.attempt < max) { await new Promise(res => setTimeout(res, back * item.attempt)); queue.push(item); continue; }
      await toFallback("C", item.p, "async", r.error);
    }
    draining = false;
  })().catch(e => { draining = false; auditAlert("audit queue worker failed", { error: (e as Error).message, queued: queue.length }); });
}

/** Reconciliation: replay unreplayed fallback rows into admin_actions (idempotent). Returns counts; alerts on rows older than maxAgeMs. For a scheduled job or an operator script. */
export async function replayAuditFallback(opts: { maxAgeMs?: number } = {}): Promise<{ replayed: number; failed: number; stale: number }> {
  const { data } = await supabase.from("admin_audit_fallback").select("id, payload, created_at, replay_attempts").is("replayed_at", null).order("created_at", { ascending: true }).limit(200);
  let replayed = 0, failed = 0, stale = 0;
  for (const row of (data ?? []) as Array<{ id: string; payload: AuditParams & { key: string; metadata?: Record<string, unknown> }; created_at: string; replay_attempts: number }>) {
    const pl = row.payload; const phase = String((pl.metadata as { phase?: string } | undefined)?.phase ?? "recorded");
    const r = await insertRow({ ...pl, actorId: pl.actorId, key: pl.key }, phase, `${pl.key}:${phase}`);
    if (r.ok) { await supabase.from("admin_audit_fallback").update({ replayed_at: new Date().toISOString(), replay_attempts: row.replay_attempts + 1 }).eq("id", row.id); replayed++; }
    else { await supabase.from("admin_audit_fallback").update({ replay_attempts: row.replay_attempts + 1 }).eq("id", row.id); failed++; }
    if (opts.maxAgeMs && Date.now() - new Date(row.created_at).getTime() > opts.maxAgeMs) { stale++; auditAlert("audit fallback row is older than the allowed age", { id: row.id }); }
  }
  return { replayed, failed, stale };
}
