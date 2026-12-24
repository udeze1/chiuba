import { Link } from "react-router-dom";
import { apiRequest } from "../lib/apiClient";
import { useLoad } from "../lib/useLoad";
import { naira, when } from "../lib/format";
import { Card, Badge } from "../components/Card";
import { PageHeader, ErrorBanner, Empty, Loading, th, td } from "../components/ui";

type PlatformAcct = { role: string; label: string; account: { id: string; balance: number; account_number: string | null } | null };
type Batch = Record<string, unknown> & { id: string; status?: string; batch_date?: string; total_amount?: number; total_transactions?: number };

// CHiUBA's own ledger accounts, and the settlement batches transactions are
// grouped into. chiuba_operating is allowed to go negative: it is CHiUBA's own
// net position (fee revenue in, platform expenses such as referral rewards out).
export function SettlementPage() {
  const accts = useLoad(() => apiRequest<{ accounts: PlatformAcct[] }>("/admin/ops/platform-accounts"), []);
  const batches = useLoad(() => apiRequest<{ batches: Batch[] }>("/admin/settlement/batches"), []);

  return (
    <div className="p-8 max-w-6xl">
      <PageHeader title="Platform accounts & settlement" subtitle="CHiUBA's own ledger accounts and settlement batches." />
      <ErrorBanner error={accts.error ?? batches.error} />
      <Card title="Platform accounts">
        {accts.loading && !accts.data ? <Loading /> : (
          <table className="w-full text-sm"><thead><tr><th className={th}>Account</th><th className={th}>Balance</th><th className={th}>Number</th><th className={th}></th></tr></thead><tbody>
            {(accts.data?.accounts ?? []).map((a) => (
              <tr key={a.role} className="border-t border-gray-50">
                <td className={td}>{a.label}</td>
                <td className={`${td} font-semibold`}>{a.account ? naira(a.account.balance) : <Badge tone="red">account missing</Badge>}</td>
                <td className={`${td} font-mono text-xs`}>{a.account?.account_number ?? "—"}</td>
                <td className={td}>{a.account && <Link className="text-chiuba-green-dark font-semibold" to={`/money/accounts/${a.account.id}`}>Ledger →</Link>}</td>
              </tr>
            ))}
          </tbody></table>
        )}
      </Card>
      <div className="mt-6"><Card title="Settlement batches">
        {batches.loading && !batches.data ? <Loading /> : !batches.data || batches.data.batches.length === 0 ? <Empty text="No settlement batches recorded." /> : (
          <table className="w-full text-sm"><thead><tr><th className={th}>Date</th><th className={th}>Status</th><th className={th}>Amount</th><th className={th}>Transactions</th><th className={th}>Created</th></tr></thead><tbody>
            {batches.data.batches.map((b) => (
              <tr key={b.id} className="border-t border-gray-50">
                <td className={td}>{String(b.batch_date ?? "—")}</td>
                <td className={td}><Badge tone={b.status === "settled" ? "green" : "yellow"}>{String(b.status ?? "—")}</Badge></td>
                <td className={td}>{b.total_amount !== undefined ? naira(Number(b.total_amount)) : "—"}</td>
                <td className={td}>{String(b.total_transactions ?? "—")}</td>
                <td className={td}>{when(String(b.created_at ?? ""))}</td>
              </tr>
            ))}
          </tbody></table>
        )}
      </Card></div>
    </div>
  );
}
