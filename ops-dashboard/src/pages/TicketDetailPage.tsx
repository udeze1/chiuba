import { useCallback, useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { apiRequest, ApiError, openProtectedFile } from "../lib/apiClient";
import { Card, Badge } from "../components/Card";

type Ticket = {
  id: string;
  user_id: string;
  ref: string;
  subject: string;
  description: string;
  status: string;
  displayStatus: "Open" | "In Progress" | "Resolved" | "Closed";
  priority: string;
  ticket_type: string;
  assigned_to: string | null;
  created_at: string;
};

type Message = { id: string; sender_id: string; sender_type: "user" | "agent"; message: string; created_at: string };
type Attachment = { id: string; file_type: string | null; contentPath?: string };
type Escalation = { id: string; from_team: string; to_team: string; reason: string; created_at: string };
type Chargeback = { id: string; status: string; amount: number | null; resolution_notes: string | null };
type SLA = { slaStatus: "within_sla" | "at_risk" | "breached"; firstResponseBreached: boolean; resolutionBreached: boolean };

type Customer = {
  userId: string;
  name: string | null;
  phone: string | null;
  email: string | null;
  kycStatus: string | null;
  kycTier: number | null;
  accountStatus: string | null;
  memberSince: string | null;
  lastLoginAt: string | null;
  linkedTransactionId: string | null;
  recentTransactions: { id: string; reference: string; transaction_type: string; status: string; total_amount: number; created_at: string }[];
};

type DetailResponse = {
  ticket: Ticket;
  customer: Customer | null;
  messages: Message[];
  attachments: Attachment[];
  escalations: Escalation[];
  chargeback: Chargeback | null;
  sla: SLA;
};

const VALID_NEXT: Record<string, string[]> = {
  open: ["in_progress", "closed"],
  in_progress: ["resolved", "open", "closed"],
  resolved: ["closed", "open"],
  closed: [],
};

const SLA_TONE: Record<string, "green" | "yellow" | "red"> = {
  within_sla: "green",
  at_risk: "yellow",
  breached: "red",
};

export function TicketDetailPage() {
  const { ticketId } = useParams<{ ticketId: string }>();
  const navigate = useNavigate();
  const [data, setData] = useState<DetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reply, setReply] = useState("");
  const [agentId, setAgentId] = useState("");
  const [escalateReason, setEscalateReason] = useState("");
  const [escalateTeam, setEscalateTeam] = useState("");
  const [working, setWorking] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<DetailResponse>(`/support/admin/tickets/${ticketId}`);
      setData(res);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't load this ticket.");
    } finally {
      setLoading(false);
    }
  }, [ticketId]);

  useEffect(() => {
    load();
  }, [load]);

  async function runAction(fn: () => Promise<unknown>) {
    setWorking(true);
    setActionError(null);
    try {
      await fn();
      await load();
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : "Action failed.");
    } finally {
      setWorking(false);
    }
  }

  const handleReply = () => {
    if (!reply.trim()) return;
    runAction(async () => {
      await apiRequest(`/support/admin/tickets/${ticketId}/messages`, { method: "POST", body: { message: reply.trim() } });
      setReply("");
    });
  };

  const handleAssign = () => {
    if (!agentId.trim()) return;
    runAction(async () => {
      await apiRequest(`/support/admin/tickets/${ticketId}/assign`, { method: "PATCH", body: { agentId: agentId.trim() } });
      setAgentId("");
    });
  };

  const handleEscalate = () => {
    if (!escalateReason.trim()) return;
    runAction(async () => {
      await apiRequest(`/support/admin/tickets/${ticketId}/escalate`, {
        method: "POST",
        body: { reason: escalateReason.trim(), toTeam: escalateTeam.trim() || undefined },
      });
      setEscalateReason("");
      setEscalateTeam("");
    });
  };

  const handleStatus = (status: string) => {
    runAction(() => apiRequest(`/support/admin/tickets/${ticketId}/status`, { method: "PATCH", body: { status } }));
  };

  if (loading) return <div className="p-8 text-sm text-chiuba-text-secondary">Loading…</div>;
  if (error || !data) return <div className="p-8 text-sm text-chiuba-red">{error ?? "Ticket not found"}</div>;

  const { ticket } = data;
  const nextStatuses = VALID_NEXT[ticket.status] ?? [];

  return (
    <div className="p-8 max-w-5xl">
      <button onClick={() => navigate("/support/tickets")} className="text-sm font-semibold text-chiuba-green-dark hover:underline mb-4">
        ← All Tickets
      </button>

      <div className="flex items-start justify-between mb-6">
        <div>
          <h1 className="text-2xl font-extrabold text-chiuba-text">{ticket.subject}</h1>
          <p className="text-sm text-chiuba-text-secondary mt-0.5">{ticket.ref} · {ticket.ticket_type}</p>
        </div>
        <div className="flex gap-2">
          <Badge tone={ticket.priority === "high" ? "red" : ticket.priority === "low" ? "gray" : "yellow"}>{ticket.priority}</Badge>
          <Badge tone={SLA_TONE[data.sla.slaStatus]}>{data.sla.slaStatus.replace("_", " ")}</Badge>
        </div>
      </div>

      {actionError && <div className="mb-4 rounded-xl bg-chiuba-red-light border border-red-200 px-4 py-3 text-sm text-chiuba-red">{actionError}</div>}

      <div className="grid grid-cols-3 gap-5">
        <div className="col-span-2 space-y-5">
          <Card title="Description">
            <p className="text-sm text-chiuba-text">{ticket.description}</p>
          </Card>

          {data.chargeback && (
            <Card title="Linked Chargeback Case">
              <p className="text-sm text-chiuba-text">Status: <Badge tone={data.chargeback.status === "denied" ? "red" : data.chargeback.status === "refunded" ? "green" : "gray"}>{data.chargeback.status}</Badge></p>
              {data.chargeback.amount != null && <p className="text-sm text-chiuba-text-secondary mt-2">Amount: ₦{data.chargeback.amount.toLocaleString()}</p>}
              {data.chargeback.resolution_notes && <p className="text-sm text-chiuba-text-secondary mt-1">{data.chargeback.resolution_notes}</p>}
              <button onClick={() => navigate(`/support/chargebacks?caseId=${data.chargeback!.id}`)} className="mt-3 text-xs font-semibold text-chiuba-green-dark hover:underline">
                Manage in Chargebacks →
              </button>
            </Card>
          )}

          <Card title="Conversation">
            <div className="space-y-3 mb-4 max-h-96 overflow-y-auto">
              {data.messages.map((m) => (
                <div key={m.id} className={`rounded-xl px-4 py-3 text-sm ${m.sender_type === "agent" ? "bg-chiuba-green-light border border-chiuba-green-border ml-8" : "bg-gray-50 mr-8"}`}>
                  <div className="text-xs font-bold text-chiuba-text-secondary mb-1">{m.sender_type === "agent" ? "Agent" : "User"}</div>
                  <div className="text-chiuba-text">{m.message}</div>
                </div>
              ))}
              {data.messages.length === 0 && <p className="text-sm text-chiuba-text-secondary">No messages yet.</p>}
            </div>
            <textarea
              value={reply}
              onChange={(e) => setReply(e.target.value)}
              rows={3}
              placeholder="Reply to the user…"
              className="w-full rounded-lg border border-gray-200 px-3 py-2 text-sm text-chiuba-text outline-none focus:border-chiuba-green resize-none"
              disabled={ticket.status === "closed"}
            />
            <button
              onClick={handleReply}
              disabled={working || !reply.trim() || ticket.status === "closed"}
              className="mt-2 rounded-xl bg-chiuba-green text-white text-sm font-bold px-4 py-2 disabled:opacity-50"
            >
              Send Reply
            </button>
          </Card>

          {data.attachments.length > 0 && (
            <Card title="Attachments">
              <div className="flex flex-wrap gap-2">
                {data.attachments.map((a) => (
                  <button key={a.id} type="button" onClick={async () => { const reason = window.prompt("Why do you need to open this attachment? (10 to 500 characters; it is recorded)"); if (!reason || !a.contentPath) return; try { await openProtectedFile(a.contentPath, reason); } catch (e) { window.alert(e instanceof Error ? e.message : "The attachment could not be opened."); } }} className="text-sm font-semibold text-chiuba-green-dark hover:underline">
                    {a.file_type === "application/pdf" ? "📄 Document" : "🖼️ Image"}
                  </button>
                ))}
              </div>
            </Card>
          )}

          {data.escalations.length > 0 && (
            <Card title="Escalation History">
              <div className="space-y-2">
                {data.escalations.map((e) => (
                  <div key={e.id} className="text-sm">
                    <span className="font-semibold text-chiuba-text">{e.from_team} → {e.to_team}</span>
                    <span className="text-chiuba-text-secondary"> — {e.reason}</span>
                  </div>
                ))}
              </div>
            </Card>
          )}
        </div>

        <div className="space-y-5">
          {data.customer && (
            <Card title="Customer">
              <div className="text-sm text-chiuba-text space-y-1">
                <p className="font-semibold">{data.customer.name ?? "Name not on file"}</p>
                <p className="text-chiuba-text-secondary">{data.customer.phone ?? "No phone"}</p>
                <p className="text-chiuba-text-secondary break-all">{data.customer.email ?? "No email"}</p>
                <p className="pt-1">
                  <Badge tone={data.customer.kycStatus === "approved" || data.customer.kycStatus === "verified" ? "green" : "yellow"}>KYC {data.customer.kycStatus ?? "unknown"} · Tier {data.customer.kycTier ?? 0}</Badge>
                  {" "}
                  <Badge tone={data.customer.accountStatus === "active" ? "green" : "red"}>{data.customer.accountStatus ?? "unknown"}</Badge>
                </p>
                <p className="text-xs text-chiuba-text-secondary pt-1">
                  Member since {data.customer.memberSince ? new Date(data.customer.memberSince).toLocaleDateString() : "—"}
                  {data.customer.lastLoginAt ? ` · last login ${new Date(data.customer.lastLoginAt).toLocaleString()}` : ""}
                </p>
              </div>
              <div className="mt-3 border-t border-gray-100 pt-3">
                <p className="text-xs font-bold text-chiuba-text-secondary mb-2">RECENT TRANSACTIONS</p>
                {data.customer.recentTransactions.length === 0 && <p className="text-xs text-chiuba-text-secondary">None.</p>}
                {data.customer.recentTransactions.map((tx) => (
                  <div key={tx.id} className={`text-xs py-1 ${tx.id === data.customer!.linkedTransactionId ? "font-bold text-chiuba-green-dark" : "text-chiuba-text"}`}>
                    {tx.transaction_type} · ₦{Number(tx.total_amount).toLocaleString()} · {tx.status}
                    <div className="text-chiuba-text-secondary font-normal">{tx.reference} · {new Date(tx.created_at).toLocaleDateString()}</div>
                  </div>
                ))}
              </div>
            </Card>
          )}

          <Card title="Status">
            <div className="text-sm mb-3"><Badge tone={ticket.displayStatus === "Open" ? "green" : ticket.displayStatus === "In Progress" ? "yellow" : "gray"}>{ticket.displayStatus}</Badge></div>
            <div className="flex flex-col gap-2">
              {nextStatuses.map((s) => (
                <button
                  key={s}
                  onClick={() => handleStatus(s)}
                  disabled={working}
                  className="rounded-xl border border-gray-200 text-sm font-semibold text-chiuba-text py-2 hover:bg-gray-50 disabled:opacity-50"
                >
                  Move to {s.replace("_", " ")}
                </button>
              ))}
              {nextStatuses.length === 0 && <p className="text-xs text-chiuba-text-secondary">Closed — terminal state.</p>}
            </div>
          </Card>

          <Card title="Assignment">
            <p className="text-sm text-chiuba-text-secondary mb-2">Currently: {ticket.assigned_to ?? "Unassigned"}</p>
            <input
              value={agentId}
              onChange={(e) => setAgentId(e.target.value)}
              placeholder="Agent user ID"
              className="w-full rounded-lg border border-gray-200 px-3 py-2 text-sm mb-2 outline-none focus:border-chiuba-green"
            />
            <button onClick={handleAssign} disabled={working || !agentId.trim()} className="w-full rounded-xl bg-chiuba-green text-white text-sm font-bold py-2 disabled:opacity-50">
              Assign
            </button>
          </Card>

          <Card title="Escalate">
            <input
              value={escalateTeam}
              onChange={(e) => setEscalateTeam(e.target.value)}
              placeholder="To team (e.g. fraud-team)"
              className="w-full rounded-lg border border-gray-200 px-3 py-2 text-sm mb-2 outline-none focus:border-chiuba-green"
            />
            <textarea
              value={escalateReason}
              onChange={(e) => setEscalateReason(e.target.value)}
              rows={2}
              placeholder="Reason"
              className="w-full rounded-lg border border-gray-200 px-3 py-2 text-sm mb-2 outline-none focus:border-chiuba-green resize-none"
            />
            <button onClick={handleEscalate} disabled={working || !escalateReason.trim()} className="w-full rounded-xl border border-gray-200 text-sm font-bold text-chiuba-text py-2 hover:bg-gray-50 disabled:opacity-50">
              Escalate
            </button>
          </Card>
        </div>
      </div>
    </div>
  );
}
