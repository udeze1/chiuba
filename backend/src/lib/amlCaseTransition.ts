import { supabase } from "./supabase";

// The ONLY application path that changes the status of an AML case. It calls the database function public.aml_case_transition()
// (migration 20261204100000, installed on Chiuba-dev), which in ONE transaction locks the case, checks the status the caller saw, changes the status
// (and the assignee, if given) and writes the matching row in the add-only history aml_case_events. Either both happen or neither does.
// The function returns an outcome instead of raising for ordinary refusals; this wrapper turns each outcome into a typed result and NEVER falls back to a
// direct UPDATE: if the function is not installed in an environment, closing or assigning a case is refused (fail closed) rather than done without history.

export type AmlTransitionResult =
  | { ok: true; eventId: string; status: string }
  | { ok: false; kind: "stale" | "already_decided" | "not_found" | "invalid_status" | "no_change" | "reason_required" | "unavailable" | "error"; status?: string; message?: string };

export async function transitionAmlCase(p: { caseId: string; expectedStatus: string; newStatus: "investigating" | "escalated" | "cleared" | "closed"; actorId: string; reason: string; assignTo?: string | null }): Promise<AmlTransitionResult> {
  const { data, error } = await supabase.rpc("aml_case_transition", {
    p_case_id: p.caseId, p_expected_status: p.expectedStatus, p_new_status: p.newStatus, p_actor: p.actorId, p_reason: p.reason, p_assign_to: p.assignTo ?? null,
  });
  if (error) {
    const code = (error as { code?: string }).code ?? "";
    const missing = code === "PGRST202" || code === "42883" || /could not find the function|does not exist/i.test(error.message ?? "");
    return missing ? { ok: false, kind: "unavailable", message: error.message } : { ok: false, kind: "error", message: error.message };
  }
  const out = (data ?? null) as { outcome?: string; event_id?: string; status?: string } | null;
  if (!out || typeof out.outcome !== "string") return { ok: false, kind: "error", message: "aml_case_transition returned no outcome" };
  switch (out.outcome) {
    case "recorded": return out.event_id ? { ok: true, eventId: out.event_id, status: String(out.status ?? p.newStatus) } : { ok: false, kind: "error", message: "transition recorded without an event id" };
    case "stale": return { ok: false, kind: "stale", status: out.status };
    case "already_decided": return { ok: false, kind: "already_decided", status: out.status };
    case "not_found": return { ok: false, kind: "not_found" };
    case "invalid_status": return { ok: false, kind: "invalid_status" };
    case "no_change": return { ok: false, kind: "no_change" };
    case "actor_and_reason_required": return { ok: false, kind: "reason_required" };
    default: return { ok: false, kind: "error", message: `unexpected outcome ${out.outcome}` };
  }
}

/** The HTTP answer for a refused transition (same codes the routes already used, plus the two new accurate ones). */
export function amlTransitionHttp(r: Extract<AmlTransitionResult, { ok: false }>): { status: number; body: { error: string; code: string } } {
  switch (r.kind) {
    case "stale": return { status: 409, body: { error: "This case changed while you were working. Please reload it.", code: "AML_CASE_CHANGED" } };
    case "already_decided": return { status: 409, body: { error: `This case is already '${r.status ?? "decided"}'.`, code: "AML_CASE_DECIDED" } };
    case "not_found": return { status: 404, body: { error: "AML case not found", code: "AML_CASE_NOT_FOUND" } };
    case "no_change": return { status: 409, body: { error: "The case is already in that status.", code: "AML_CASE_DECIDED" } };
    case "reason_required": return { status: 400, body: { error: "A reason is required to change a case.", code: "AML_REASON_REQUIRED" } };
    case "invalid_status": return { status: 400, body: { error: "That status is not a valid decision.", code: "AML_RESOLUTION_INVALID" } };
    case "unavailable": return { status: 503, body: { error: "The case-history function is not installed in this environment, so the case was NOT changed.", code: "AML_TRANSITION_UNAVAILABLE" } };
    default: return { status: 500, body: { error: "The case could not be changed and was left as it was. Try again.", code: "AML_TRANSITION_FAILED" } };
  }
}
