import { supabase } from "./supabase";
import { getOperatingSpendContext, describeDiscretionary, type SpendContext, type DiscretionaryDecision } from "./operatingPolicy";

// D-MF-05: visibility and a low-balance alert for CHiUBA's OWN operating money, kept separate from customer money.
//
// WHAT THE ARCHITECTURE ALREADY SEPARATES: customer wallets (user_main), group pools and Emergency Funds are customer money. `chiuba_operating` is the company's
// own ledger account: platform fees are credited to it; referral rewards, chargeback refunds and administrative reversals are PAID FROM it (process_platform_expense),
// and a reversed fee is returned from it. It is the only account allowed to go negative, which is exactly the thing to watch: a negative balance means the company
// has paid out more than it has earned from customer money it never owned, i.e. the shortfall is being carried by the platform's float, not by a stated reserve.
//
// NOTHING HERE INVENTS A MINIMUM FLOAT. The floor is configuration (OPERATING_FUNDS_FLOOR_NAIRA). When it is not set, the only alert is the hard boundary at zero
// (company has spent more than it holds). The real buffer is a founder decision (D-MF-05) that needs pilot volumes and a risk appetite.
// This module only reads. It moves nothing.

export type OperatingFundsReport = {
  accountFound: boolean; balance: number | null; floor: number; floorSource: "configured" | "boundary_zero";
  below: boolean; negative: boolean;
  last30Days: { inflow: number; outflow: number; byPurpose: Record<string, { in: number; out: number; count: number }> };
  customerMoneyAccountTypes: string[]; note: string;
  /** Company-funded obligations already created but not yet paid (pending reward / refund / reversal / fee-reversal transactions): what the operating balance will have to cover next. */
  pendingObligations: { count: number; amount: number };
  /** Days the balance would last at the 30-day average outflow. null = no outflow to measure, or no balance. Information only: it is NOT a buffer. */
  coverDays: number | null;
  /** True only if a floor was configured. An unset floor means adequacy is UNKNOWN, never "fine". */
  bufferConfigured: boolean;
  /** The founder-readable reading of the numbers above. */
  plain: string[];
  /** D-MF-29: the database operating policy (floor, monthly discretionary budget, reserved and remaining amounts) and whether optional spending is possible right now, with the reason. null context = policy not installed. */
  spend: { context: SpendContext | null; discretionary: DiscretionaryDecision };
  /** Obligations to customers (refunds, reversals, fee returns) are ALWAYS honoured, even with a negative balance; the pending ones exceed what the account holds. */
  obligationsExceedBalance: boolean;
};

export function configuredFloor(env: string | undefined = process.env.OPERATING_FUNDS_FLOOR_NAIRA): { floor: number; source: "configured" | "boundary_zero" } {
  const n = env === undefined || env === "" ? NaN : Number(env);
  return Number.isFinite(n) ? { floor: n, source: "configured" } : { floor: 0, source: "boundary_zero" };
}

export async function getOperatingFundsReport(opts: { now?: Date; env?: string } = {}): Promise<OperatingFundsReport> {
  const now = opts.now ?? new Date();
  const envFloor = configuredFloor(opts.env ?? process.env.OPERATING_FUNDS_FLOOR_NAIRA);
  // The database policy is the founder-approved record and wins over the environment value; the environment value remains a fallback for a database without the policy.
  const spendContext = await getOperatingSpendContext().catch(() => null);
  const floor = spendContext?.floor_configured ? Number(spendContext.operating_floor_naira) : envFloor.floor;
  const source: "configured" | "boundary_zero" = spendContext?.floor_configured ? "configured" : envFloor.source;
  const discretionary = describeDiscretionary(spendContext);
  const base = { customerMoneyAccountTypes: ["user_main", "group_pool", "group_emergency_fund"], note: "Company operating money only. Customer money is never counted here.", pendingObligations: { count: 0, amount: 0 }, coverDays: null as number | null, bufferConfigured: source === "configured", plain: [] as string[], spend: { context: spendContext, discretionary }, obligationsExceedBalance: false };
  const { data: acct, error } = await supabase.from("accounts").select("id, balance").eq("account_type", "chiuba_operating").eq("account_status", "active").maybeSingle();
  if (error || !acct) return { ...base, plain: ["The company operating account cannot be read. Operating liquidity is NOT being monitored."], accountFound: false, balance: null, floor, floorSource: source, below: false, negative: false, last30Days: { inflow: 0, outflow: 0, byPurpose: {} } };
  const since = new Date(now.getTime() - 30 * 86_400_000).toISOString();
  const { data: entries } = await supabase.from("ledger_entries").select("transaction_id, entry_type, amount").eq("account_id", acct.id).gte("created_at", since).limit(5000);
  const ids = [...new Set((entries ?? []).map(e => (e as { transaction_id: string }).transaction_id))];
  const { data: txs } = ids.length ? await supabase.from("transactions").select("id, transaction_type").in("id", ids.slice(0, 1000)) : { data: [] };
  const typeOf = new Map((txs ?? []).map(t => [(t as { id: string }).id, (t as { transaction_type: string }).transaction_type]));
  const byPurpose: Record<string, { in: number; out: number; count: number }> = {};
  let inflow = 0, outflow = 0;
  for (const e of (entries ?? []) as Array<{ transaction_id: string; entry_type: string; amount: number }>) {
    const purpose = typeOf.get(e.transaction_id) ?? "unknown";
    const slot = (byPurpose[purpose] ??= { in: 0, out: 0, count: 0 });
    slot.count++;
    if (e.entry_type === "credit") { slot.in += Number(e.amount); inflow += Number(e.amount); } else { slot.out += Number(e.amount); outflow += Number(e.amount); }
  }
  const balance = Number(acct.balance);
  const { data: pend } = await supabase.from("transactions").select("total_amount").in("transaction_type", ["reward", "refund", "reversal", "fee_reversal"]).in("status", ["pending", "processing"]).limit(1000);
  // reward is optional spending; the rest are obligations to customers. Only the latter are "customer obligations".
  const pendingObligations = { count: (pend ?? []).length, amount: (pend ?? []).reduce((n, t) => n + Number((t as { total_amount: number }).total_amount ?? 0), 0) };
  const customerObl = spendContext ? spendContext.pending_customer_obligations.amount : pendingObligations.amount;
  const obligationsExceedBalance = customerObl > 0 && customerObl > balance;
  const dailyOutflow = outflow / 30;
  const coverDays = balance > 0 && dailyOutflow > 0 ? Math.floor(balance / dailyOutflow) : null;
  const below = balance < floor;
  const plain: string[] = [];
  if (balance < 0) plain.push(`The company operating account is NEGATIVE (₦${balance.toLocaleString("en-NG")}). The company has paid out more than it has earned; the shortfall is being carried by the platform's own float, not by a stated reserve. This needs attention.`);
  else plain.push(`The company operating account holds ₦${balance.toLocaleString("en-NG")}. This is company money, separate from customer money.`);
  if (source !== "configured") plain.push("No operating buffer has been set. A positive balance therefore does NOT show that there is enough: the buffer is a founder decision that needs real transaction volumes, provider settlement timing and replenishment time.");
  else if (below) plain.push(`The balance is below the configured floor of ₦${floor.toLocaleString("en-NG")}.`);
  if (pendingObligations.count > 0) plain.push(`${pendingObligations.count} company-funded payment(s) worth ₦${pendingObligations.amount.toLocaleString("en-NG")} are still pending and will draw on this balance.`);
  if (obligationsExceedBalance) plain.push(`Pending customer obligations (₦${customerObl.toLocaleString("en-NG")}) exceed what the operating account holds. They will still be paid in full (customers always come first), which takes the account further negative until it is funded.`);
  plain.push(discretionary.message);
  if (coverDays !== null) plain.push(`At the last 30 days' average outflow the balance would last about ${coverDays} day(s). This is an estimate for information, not a buffer.`);
  return { ...base, plain, pendingObligations, coverDays, accountFound: true, balance, floor, floorSource: source, below, negative: balance < 0, last30Days: { inflow, outflow, byPurpose }, obligationsExceedBalance };
}

/** The scheduled check. success=false pages the operations admins through the scheduler's existing path; it never moves money. */
export async function runOperatingFundsCheck(opts: { now?: Date; env?: string } = {}): Promise<{ success: boolean; errors: string[]; report: OperatingFundsReport }> {
  const report = await getOperatingFundsReport(opts);
  const errors: string[] = [];
  if (!report.accountFound) errors.push("the chiuba_operating account could not be read: operating funds are not being monitored");
  else if (report.below) errors.push(report.floorSource === "configured"
    ? `operating funds ₦${report.balance} are below the configured floor ₦${report.floor}`
    : `operating funds are NEGATIVE (₦${report.balance}): the company has paid out more than it holds; the shortfall is being carried by the platform float`);
  // D-MF-29 rule 5: a warning, not a page for the founder to fix by editing a balance. Funding through the dual-approval route is the only remedy.
  if (report.accountFound && report.obligationsExceedBalance) errors.push("pending customer obligations exceed the operating balance: they will be paid, deepening the shortfall until the account is funded");
  return { success: errors.length === 0, errors, report };
}
