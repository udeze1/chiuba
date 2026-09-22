import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { apiRequest, ApiError } from "../lib/apiClient";
import { Card, Badge } from "../components/Card";

// AI Operational Layer V1, Phase 3 — Existing Operational Dashboard
// Integration (docs/AI_OPERATIONAL_LAYER_V1_ARCHITECTURE.md Section 9).
// Mirrors TicketsListPage/TicketDetailPage's exact existing shape, per the
// architecture doc — this is the one page genuinely AI-specific, for
// findings that don't map cleanly onto any single existing page (e.g. a
// cross-domain correlation, or a finding about an admin's own activity).
// This page is a pure read/acknowledge surface — it never lets an operator
// take a money-moving or account-restricting action from here; those
// remain on their own existing pages (AML Cases, Fraud Flags, STR Reports,
// User Detail), unchanged.

type AiFinding = {
  id: string;
  domain: "reconciliation" | "fraud_aml" | "trust" | "security";
  finding_type: string;
  severity: "informational" | "notable" | "high" | "critical";
  entity_type: string | null;
  entity_id: string | null;
  narrative: string;
  status: "open" | "acknowledged" | "escalated" | "dismissed" | "resolved" | "validation_failed" | "analysis_failed";
  created_at: string;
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

const DOMAIN_LABEL: Record<string, string> = {
  reconciliation: "Reconciliation / Treasury",
  fraud_aml: "Fraud & AML",
  trust: "Trust",
  security: "Security",
};

export function AiFindingsListPage() {
  const navigate = useNavigate();
  const [findings, setFindings] = useState<AiFinding[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [domain, setDomain] = useState("");
  const [status, setStatus] = useState("open");
  const [severity, setSeverity] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (domain) params.set("domain", domain);
      if (status) params.set("status", status);
      if (severity) params.set("severity", severity);
      const res = await apiRequest<{ findings: AiFinding[]; count: number }>(`/admin/ai-findings?${params.toString()}`);
      setFindings(res.findings);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't load AI findings.");
    } finally {
      setLoading(false);
    }
  }, [domain, status, severity]);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <div className="p-8 max-w-6xl">
      <div className="mb-6">
        <h1 className="text-2xl font-extrabold text-chiuba-text">AI Findings</h1>
        <p className="text-sm text-chiuba-text-secondary mt-0.5">
          Read-only investigation output from the AI Operational Layer. Every finding is evidence-backed and traceable — the AI never
          moves money, changes a score, or restricts an account; only ops actions on the source systems below do that.
        </p>
      </div>

      <Card>
        <div className="flex flex-wrap items-center gap-3 mb-4">
          <select value={domain} onChange={(e) => setDomain(e.target.value)} className="rounded-lg border border-gray-200 text-sm px-3 py-2 font-medium text-chiuba-text">
            <option value="">All domains</option>
            <option value="reconciliation">Reconciliation / Treasury</option>
            <option value="fraud_aml">Fraud & AML</option>
            <option value="trust">Trust</option>
            <option value="security">Security</option>
          </select>
          <select value={status} onChange={(e) => setStatus(e.target.value)} className="rounded-lg border border-gray-200 text-sm px-3 py-2 font-medium text-chiuba-text">
            <option value="">All statuses</option>
            <option value="open">Open</option>
            <option value="acknowledged">Acknowledged</option>
            <option value="escalated">Escalated</option>
            <option value="dismissed">Dismissed</option>
            <option value="resolved">Resolved</option>
            <option value="validation_failed">Validation failed</option>
            <option value="analysis_failed">Analysis failed</option>
          </select>
          <select value={severity} onChange={(e) => setSeverity(e.target.value)} className="rounded-lg border border-gray-200 text-sm px-3 py-2 font-medium text-chiuba-text">
            <option value="">All severities</option>
            <option value="critical">Critical</option>
            <option value="high">High</option>
            <option value="notable">Notable</option>
            <option value="informational">Informational</option>
          </select>
        </div>

        {error && <div className="mb-4 rounded-xl bg-chiuba-red-light border border-red-200 px-4 py-3 text-sm text-chiuba-red">{error}</div>}

        {loading ? (
          <div className="py-12 text-center text-sm text-chiuba-text-secondary">Loading…</div>
        ) : findings.length === 0 ? (
          <div className="py-12 text-center text-sm text-chiuba-text-secondary">No AI findings match these filters.</div>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs font-bold uppercase tracking-wide text-gray-400 border-b border-gray-100">
                <th className="pb-2 pr-3">Finding</th>
                <th className="pb-2 pr-3">Domain</th>
                <th className="pb-2 pr-3">Entity</th>
                <th className="pb-2 pr-3">Severity</th>
                <th className="pb-2 pr-3">Status</th>
                <th className="pb-2">Created</th>
              </tr>
            </thead>
            <tbody>
              {findings.map((f) => (
                <tr
                  key={f.id}
                  onClick={() => navigate(`/ai-findings/${f.id}`)}
                  className="border-b border-gray-50 last:border-0 hover:bg-chiuba-green-light/40 cursor-pointer transition-colors"
                >
                  <td className="py-3 pr-3">
                    <div className="font-semibold text-chiuba-text">{f.finding_type}</div>
                    <div className="text-xs text-chiuba-text-secondary line-clamp-1 max-w-md">{f.narrative}</div>
                  </td>
                  <td className="py-3 pr-3 text-chiuba-text-secondary">{DOMAIN_LABEL[f.domain] ?? f.domain}</td>
                  <td className="py-3 pr-3 text-chiuba-text-secondary">{f.entity_type ? `${f.entity_type}:${f.entity_id}` : "—"}</td>
                  <td className="py-3 pr-3"><Badge tone={SEVERITY_TONE[f.severity] ?? "gray"}>{f.severity}</Badge></td>
                  <td className="py-3 pr-3"><Badge tone={STATUS_TONE[f.status] ?? "gray"}>{f.status.replace(/_/g, " ")}</Badge></td>
                  <td className="py-3 text-chiuba-text-secondary">{new Date(f.created_at).toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  );
}
