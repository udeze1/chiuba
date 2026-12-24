import { supabase } from "./supabase";
import { loadGroupObligationEvidence } from "./groupObligationEvidence";

// Stage 3 / Phase 5 (matrix M-D06, M-F08, M-G06; finding F-44): what a person OWES and what is COMMITTED, next to what is held — the missing "owed / committed /
// available" view. A READ MODEL over existing rows: nothing is stored, nothing is scored, no decision reads it.
//   held        the wallet balance now (accounts.balance), with the account's status
//   owed        Emergency Fund debt still outstanding, and unrecovered personal defaults (original obligation amounts) from the obligation evidence
//   committed   obligations pending in groups that are active (pending cycle rows x the group's contribution amount)
//   available   held minus committed pending obligations; owed amounts are shown separately because they are not drawn from the wallet on a due date
// Anything that cannot be established is listed under `unknown` rather than guessed (scheduled payments are not assessed here).

export type ExposureView = {
  userId: string;
  held: { balance: number | null; accountStatus: string | null };
  owed: { emergencyFundDebtRemaining: number; emergencyFundDebtCount: number; hardDefaultCount: number; hardDefaultAmount: number | null };
  committed: { pendingObligations: number; pendingAmount: number | null };
  available: number | null;
  unknown: string[];
};

export async function computeFinancialExposure(userId: string): Promise<ExposureView> {
  const unknown: string[] = ["scheduled payments are not included in committed amounts"];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const sb = supabase as any;

  const { data: acct } = await sb.from("accounts").select("balance, account_status").eq("owner_id", userId).eq("owner_type", "user").maybeSingle();
  const balance = acct && acct.balance != null ? Number(acct.balance) : null;
  if (balance === null) unknown.push("wallet balance unavailable");

  const { data: debts } = await sb.from("group_emergency_fund_debts").select("status, remaining_amount").eq("user_id", userId);
  const open = ((debts ?? []) as { status: string; remaining_amount: number | null }[]).filter(d => d.status !== "repaid");

  const { data: pending } = await sb.from("group_cycle_contributions").select("group_id").eq("user_id", userId).eq("status", "pending");
  const groupIds = [...new Set(((pending ?? []) as { group_id: string }[]).map(p => p.group_id))];
  let pendingCount = 0, pendingAmount: number | null = 0;
  if (groupIds.length) {
    const { data: groups } = await sb.from("groups").select("id, status, contribution_amount").in("id", groupIds);
    const active = new Map<string, number | null>(((groups ?? []) as { id: string; status: string; contribution_amount: number | null }[]).filter(g => g.status === "active").map(g => [g.id, g.contribution_amount == null ? null : Number(g.contribution_amount)]));
    for (const p of (pending ?? []) as { group_id: string }[]) {
      if (!active.has(p.group_id)) continue;
      pendingCount++;
      const a = active.get(p.group_id);
      if (a == null || pendingAmount === null) pendingAmount = null; else pendingAmount += a;
    }
    if (pendingAmount === null) unknown.push("obligation size unknown for at least one pending obligation");
  }

  const ev = await loadGroupObligationEvidence({ userId });
  if (!ev.sufficient) unknown.push("obligation history is below the minimum for rates (counts are still exact)");

  return {
    userId,
    held: { balance, accountStatus: acct?.account_status ?? null },
    owed: {
      emergencyFundDebtRemaining: open.reduce((s, d) => s + Number(d.remaining_amount ?? 0), 0), emergencyFundDebtCount: open.length,
      hardDefaultCount: ev.exposure.hardDefaults, hardDefaultAmount: ev.exposure.obligationAmountOutstanding,
    },
    committed: { pendingObligations: pendingCount, pendingAmount },
    available: balance === null || pendingAmount === null ? null : balance - pendingAmount,
    unknown,
  };
}
