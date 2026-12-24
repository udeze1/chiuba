import { useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { apiRequest, ApiError } from "../lib/apiClient";
import { useLoad } from "../lib/useLoad";
import { naira, when, shortId } from "../lib/format";
import { Card, Badge, StatTile } from "../components/Card";
import { Pager } from "../components/Pager";
import { PageHeader, ErrorBanner, Empty, Loading, th, td, btnCls } from "../components/ui";

type Account = { id: string; account_type: string; owner_type: string; owner_id: string | null; account_number: string | null; balance: number; account_status: string; currency: string; created_at: string };
type Entry = { id: string; transaction_id: string; entry_type: "debit" | "credit"; amount: number; balance_before: number; balance_after: number; description: string | null; created_at: string };
type Result = { account: Account; owner: { user_id: string; full_name: string | null; phone_number: string | null } | null; entries: Entry[]; total: number; page: number; limit: number };
type Chain = { valid: boolean; checkedCount: number; firstBrokenEntryId: string | null };

export function LedgerAccountPage() {
  const { accountId } = useParams();
  const [params, setParams] = useSearchParams();
  const page = Number(params.get("page") ?? "1") || 1;
  const { data, loading, error } = useLoad(() => apiRequest<Result>(`/admin/ops/accounts/${accountId}?page=${page}&limit=50`), [accountId, page]);
  const [chain, setChain] = useState<Chain | null>(null);
  const [chainError, setChainError] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);

  async function verify() {
    setVerifying(true); setChain(null); setChainError(null);
    try { setChain(await apiRequest<Chain>(`/admin/ledger/${accountId}/verify-chain`)); }
    catch (e) { setChainError(e instanceof ApiError ? e.message : "Verification failed."); }
    finally { setVerifying(false); }
  }

  if (loading && !data) return <div className="p-8"><Loading /></div>;
  if (!data) return <div className="p-8"><ErrorBanner error={error ?? "Account not found."} /></div>;
  const a = data.account;
  const chainOk = chain?.valid;

  return (
    <div className="p-8 max-w-6xl">
      <PageHeader title={`${a.account_type} account`} subtitle={a.id}
        action={<button className={btnCls} onClick={verify} disabled={verifying}>{verifying ? "Verifying…" : "Verify hash chain"}</button>} />
      <ErrorBanner error={error ?? chainError} />
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-6">
        <StatTile label="Balance" value={naira(a.balance)} tone="green" />
        <StatTile label="Status" value={a.account_status} />
        <StatTile label="Owner" value={data.owner?.full_name ?? a.owner_type} hint={data.owner?.phone_number ?? undefined} />
        <StatTile label="Ledger entries" value={data.total.toLocaleString()} />
      </div>
      {chain && (
        <div className={`mb-6 rounded-xl border px-4 py-3 text-sm font-semibold ${chainOk ? "bg-chiuba-green-light border-chiuba-green-border text-chiuba-green-dark" : "bg-chiuba-red-light border-red-200 text-chiuba-red"}`}>
          {chainOk ? `Hash chain verified: ${chain.checkedCount.toLocaleString()} entries, none altered.` : `HASH CHAIN BROKEN at entry ${chain.firstBrokenEntryId ?? "unknown"} (checked ${chain.checkedCount.toLocaleString()}). Investigate immediately.`}
        </div>
      )}
      <Card title="Ledger entries (newest first)">
        {data.entries.length === 0 ? <Empty text="This account has no ledger entries." /> : (
          <>
            <table className="w-full text-sm">
              <thead><tr><th className={th}>When</th><th className={th}>Type</th><th className={th}>Amount</th><th className={th}>Balance after</th><th className={th}>Description</th><th className={th}>Transaction</th></tr></thead>
              <tbody>
                {data.entries.map((e) => (
                  <tr key={e.id} className="border-t border-gray-50">
                    <td className={`${td} text-chiuba-text-secondary`}>{when(e.created_at)}</td>
                    <td className={td}><Badge tone={e.entry_type === "credit" ? "green" : "gray"}>{e.entry_type}</Badge></td>
                    <td className={`${td} font-semibold`}>{naira(e.amount)}</td>
                    <td className={td}>{naira(e.balance_after)}</td>
                    <td className={td}>{e.description ?? "—"}</td>
                    <td className={td}><Link className="text-chiuba-green-dark font-semibold" to={`/money/transactions/${e.transaction_id}`}>{shortId(e.transaction_id)}</Link></td>
                  </tr>
                ))}
              </tbody>
            </table>
            <Pager page={data.page} limit={data.limit} total={data.total} onChange={(p) => setParams({ page: String(p) })} />
          </>
        )}
      </Card>
    </div>
  );
}
