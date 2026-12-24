import { useState } from "react";
import { Link } from "react-router-dom";
import { apiRequest } from "../lib/apiClient";
import { useLoad } from "../lib/useLoad";
import { ago } from "../lib/format";
import { Card, Badge } from "../components/Card";
import { Pager } from "../components/Pager";
import { PageHeader, ErrorBanner, Empty, Loading, th, td, inputCls, btnCls } from "../components/ui";

type User = { user_id: string; full_name: string; phone_number: string; kyc_tier: number; kyc_status: string; account_status: string; created_at: string };

export function PeoplePage() {
  const [term, setTerm] = useState("");
  const [applied, setApplied] = useState("");
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const { data, loading, error } = useLoad(() => {
    const qs = new URLSearchParams({ page: String(page), limit: "25" });
    if (applied) qs.set("search", applied);
    if (status) qs.set("status", status);
    return apiRequest<{ users: User[]; total: number; page: number; limit: number }>(`/admin/users?${qs.toString()}`);
  }, [applied, status, page]);

  return (
    <div className="p-8 max-w-6xl">
      <PageHeader title="People" subtitle="Find a customer, then see their money, behaviour, trust and Financial Identity together." />
      <Card>
        <form className="flex flex-wrap gap-3 mb-4" onSubmit={(e) => { e.preventDefault(); setPage(1); setApplied(term.trim()); }}>
          <input className={`${inputCls} w-72`} placeholder="Name or phone number" value={term} onChange={(e) => setTerm(e.target.value)} />
          <select className={inputCls} value={status} onChange={(e) => { setPage(1); setStatus(e.target.value); }}>
            <option value="">Any status</option><option value="active">Active</option><option value="frozen">Frozen</option><option value="pending">Pending</option>
          </select>
          <button className={btnCls} type="submit">Search</button>
        </form>
        <ErrorBanner error={error} />
        {loading && !data ? <Loading /> : !data || data.users.length === 0 ? <Empty text="No people match." /> : (
          <>
            <table className="w-full text-sm">
              <thead><tr><th className={th}>Name</th><th className={th}>Phone</th><th className={th}>KYC</th><th className={th}>Status</th><th className={th}>Joined</th><th className={th}></th></tr></thead>
              <tbody>
                {data.users.map((u) => (
                  <tr key={u.user_id} className="border-t border-gray-50">
                    <td className={`${td} font-semibold`}>{u.full_name}</td><td className={td}>{u.phone_number}</td>
                    <td className={td}>Tier {u.kyc_tier} <span className="text-xs text-chiuba-text-secondary">({u.kyc_status})</span></td>
                    <td className={td}><Badge tone={u.account_status === "active" ? "green" : "red"}>{u.account_status}</Badge></td>
                    <td className={td}>{ago(u.created_at)}</td>
                    <td className={td}><Link className="text-chiuba-green-dark font-semibold" to={`/people/${u.user_id}`}>Open →</Link></td>
                  </tr>
                ))}
              </tbody>
            </table>
            <Pager page={data.page} limit={data.limit} total={data.total} onChange={setPage} />
          </>
        )}
      </Card>
    </div>
  );
}
