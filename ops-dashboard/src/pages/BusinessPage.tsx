import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { ResponsiveContainer, ComposedChart, Bar, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend } from "recharts";
import { apiRequest } from "../lib/apiClient";
import { useLoad } from "../lib/useLoad";
import { naira } from "../lib/format";
import { Card } from "../components/Card";
import { MetricCard, type Metric } from "../components/MetricCard";
import { PageHeader, ErrorBanner, Empty, Loading, Tabs, th, td } from "../components/ui";

type Cat = { key: string; label: string; question: string };
type Exec = { period: string; periodLabel: string; generatedAt: string; periods: string[]; categories: Cat[]; sections: { question: string; metrics: Metric[] }[]; completeness: { total: number; available: number; unavailable: number } };
type CategoryData = { category: string; period: string; periodLabel: string; generatedAt: string; metrics: Metric[]; breakdowns: Record<string, any>; notes: string[] };
type Series = { series: { date: string; tpv: number; transactions: number; revenue: number; newUsers: number }[] };

const PERIOD_LABEL: Record<string, string> = { day: "24 hours", week: "7 days", month: "30 days", year: "12 months" };

function PeriodPicker({ period, onChange }: { period: string; onChange: (p: string) => void }) {
  return (
    <div className="inline-flex rounded-xl border border-gray-200 bg-white p-1">
      {["day", "week", "month", "year"].map((p) => (
        <button key={p} onClick={() => onChange(p)} className={`rounded-lg px-3 py-1.5 text-sm font-semibold ${period === p ? "bg-chiuba-green-light text-chiuba-green-dark" : "text-chiuba-text-secondary"}`}>{PERIOD_LABEL[p]}</button>
      ))}
    </div>
  );
}

// "Are we growing into a valuable, trusted and economically sustainable group-finance business?"
// The home page shows the handful of numbers that answer it; each category page goes deeper.
export function BusinessPage() {
  const { category } = useParams();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const period = params.get("period") ?? "month";
  const setPeriod = (p: string) => setParams({ period: p });

  const exec = useLoad(() => apiRequest<Exec>(`/admin/ops/business/executive?period=${period}`), [period]);
  const cats = exec.data?.categories ?? [];

  return (
    <div className="p-8 max-w-7xl">
      <PageHeader title="Business" subtitle="Is CHiUBA growing into a valuable, trusted and economically sustainable group-finance business?" action={<PeriodPicker period={period} onChange={setPeriod} />} />
      <Tabs active={category ?? "overview"} onChange={(k) => navigate(k === "overview" ? `/business?period=${period}` : `/business/${k}?period=${period}`)}
        tabs={[{ key: "overview", label: "Overview" }, ...cats.map((c) => ({ key: c.key, label: c.label }))]} />
      {!category ? <Overview exec={exec} period={period} /> : <CategoryView category={category} period={period} question={cats.find((c) => c.key === category)?.question} />}
    </div>
  );
}

function Overview({ exec, period }: { exec: ReturnType<typeof useLoad<Exec>>; period: string }) {
  const series = useLoad(() => apiRequest<Series>(`/admin/ops/business/series?days=${period === "year" ? 90 : period === "month" ? 30 : 14}`), [period]);
  if (exec.loading && !exec.data) return <Loading />;
  if (!exec.data) return <ErrorBanner error={exec.error ?? "Could not load the business view."} />;
  const e = exec.data;
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-3 text-sm text-chiuba-text-secondary">
        <span>Showing the {e.periodLabel}, compared with the {PERIOD_LABEL[period]} before.</span>
        <span>·</span>
        <span>{e.completeness.available} of {e.completeness.total} headline metrics can be computed now; {e.completeness.unavailable} are waiting for data or inputs.</span>
        <Link className="font-semibold text-chiuba-green-dark" to="/business/inputs">Enter business inputs →</Link>
      </div>
      <ErrorBanner error={exec.error} />
      {e.sections.map((s) => (
        <div key={s.question} className="mb-6">
          <h2 className="text-sm font-bold text-chiuba-text mb-2">{s.question}</h2>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">{s.metrics.map((m) => <MetricCard key={m.key} m={m} />)}</div>
        </div>
      ))}
      <Card title="Money moving and what we kept (daily)">
        {series.loading && !series.data ? <Loading /> : !series.data || series.data.series.length === 0 ? <Empty text="No data." /> : (
          <div style={{ width: "100%", height: 280 }}>
            <ResponsiveContainer>
              <ComposedChart data={series.data.series}>
                <CartesianGrid strokeDasharray="3 3" stroke="#eee" />
                <XAxis dataKey="date" tick={{ fontSize: 11 }} tickFormatter={(d) => String(d).slice(5)} />
                <YAxis yAxisId="l" tick={{ fontSize: 11 }} tickFormatter={(v) => (v >= 1e6 ? `${(v / 1e6).toFixed(0)}M` : v >= 1e3 ? `${(v / 1e3).toFixed(0)}k` : String(v))} />
                <YAxis yAxisId="r" orientation="right" tick={{ fontSize: 11 }} />
                <Tooltip formatter={(v, n) => (n === "Transactions" ? [String(v), n] : [naira(Number(v)), n])} />
                <Legend />
                <Bar yAxisId="l" dataKey="tpv" name="TPV" fill="#07B33B" radius={[4, 4, 0, 0]} />
                <Line yAxisId="r" dataKey="revenue" name="Gross revenue" stroke="#B45309" strokeWidth={2} dot={false} />
                <Line yAxisId="r" dataKey="transactions" name="Transactions" stroke="#6B7280" strokeWidth={1.5} dot={false} />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        )}
        <div className="text-xs text-chiuba-text-secondary mt-2">Days are Africa/Lagos days. Revenue is fees that reached the operating ledger account.</div>
      </Card>
    </>
  );
}

function CategoryView({ category, period, question }: { category: string; period: string; question?: string }) {
  const { data, loading, error } = useLoad(() => apiRequest<CategoryData>(`/admin/ops/business/category/${category}?period=${period}`), [category, period]);
  if (loading && !data) return <Loading />;
  if (!data) return <ErrorBanner error={error ?? "Could not load this category."} />;
  const b = data.breakdowns;
  return (
    <>
      <div className="mb-4 text-sm text-chiuba-text-secondary">{question} · {data.periodLabel}</div>
      <ErrorBanner error={error} />
      <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-4 gap-3 mb-6">{data.metrics.map((m) => <MetricCard key={m.key} m={m} />)}</div>
      {data.notes.map((n) => <div key={n} className="mb-3 text-xs text-chiuba-text-secondary">{n}</div>)}

      {category === "engagement" && b.cohortMatrix?.length > 0 && <CohortMatrix rows={b.cohortMatrix} />}
      {category === "money" && b.byProduct && (
        <Card title="Volume by product">
          <table className="w-full text-sm"><thead><tr><th className={th}>Product</th><th className={th}>Volume</th><th className={th}>Transactions</th><th className={th}>Previous period</th></tr></thead><tbody>
            {b.byProduct.map((p: any) => <tr key={p.type} className="border-t border-gray-50"><td className={td}>{p.type}</td><td className={`${td} font-semibold`}>{naira(p.volume)}</td><td className={td}>{p.count}</td><td className={td}>{naira(p.previousVolume)}</td></tr>)}
          </tbody></table>
        </Card>
      )}
      {category === "revenue" && b.byFeeType && Object.keys(b.byFeeType).length > 0 && (
        <Card title="Revenue by fee type"><table className="w-full text-sm"><tbody>{Object.entries<number>(b.byFeeType).map(([k, v]) => <tr key={k} className="border-t border-gray-50 first:border-0"><td className={td}>{k}</td><td className={`${td} font-semibold`}>{naira(v)}</td></tr>)}</tbody></table></Card>
      )}
      {category === "risk" && b.trustDistribution && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <Card title="Trust bands today">
            <table className="w-full text-sm"><tbody>{(b.bandOrder as string[]).map((k) => <tr key={k} className="border-t border-gray-50 first:border-0"><td className={`${td} capitalize`}>{k}</td><td className={`${td} font-semibold`}>{b.trustDistribution[k] ?? 0}</td></tr>)}</tbody></table>
          </Card>
          <Card title="Movement between bands (start of period to now)">
            {b.bandMovement?.length ? <table className="w-full text-sm"><thead><tr><th className={th}>From</th><th className={th}>To</th><th className={th}>Users</th></tr></thead><tbody>{b.bandMovement.map((r: any, i: number) => <tr key={i} className="border-t border-gray-50"><td className={`${td} capitalize`}>{r.from}</td><td className={`${td} capitalize`}>{r.to}</td><td className={td}>{r.users}</td></tr>)}</tbody></table> : <Empty text="No movement data." />}
          </Card>
        </div>
      )}
      {category === "groups" && (
        <Card title="Top groups by contribution volume (open one to see its economics)">
          {!b.topGroups?.length ? <Empty text="No contributions were paid in this period." /> : (
            <table className="w-full text-sm"><thead><tr><th className={th}>Group</th><th className={th}>Members</th><th className={th}>Contributions</th><th className={th}>Volume</th><th className={th}></th></tr></thead><tbody>
              {b.topGroups.map((g: any) => <tr key={g.group_id} className="border-t border-gray-50"><td className={td}>{g.name}</td><td className={td}>{g.current_member_count}</td><td className={td}>{g.contributions}</td><td className={`${td} font-semibold`}>{naira(g.volume)}</td><td className={td}><Link className="text-chiuba-green-dark font-semibold" to={`/business/groups/${g.group_id}`}>Economics →</Link></td></tr>)}
            </tbody></table>
          )}
        </Card>
      )}
      {(category === "growth" || category === "groups") && b[category === "growth" ? "groupLocations" : "locations"]?.length > 0 && (
        <div className="mt-6"><Card title="Where groups are (as stated by group leaders)">
          <table className="w-full text-sm"><tbody>{b[category === "growth" ? "groupLocations" : "locations"].map((l: any) => <tr key={l.location} className="border-t border-gray-50 first:border-0"><td className={td}>{l.location}</td><td className={td}>{l.groups} groups</td></tr>)}</tbody></table>
        </Card></div>
      )}
      {category === "company" && b.tablesReady === false && <ErrorBanner error="The finance input tables are not set up in this database yet." />}
      {category === "quality" && b.providerMode === "mock" && <div className="mt-4 text-xs text-amber-700">The payment provider is in mock mode: provider failure and latency need live access.</div>}
    </>
  );
}

function CohortMatrix({ rows }: { rows: { cohort: string; size: number; active: Record<string, number> }[] }) {
  const maxK = Math.max(...rows.map((r) => Math.max(0, ...Object.keys(r.active).map(Number))));
  return (
    <Card title="Cohort retention: share of each signup month who transacted in each later month">
      <div className="overflow-x-auto"><table className="text-sm"><thead><tr><th className={th}>Signup month</th><th className={th}>Users</th>{Array.from({ length: maxK + 1 }, (_, k) => <th key={k} className={th}>{k === 0 ? "Month 0" : `+${k}`}</th>)}</tr></thead><tbody>
        {rows.map((r) => <tr key={r.cohort} className="border-t border-gray-50"><td className={td}>{r.cohort}</td><td className={td}>{r.size}</td>
          {Array.from({ length: maxK + 1 }, (_, k) => { const n = r.active[String(k)]; const pct = n === undefined ? null : n / r.size; return <td key={k} className={td}>{pct === null ? <span className="text-gray-300">–</span> : <span className="rounded px-2 py-0.5 text-xs font-bold" style={{ background: `rgba(7,179,59,${Math.min(0.6, 0.08 + pct)})` }}>{Math.round(pct * 100)}%</span>}</td>; })}</tr>)}
      </tbody></table></div>
      <div className="text-xs text-chiuba-text-secondary mt-2">A dash means nobody from that cohort transacted in that month (or the month has not happened yet).</div>
    </Card>
  );
}

