import crypto from "node:crypto";
import { supabase } from "./supabase";
import { IDENTITY_DUAL_RUN_VERSION, type DualRunRecord } from "./identityDualRun";

// Stage 3B E: the PERSISTENCE half of the Financial Identity dual-run. The table (20261104110000_financial_identity_dual_runs.sql) is NOT applied anywhere but the disposable local engine; until
// it is approved and applied, loadDualRunHistory() reads as "no history" and recordDualRun() reports the missing table instead of guessing. NOTHING calls recordDualRun yet (no job, no route,
// no trigger): wiring a writer is a separate approval, so no stored row can appear as a side effect of this code.
//
// Append-only and idempotent: the same evidence (same inputs_hash) under the same versions is the same run_key, so a retry or a repeat is a no-op; a later run with different evidence is a NEW row
// and the earlier row is untouched. The four-part record stays authoritative (the table CHECKs it); unknown assessments are stored as unknown.

/** Stable JSON: object keys sorted, so the same content always hashes the same. */
export function canonicalJson(v: unknown): string {
  if (v === null || typeof v !== "object") return JSON.stringify(v ?? null);
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(",")}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o).filter(k => o[k] !== undefined).sort().map(k => `${JSON.stringify(k)}:${canonicalJson(o[k])}`).join(",")}}`;
}

/** The hash of the content that was compared (everything except when the run happened). */
export function dualRunInputsHash(d: DualRunRecord): string {
  const { generatedAt: _g, ...content } = d;
  return crypto.createHash("sha256").update(canonicalJson(content)).digest("hex");
}

export type DualRunRow = {
  user_id: string; run_key: string; dual_run_version: string; record_version: string; authoritative: "four_part"; legacy_is_substitute: false; comparable: boolean;
  four_part: unknown; legacy: unknown; observation: unknown; information: unknown; differences: unknown; inputs_hash: string; record_generated_at: string; previous_run_id: number | null;
};

/** Pure. The row that would be stored for a run. */
export function toDualRunRow(d: DualRunRecord, previousRunId: number | null = null): DualRunRow {
  const inputs_hash = dualRunInputsHash(d);
  return {
    user_id: d.userId, run_key: crypto.createHash("sha256").update(`${d.userId}|${d.version}|${d.recordVersion}|${inputs_hash}`).digest("hex"),
    dual_run_version: d.version, record_version: d.recordVersion, authoritative: "four_part", legacy_is_substitute: false, comparable: d.comparable,
    four_part: { assessed: d.fourPart.assessed, unknown: d.fourPart.unknown },   // the per-part detail (value, band, window, version, confidence, evidence reference) lives ONCE, in `observation`
    legacy: d.legacy, observation: d.observation, information: d.information, differences: d.differences, inputs_hash, record_generated_at: d.generatedAt, previous_run_id: previousRunId,
  };
}

export type StoreResult = { ok: true; stored: boolean; runKey: string } | { ok: false; error: string };

/** Append one run. A duplicate (same run_key) is reported as stored=false, not as an error. Never updates or deletes. */
export async function recordDualRun(d: DualRunRecord): Promise<StoreResult> {
  if (d.authoritative !== "four_part" || d.legacyIsSubstitute !== false) return { ok: false, error: "refused: the four-part record must be authoritative and the legacy composite never a substitute" };
  const history = await loadDualRunHistory(d.userId, 1);
  const row = toDualRunRow(d, history[0]?.id ?? null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error } = await (supabase as any).from("financial_identity_dual_runs").insert(row);
  if (error) {
    if ((error as { code?: string }).code === "23505") return { ok: true, stored: false, runKey: row.run_key };
    return { ok: false, error: /does not exist|schema cache/i.test(error.message ?? "") ? "the dual-run table is not installed in this environment" : error.message };
  }
  return { ok: true, stored: true, runKey: row.run_key };
}

export async function loadDualRunHistory(userId: string, limit = 20): Promise<(DualRunRow & { id: number; recorded_at: string })[]> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabase as any).from("financial_identity_dual_runs").select("*").eq("user_id", userId).order("id", { ascending: false }).limit(limit);
  if (error) { if (/does not exist|schema cache/i.test(error.message ?? "")) return []; throw new Error(`dual-run history unreadable: ${error.message}`); }
  return (data ?? []) as (DualRunRow & { id: number; recorded_at: string })[];
}

export { IDENTITY_DUAL_RUN_VERSION };
