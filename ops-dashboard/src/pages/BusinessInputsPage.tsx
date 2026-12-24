import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { apiRequest, ApiError } from "../lib/apiClient";
import { useLoad } from "../lib/useLoad";
import { usePermissions } from "../lib/usePermissions";
import { naira } from "../lib/format";
import { Card } from "../components/Card";
import { PageHeader, ErrorBanner, Empty, Loading, th, td, inputCls, btnCls } from "../components/ui";

type Inputs = {
  tablesMissing: boolean;
  companyFinancials: { id: string; month: string; cash_balance: number | null; operating_expenses: number | null; forecast_revenue: number | null; forecast_expenses: number | null }[];
  marketingSpend: { id: string; period_start: string; period_end: string; channel: string; amount: number }[];
  providerCostRates: { id: string; transaction_type: string; fixed_fee: number; percent_fee: number; effective_from: string }[];
};

const TYPES = ["deposit", "withdrawal", "transfer", "contribution", "payout", "airtime", "data", "bill"];

// The figures only a person can supply. Until they are entered, the metrics that
// depend on them stay "Unavailable" rather than showing an invented number.
export function BusinessInputsPage() {
  const { can } = usePermissions();
  const { data, loading, error, reload } = useLoad(() => apiRequest<Inputs>("/admin/ops/business/inputs"), []);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const allowed = can("manage_finance_inputs");

  async function submit(e: FormEvent<HTMLFormElement>, path: string, shape: (f: FormData) => Record<string, unknown>) {
    e.preventDefault(); setMsg(null); setErr(null);
    const form = e.currentTarget;
    try {
      await apiRequest(`/admin/ops/business/inputs/${path}`, { method: "POST", body: shape(new FormData(form)) });
      setMsg("Saved."); form.reset(); await reload();
    } catch (x) { setErr(x instanceof ApiError ? x.message : "Could not save."); }
  }

  if (loading && !data) return <div className="p-8"><Loading /></div>;
  if (!data) return <div className="p-8"><ErrorBanner error={error ?? "Could not load."} /></div>;
  const v = (f: FormData, k: string) => String(f.get(k) ?? "").trim();

  return (
    <div className="p-8 max-w-6xl">
      <Link to="/business" className="text-sm font-semibold text-chiuba-green-dark">← Business</Link>
      <PageHeader title="Business inputs" subtitle="Figures the system cannot know: company finances, marketing spend and the payment provider's fees. Each entry is recorded in the audit trail." />
      {data.tablesMissing && <ErrorBanner error="The input tables are not set up in this database yet (migration 20261009150000). Entries cannot be saved until it is applied." />}
      {!allowed && <div className="mb-4 rounded-xl bg-chiuba-yellow-light border border-amber-200 px-4 py-3 text-sm text-amber-800 font-medium">You can see what has been entered. Entering figures needs the manage_finance_inputs permission.</div>}
      {msg && <div className="mb-4 rounded-xl bg-chiuba-green-light border border-chiuba-green-border px-4 py-3 text-sm font-semibold text-chiuba-green-dark">{msg}</div>}
      <ErrorBanner error={err} />

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card title="Company finances (one entry per month)">
          <p className="text-xs text-chiuba-text-secondary mb-3">Company money only. Customer wallet balances are not company cash. Entering a month again replaces it. Unlocks cash, burn, runway, margins, break-even and forecast vs actual.</p>
          {allowed && (
            <form className="grid grid-cols-2 gap-2 mb-4" onSubmit={(e) => submit(e, "company-financials", (f) => ({ month: v(f, "month"), cashBalance: v(f, "cash"), operatingExpenses: v(f, "opex"), forecastRevenue: v(f, "fr"), forecastExpenses: v(f, "fe") }))}>
              <input name="month" type="month" required className={inputCls} />
              <input name="cash" placeholder="Cash at month end ₦" className={inputCls} />
              <input name="opex" placeholder="Operating expenses ₦" className={inputCls} />
              <input name="fr" placeholder="Forecast revenue ₦" className={inputCls} />
              <input name="fe" placeholder="Forecast expenses ₦" className={inputCls} />
              <button className={btnCls} type="submit">Save month</button>
            </form>
          )}
          {data.companyFinancials.length === 0 ? <Empty text="Nothing entered yet." /> : (
            <table className="w-full text-sm"><thead><tr><th className={th}>Month</th><th className={th}>Cash</th><th className={th}>Expenses</th><th className={th}>Forecast rev.</th></tr></thead><tbody>
              {data.companyFinancials.map((r) => <tr key={r.id} className="border-t border-gray-50"><td className={td}>{String(r.month).slice(0, 7)}</td><td className={td}>{naira(r.cash_balance)}</td><td className={td}>{naira(r.operating_expenses)}</td><td className={td}>{naira(r.forecast_revenue)}</td></tr>)}
            </tbody></table>
          )}
        </Card>

        <Card title="Marketing spend">
          <p className="text-xs text-chiuba-text-secondary mb-3">Money spent to find users. Unlocks CAC, LTV:CAC and payback. Spend that straddles a reporting period is split by days.</p>
          {allowed && (
            <form className="grid grid-cols-2 gap-2 mb-4" onSubmit={(e) => submit(e, "marketing-spend", (f) => ({ periodStart: v(f, "start"), periodEnd: v(f, "end"), amount: v(f, "amount"), channel: v(f, "channel") || "all" }))}>
              <label className="text-xs text-chiuba-text-secondary">From<input name="start" type="date" required className={`${inputCls} w-full`} /></label>
              <label className="text-xs text-chiuba-text-secondary">To<input name="end" type="date" required className={`${inputCls} w-full`} /></label>
              <input name="amount" required placeholder="Amount ₦" className={inputCls} />
              <input name="channel" placeholder="Channel (optional)" className={inputCls} />
              <button className={btnCls} type="submit">Add spend</button>
            </form>
          )}
          {data.marketingSpend.length === 0 ? <Empty text="Nothing entered yet." /> : (
            <table className="w-full text-sm"><thead><tr><th className={th}>Period</th><th className={th}>Channel</th><th className={th}>Amount</th></tr></thead><tbody>
              {data.marketingSpend.map((r) => <tr key={r.id} className="border-t border-gray-50"><td className={td}>{r.period_start} → {r.period_end}</td><td className={td}>{r.channel}</td><td className={td}>{naira(r.amount)}</td></tr>)}
            </tbody></table>
          )}
        </Card>

        <div className="lg:col-span-2"><Card title="Payment-provider fees (what VFD charges CHiUBA)">
          <p className="text-xs text-chiuba-text-secondary mb-3">Per transaction type: a fixed fee plus a percentage of the amount. Use a negative number for commission earned. Unlocks provider cost, gross profit and margin, contribution margin, cost to serve, and group profitability. A margin is only shown once every transaction type that moved money has a rate.</p>
          {allowed && (
            <form className="grid grid-cols-2 md:grid-cols-5 gap-2 mb-4" onSubmit={(e) => submit(e, "provider-cost-rates", (f) => ({ transactionType: v(f, "type"), fixedFee: v(f, "fixed") || "0", percentFee: v(f, "pct") || "0", effectiveFrom: v(f, "from") || undefined }))}>
              <select name="type" required className={inputCls}>{TYPES.map((t) => <option key={t}>{t}</option>)}</select>
              <input name="fixed" placeholder="Fixed fee ₦" className={inputCls} />
              <input name="pct" placeholder="Percent of amount" className={inputCls} />
              <input name="from" type="date" className={inputCls} />
              <button className={btnCls} type="submit">Add rate</button>
            </form>
          )}
          {data.providerCostRates.length === 0 ? <Empty text="Nothing entered yet." /> : (
            <table className="w-full text-sm"><thead><tr><th className={th}>Type</th><th className={th}>Fixed fee</th><th className={th}>Percent</th><th className={th}>Effective from</th></tr></thead><tbody>
              {data.providerCostRates.map((r) => <tr key={r.id} className="border-t border-gray-50"><td className={td}>{r.transaction_type}</td><td className={td}>{naira(r.fixed_fee)}</td><td className={td}>{r.percent_fee}%</td><td className={td}>{r.effective_from}</td></tr>)}
            </tbody></table>
          )}
        </Card></div>
      </div>
    </div>
  );
}
