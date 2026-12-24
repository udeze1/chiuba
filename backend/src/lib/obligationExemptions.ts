import { supabase } from "./supabase";
import type { ObligationExemption } from "./obligationClassification";

// Stage 3 / Phase 2 (settled decision 2; D-S3-18): a confirmed provider, platform or administrative cause must not become a member's PERSONAL default, and the
// original history must be preserved. An exemption is therefore an APPENDED record that points at the obligation; the obligation, its events and the miss are
// never edited. The table is created by supabase/migrations/20261102100000_group_obligation_exemptions.sql (written, NOT applied in this programme).
// Nothing in the application calls recordObligationExemption yet: who may record one, and how a cause is confirmed, is an operations procedure to approve.

export const EXEMPTION_CAUSES = ["provider_failure", "platform_failure", "maintenance", "group_freeze", "admin_action", "other_documented"] as const;
export type ExemptionCause = (typeof EXEMPTION_CAUSES)[number];

export async function recordObligationExemption(i: { obligationId: string; cause: ExemptionCause; note: string; recordedBy: string; evidence?: Record<string, unknown> }): Promise<{ ok: boolean; duplicate?: boolean; error?: string }> {
  if (!EXEMPTION_CAUSES.includes(i.cause)) return { ok: false, error: `unknown cause "${i.cause}"` };
  if (!i.note || !i.note.trim()) return { ok: false, error: "a written note describing the confirmed cause is required" };
  if (!i.recordedBy) return { ok: false, error: "the person recording the exemption is required" };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error } = await (supabase as any).from("group_obligation_exemptions").insert({ obligation_id: i.obligationId, cause: i.cause, note: i.note.trim(), recorded_by: i.recordedBy, evidence: i.evidence ?? {} });
  if (!error) return { ok: true };
  if ((error as { code?: string }).code === "23505") return { ok: true, duplicate: true };   // the same exemption twice is one exemption (unique index uq_goex_obligation_cause)
  return { ok: false, error: error.message };
}

/** Reads the exemptions for these obligations (read-only; [] when the table is absent in this environment). */
export async function loadObligationExemptions(obligationIds: string[]): Promise<ObligationExemption[]> {
  if (obligationIds.length === 0) return [];
  const out: ObligationExemption[] = [];
  for (let i = 0; i < obligationIds.length; i += 100) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data, error } = await (supabase as any).from("group_obligation_exemptions").select("obligation_id, cause, note, recorded_at, recorded_by").in("obligation_id", obligationIds.slice(i, i + 100));
    if (error) { if (/does not exist|schema cache/i.test(error.message ?? "")) return []; throw new Error(`exemptions unreadable: ${error.message}`); }
    out.push(...((data ?? []) as ObligationExemption[]));
  }
  return out;
}
