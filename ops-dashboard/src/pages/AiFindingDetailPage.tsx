import { useCallback, useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { apiRequest, ApiError } from "../lib/apiClient";
import { Card, Badge } from "../components/Card";

// AI Operational Layer V1, Phase 3 (architecture doc Section 9). Shows
// everything the architecture doc requires an operator be able to see:
// finding/domain, severity, status, explanation, evidence, affected
// entity, timestamps, source records, investigation details (model/prompt
// version), and escalation state. The four action buttons below are the
// ONLY mutations this page can ever cause — each touches only this
// finding's own status, logged through the same logAdminAction() audit
// trail as every other admin action platform-wide (see aiFindings.ts).

type EvidenceRef = { table: string; id: string };

// D3 (Read-Only Evidence Traceability) — the live-resolved shape returned by
// GET /admin/ai-findings/:id/evidence. Never has an editable field anywhere
// in this page: it is rendered as plain text below, nothing else.
type ResolvedEvidenceItem =
  | { table: string; id: string; resolved: true; record: Record<string, unknown> }
  | { table: string; id: string; resolved: false; reason: string };

type AiFinding = {
  id: string;
  domain: "reconciliation" | "fraud_aml" | "trust" | "security";
  finding_type: string;
  severity: "informational" | "notable" | "high" | "critical";
  entity_type: string | null;
  entity_id: string | null;
  evidence: EvidenceRef[];
  narrative: string;
  recommended_action: string | null;
  model_version: string | null;
  prompt_version: string | null;
  status: string;
  related_event_id: string | null;
  created_at: string;
  acknowledged_by: string | null;
  acknowledged_at: string | null;
  resolved_by: string | null;
  resolved_at: string | null;
  resolution_notes: string | null;
};

const SEVERITY_TONE: Record<string, "green" | "yellow" | "red" | "gray"> = {
  informational: "gray",
  notable: "yellow",
  high: "red",
  critical: "red",
};

const STATUS_TONE: Record<string, "green" | "yellow" | "red" | "gray"> = {
  open: "yellow",
  acknowledged: "gray",
  escalated: "red",
  dismissed: "gray",
  resolved: "green",
  validation_failed: "red",
  analysis_failed: "red",
};

export function AiFindingDetailPage() {
  const { findingId } = useParams<{ findingId: string }>();
  const navigate = useNavigate();
  const [finding, setFinding] = useState<AiFinding | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [evidence, setEvidence] = useState<ResolvedEvidenceItem[] | null>(null);
  const [evidenceError, setEvidenceError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<{ finding: AiFinding }>(`/admin/ai-findings/${findingId}`);
      setFinding(res.finding);

      // Evidence resolution is its own, best-effort call — a failure here
      // (e.g. a permission edge case, a transient error) must never hide the
      // finding itself, which already rendered above this point.
      try {
        const evRes = await apiRequest<{ evidence: ResolvedEvidenceItem[] }>(`/admin/ai-findings/${findingId}/evidence`);
        setEvidence(evRes.evidence);
        setEvidenceError(null);
      } catch (evErr) {
        setEvidence(null);
        setEvidenceError(evErr instanceof ApiError ? evErr.message : "Couldn't resolve evidence records.");
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't load this finding.");
    } finally {
      setLoading(false);
    }
  }, [findingId]);

  useEffect(() => {
    load();
  }, [load]);

  async function runAction(fn: () => Promise<unknown>) {
    setWorking(true);
    setActionError(null);
    try {
      await fn();
      await load();
      setReason("");
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : "Action failed.");
    } finally {
      setWorking(false);
    }
  }

  if (loading) return <div className="p-8 text-sm text-chiuba-text-secondary">Loading…</div>;
  if (error || !finding) return <div className="p-8 text-sm text-chiuba-red">{error ?? "Finding not found."}</div>;

  const isActionable = ["open", "acknowledged"].includes(finding.status);

  return (
    <div className="p-8 max-w-4xl">
      <button onClick={() => navigate("/ai-findings")} className="text-sm text-chiuba-text-secondary hover:text-chiuba-text mb-4">
        ← Back to AI Findings
      </button>

      <div className="flex items-start justify-between mb-6">
        <div>
          <h1 className="text-2xl font-extrabold text-chiuba-text">{finding.finding_type}</h1>
          <p className="text-sm text-chiuba-text-secondary mt-0.5">
            {finding.entity_type ? `${finding.entity_type}: ${finding.entity_id}` : "No specific entity"} · {new Date(finding.created_at).toLocaleString()}
          </p>
        </div>
        <div className="flex gap-2">
          <Badge tone={SEVERITY_TONE[finding.severity] ?? "gray"}>{finding.severity}</Badge>
          <Badge tone={STATUS_TONE[finding.status] ?? "gray"}>{finding.status.replace(/_/g, " ")}</Badge>
        </div>
      </div>

      <Card title="AI Explanation">
        <p className="text-sm text-chiuba-text whitespace-pre-wrap">{finding.narrative}</p>
        {finding.recommended_action && (
          <div className="mt-4 rounded-xl bg-chiuba-green-light border border-chiuba-green-border px-4 py-3 text-sm text-chiuba-green-dark">
            <span className="font-bold">Recommended:</span> {finding.recommended_action}
          </div>
        )}
      </Card>

      <div className="mt-4">
        <Card title={`Evidence (${finding.evidence.length} source record${finding.evidence.length === 1 ? "" : "s"})`}>
          <p className="text-xs text-chiuba-text-secondary mb-3">
            Read-only investigation output from the AI Operational Layer. Every finding is evidence-backed and traceable — the AI never
            fabricates a record — and each one below is re-fetched live from its real source table now, not a saved copy. Nothing here
            can be edited from this page; correcting an underlying record means going to its own page (AML Cases, Fraud Flags, STR
            Reports, User Detail).
          </p>
          {finding.evidence.length === 0 ? (
            <div className="text-sm text-chiuba-text-secondary">No evidence records were cited.</div>
          ) : evidenceError ? (
            <div className="text-sm text-chiuba-red">{evidenceError}</div>
          ) : !evidence ? (
            <div className="text-sm text-chiuba-text-secondary">Resolving evidence…</div>
          ) : (
            <ul className="space-y-3">
              {evidence.map((item, i) => (
                <li key={i} className="rounded-xl border border-gray-100 px-3 py-2.5">
                  <div className="text-sm font-mono text-chiuba-text-secondary mb-1.5">
                    <span className="text-chiuba-text font-semibold">{item.table}</span>:{item.id}
                  </div>
                  {item.resolved ? (
                    <dl className="space-y-1 text-xs">
                      {Object.entries(item.record).map(([key, value]) => (
                        <div key={key} className="flex gap-2 items-start">
                          <dt className="text-chiuba-text-secondary shrink-0">{key}:</dt>
                          <dd className="text-chiuba-text break-all min-w-0">
                            {value === null || value === undefined ? (
                              "—"
                            ) : typeof value === "object" ? (
                              <pre className="whitespace-pre-wrap font-mono">{JSON.stringify(value, null, 2)}</pre>
                            ) : (
                              String(value)
                            )}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  ) : (
                    <div className="text-xs text-chiuba-text-secondary italic">{item.reason}</div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <div className="mt-4">
        <Card title="Investigation Details">
          <div className="grid grid-cols-2 gap-3 text-sm">
            <div><span className="text-chiuba-text-secondary">Domain:</span> <span className="text-chiuba-text font-medium">{finding.domain}</span></div>
            <div><span className="text-chiuba-text-secondary">Model:</span> <span className="text-chiuba-text font-medium">{finding.model_version ?? "—"}</span></div>
            <div><span className="text-chiuba-text-secondary">Prompt version:</span> <span className="text-chiuba-text font-medium">{finding.prompt_version ?? "—"}</span></div>
            <div><span className="text-chiuba-text-secondary">Source event:</span> <span className="text-chiuba-text font-medium">{finding.related_event_id ?? "—"}</span></div>
            {finding.acknowledged_at && <div><span className="text-chiuba-text-secondary">Acknowledged:</span> <span className="text-chiuba-text font-medium">{new Date(finding.acknowledged_at).toLocaleString()}</span></div>}
            {finding.resolved_at && <div><span className="text-chiuba-text-secondary">Resolved:</span> <span className="text-chiuba-text font-medium">{new Date(finding.resolved_at).toLocaleString()}</span></div>}
          </div>
          {finding.resolution_notes && (
            <div className="mt-3 pt-3 border-t border-gray-100 text-sm">
              <span className="text-chiuba-text-secondary">Notes:</span> <span className="text-chiuba-text">{finding.resolution_notes}</span>
            </div>
          )}
        </Card>
      </div>

      {isActionable && (
        <div className="mt-4">
          <Card title="Take Action">
            <p className="text-xs text-chiuba-text-secondary mb-3">
              These actions only change this finding's own status — they never touch the underlying reconciliation run, AML case, fraud
              flag, trust score, or account. Take the real action on its own page (AML Cases, Fraud Flags, STR Reports, User Detail).
            </p>
            {actionError && <div className="mb-3 rounded-xl bg-chiuba-red-light border border-red-200 px-4 py-3 text-sm text-chiuba-red">{actionError}</div>}
            <textarea
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Reason / notes (required for dismiss and resolve)"
              className="w-full rounded-xl border border-gray-200 text-sm px-3 py-2 mb-3"
              rows={2}
            />
            <div className="flex flex-wrap gap-2">
              {finding.status === "open" && (
                <button
                  disabled={working}
                  onClick={() => runAction(() => apiRequest(`/admin/ai-findings/${finding.id}/acknowledge`, { method: "POST" }))}
                  className="rounded-xl bg-gray-100 text-chiuba-text text-sm font-semibold px-4 py-2 hover:bg-gray-200 disabled:opacity-50"
                >
                  Acknowledge
                </button>
              )}
              <button
                disabled={working}
                onClick={() => runAction(() => apiRequest(`/admin/ai-findings/${finding.id}/escalate`, { method: "POST", body: { reason: reason || undefined } }))}
                className="rounded-xl bg-chiuba-red-light text-chiuba-red border border-red-200 text-sm font-semibold px-4 py-2 hover:bg-red-100 disabled:opacity-50"
              >
                Escalate
              </button>
              <button
                disabled={working || !reason.trim()}
                onClick={() => runAction(() => apiRequest(`/admin/ai-findings/${finding.id}/dismiss`, { method: "POST", body: { reason } }))}
                className="rounded-xl bg-gray-100 text-chiuba-text text-sm font-semibold px-4 py-2 hover:bg-gray-200 disabled:opacity-50"
              >
                Dismiss
              </button>
              <button
                disabled={working || !reason.trim()}
                onClick={() => runAction(() => apiRequest(`/admin/ai-findings/${finding.id}/resolve`, { method: "POST", body: { notes: reason } }))}
                className="rounded-xl bg-chiuba-green-light text-chiuba-green-dark border border-chiuba-green-border text-sm font-semibold px-4 py-2 hover:bg-chiuba-green-light/70 disabled:opacity-50"
              >
                Resolve
              </button>
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}
