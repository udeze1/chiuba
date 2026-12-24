import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { apiRequest, ApiError } from "../lib/apiClient";
import { Card, Badge, StatTile } from "../components/Card";
import { Pager } from "../components/Pager";
import { useSupportAttention } from "../lib/useSupportAttention";

const PAGE_SIZE = 50;

type TicketRow = {
  id: string;
  ref: string;
  title: string;
  date: string;
  status: "Open" | "In Progress" | "Resolved" | "Closed";
  ticket_type: string;
  userId: string;
  assignedTo: string | null;
  priority: "high" | "normal" | "low" | null;
};

const STATUS_TONE: Record<string, "green" | "yellow" | "red" | "gray"> = {
  Open: "green",
  "In Progress": "yellow",
  Resolved: "gray",
  Closed: "gray",
};

const PRIORITY_TONE: Record<string, "green" | "yellow" | "red" | "gray"> = {
  high: "red",
  normal: "yellow",
  low: "gray",
};

export function TicketsListPage() {
  const navigate = useNavigate();
  const [tickets, setTickets] = useState<TicketRow[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState("");
  const attention = useSupportAttention();
  const waiting = new Map((attention?.tickets ?? []).map((a) => [a.ticketId, a]));
  const [sla, setSla] = useState<{ totalOpen: number; within_sla: number; at_risk: number; breached: number } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ limit: String(PAGE_SIZE), page: String(page) });
      if (status) params.set("status", status);
      const res = await apiRequest<{ tickets: TicketRow[]; total: number }>(`/support/admin/tickets?${params.toString()}`);
      setTickets(res.tickets);
      setTotal(res.total);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't load tickets.");
    } finally {
      setLoading(false);
    }
  }, [status, page]);

  useEffect(() => {
    load();
  }, [load]);

  // The SLA summary is independent of the page being viewed — fetch it once.
  useEffect(() => {
    apiRequest<{ totalOpen: number; within_sla: number; at_risk: number; breached: number }>("/support/admin/sla")
      .then(setSla)
      .catch(() => {});
  }, []);

  return (
    <div className="p-8 max-w-6xl">
      <div className="mb-6">
        <h1 className="text-2xl font-extrabold text-chiuba-text">Support Tickets</h1>
        <p className="text-sm text-chiuba-text-secondary mt-0.5">{total} ticket{total === 1 ? "" : "s"} platform-wide.</p>
      </div>

      {attention && attention.awaitingStaff > 0 && (
        <div className="mb-6 rounded-xl bg-chiuba-yellow-light border border-yellow-200 px-4 py-3 text-sm text-chiuba-text">
          <span className="font-bold">{attention.awaitingStaff} ticket{attention.awaitingStaff === 1 ? "" : "s"} waiting for a staff reply</span>
          {attention.unassigned > 0 && <> · {attention.unassigned} unassigned</>}
          {attention.oldestWaitingMinutes !== null && <> · longest wait {attention.oldestWaitingMinutes} min</>}
          . Look for the <span className="font-bold">Waiting</span> tag below.
        </div>
      )}

      {sla && (
        <div className="grid grid-cols-4 gap-4 mb-6">
          <StatTile label="Open Tickets" value={sla.totalOpen} />
          <StatTile label="Within SLA" value={sla.within_sla} tone="green" />
          <StatTile label="At Risk" value={sla.at_risk} tone="yellow" />
          <StatTile label="Breached" value={sla.breached} tone="red" />
        </div>
      )}

      <Card>
        <div className="flex flex-wrap items-center gap-3 mb-4">
          <select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} className="rounded-lg border border-gray-200 text-sm px-3 py-2 font-medium text-chiuba-text">
            <option value="">All statuses</option>
            <option value="Open">Open</option>
            <option value="In Progress">In Progress</option>
            <option value="Resolved">Resolved</option>
            <option value="Closed">Closed</option>
          </select>
        </div>

        {error && <div className="mb-4 rounded-xl bg-chiuba-red-light border border-red-200 px-4 py-3 text-sm text-chiuba-red">{error}</div>}

        {loading ? (
          <div className="py-12 text-center text-sm text-chiuba-text-secondary">Loading…</div>
        ) : tickets.length === 0 ? (
          <div className="py-12 text-center text-sm text-chiuba-text-secondary">No tickets match these filters.</div>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs font-bold uppercase tracking-wide text-gray-400 border-b border-gray-100">
                <th className="pb-2 pr-3">Ticket</th>
                <th className="pb-2 pr-3">Type</th>
                <th className="pb-2 pr-3">Status</th>
                <th className="pb-2 pr-3">Priority</th>
                <th className="pb-2 pr-3">Assigned</th>
                <th className="pb-2">Created</th>
              </tr>
            </thead>
            <tbody>
              {tickets.map((t) => (
                <tr
                  key={t.id}
                  onClick={() => navigate(`/support/tickets/${t.id}`)}
                  className="border-b border-gray-50 last:border-0 hover:bg-chiuba-green-light/40 cursor-pointer transition-colors"
                >
                  <td className="py-3 pr-3">
                    <div className="font-semibold text-chiuba-text">
                      {t.title}
                      {waiting.has(t.id) && (
                        <span className="ml-2 align-middle">
                          <Badge tone="red">{waiting.get(t.id)!.reason === "new_ticket" ? "Waiting · new" : "Waiting · customer replied"}</Badge>
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-chiuba-text-secondary">{t.ref}</div>
                  </td>
                  <td className="py-3 pr-3 text-chiuba-text-secondary">{t.ticket_type}</td>
                  <td className="py-3 pr-3"><Badge tone={STATUS_TONE[t.status] ?? "gray"}>{t.status}</Badge></td>
                  <td className="py-3 pr-3">{t.priority && <Badge tone={PRIORITY_TONE[t.priority] ?? "gray"}>{t.priority}</Badge>}</td>
                  <td className="py-3 pr-3 text-chiuba-text-secondary">{t.assignedTo ?? "Unassigned"}</td>
                  <td className="py-3 text-chiuba-text-secondary">{t.date}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <Pager page={page} limit={PAGE_SIZE} total={total} onChange={setPage} />
      </Card>
    </div>
  );
}
