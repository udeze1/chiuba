import { Link, useParams } from "react-router-dom";
import { apiRequest } from "../lib/apiClient";
import { useLoad } from "../lib/useLoad";
import { ago } from "../lib/format";
import { Card } from "../components/Card";
import { PageHeader, ErrorBanner, Empty, Loading, StatusPill, th, td, type CheckStatus } from "../components/ui";

// Read-only drill-down behind the money-control checks on the Command Center. For one check: the ten plain-language answers a founder needs, then the underlying rows.
// Nothing on this page changes anything. A check that could not be measured says "Unknown"; it is never shown as healthy.

type ListItem = { key: string; label: string; status: CheckStatus; summary: string; asOf: string | null };
type Answers = { whatHappened: string; whyItMatters: string; customerMoneyAffected: string; amount: string; currentStatus: string; alreadyDone: string; evidence: string; actionRequired: string; whoCanAct: string; resolved: string };
type Drilldown = { key: string; label: string; status: CheckStatus; asOf: string | null; answers: Answers; columns: string[]; items: Array<Record<string, string | number | null>>; note?: string };

const QUESTIONS: Array<[keyof Answers, string]> = [
  ["whatHappened", "1. What happened?"], ["whyItMatters", "2. Why does it matter?"], ["customerMoneyAffected", "3. Is customer money affected?"], ["amount", "4. What amount is involved?"],
  ["currentStatus", "5. What is the current status?"], ["alreadyDone", "6. What has already been done?"], ["evidence", "7. What evidence supports this?"],
  ["actionRequired", "8. What action is required?"], ["whoCanAct", "9. Who is authorised to take it?"], ["resolved", "10. Has it actually been resolved?"],
];
const heading = (c: string) => c.replace(/([A-Z])/g, " $1").replace(/^./, (x) => x.toUpperCase());
const cell = (v: string | number | null, col: string) => (v === null || v === "" ? "—" : typeof v === "number" && /amount|received|paid|requested|confirmed/i.test(col) ? `₦${Math.round(v).toLocaleString("en-NG")}` : String(v));

function Index() {
  const { data, loading, error, reload } = useLoad(() => apiRequest<{ checks: ListItem[]; generatedAt: string }>("/admin/money-integrity/drilldown"), []);
  return (
    <div className="p-8 max-w-6xl">
      <PageHeader title="Money controls" subtitle="Every financial control, in plain language. Open one to see what happened, whether customer money is affected, what has been done and what is needed. Read-only." action={<button onClick={() => void reload()} className="text-xs font-semibold text-chiuba-green-dark">↻ Refresh</button>} />
      <ErrorBanner error={error} />
      {loading && !data ? <Loading /> : !data ? null : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {data.checks.map((c) => (
            <Link key={c.key} to={`/money/controls/${c.key}`} className="block rounded-2xl border border-chiuba-green-border bg-white p-4 hover:bg-chiuba-green-light">
              <div className="flex items-center justify-between mb-1"><span className="font-bold text-chiuba-text">{c.label}</span><StatusPill status={c.status} /></div>
              <div className="text-sm text-chiuba-text-secondary">{c.summary}</div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}

function Detail({ k }: { k: string }) {
  const { data, loading, error } = useLoad(() => apiRequest<{ drilldown: Drilldown }>(`/admin/money-integrity/drilldown/${encodeURIComponent(k)}`), [k]);
  const d = data?.drilldown;
  return (
    <div className="p-8 max-w-6xl">
      <div className="mb-2 text-sm"><Link to="/money/controls" className="font-semibold text-chiuba-green-dark">← All money controls</Link></div>
      <PageHeader title={d?.label ?? "Money control"} subtitle={d ? `Measured ${ago(d.asOf)}` : undefined} />
      <ErrorBanner error={error} />
      {loading && !d ? <Loading /> : !d ? null : (
        <>
          <Card title="At a glance" action={<StatusPill status={d.status} />}>
            <dl className="grid grid-cols-1 gap-y-3 text-sm">
              {QUESTIONS.map(([key, q]) => (
                <div key={key}><dt className="text-xs font-bold uppercase tracking-wide text-gray-400">{q}</dt><dd className="text-chiuba-text">{d.answers[key]}</dd></div>
              ))}
            </dl>
            {d.status === "unknown" && <div className="mt-3 rounded-lg bg-yellow-50 border border-yellow-200 px-3 py-2 text-sm font-semibold text-yellow-800">This could not be measured. It must not be assumed to be fine.</div>}
          </Card>
          <div className="h-4" />
          <Card title={`What is behind it (${d.items.length})`}>
            {d.note && <div className="mb-3 text-sm text-chiuba-text-secondary">{d.note}</div>}
            {d.items.length === 0 ? <Empty text={d.status === "ok" ? "Nothing to show: this control is clean." : d.columns.length === 0 ? "There is no data to list for this control." : "No rows."} /> : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead><tr>{d.columns.map((c) => <th key={c} className={th}>{heading(c)}</th>)}</tr></thead>
                  <tbody>{d.items.map((row, i) => <tr key={i} className="border-t border-gray-50">{d.columns.map((c) => <td key={c} className={td}>{cell(row[c] ?? null, c)}</td>)}</tr>)}</tbody>
                </table>
              </div>
            )}
          </Card>
        </>
      )}
    </div>
  );
}

export function MoneyControlsPage() {
  const { key } = useParams();
  return key ? <Detail k={key} /> : <Index />;
}
