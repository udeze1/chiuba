// Developer Edition: group-savings simulation.
//
// Lets a developer run the whole group experience (create users, fund wallets, form
// and activate a group, contribute, miss, pay out, repay Emergency Fund debt, finish
// a rotation) without waiting for real calendar time and without a real person for
// each member.
//
// What it IS: the real engine. It calls the same functions production uses: the
// ledger RPCs (contribution split, platform fee), the cycle schedule, the
// missed-contribution detector, the automatic payout engine, the fee engine and the
// Emergency Fund debt repayment. Nothing here posts a ledger entry by hand.
//
// What it is NOT: the HTTP route. It skips device binding, request signing,
// rate limits and the Trust/KYC gates in front of group creation, because a brand-new
// test user can never pass those, which is exactly what blocks normal testing. It also
// does not send notifications or emit behavioural signals for each simulated step.
//
// Safety, in layers:
//   1. every function refuses to run unless developerToolsAllowed() (a correctly
//      isolated Developer Edition with DEV_TOOLS_ENABLED=true);
//   2. the routes that expose it are not even mounted otherwise;
//   3. everything it creates is labelled: users and groups are prefixed "DEV · ",
//      transactions carry metadata.devSimulation = true and a "not real money" label,
//      and references start with "DEVSIM-";
//   4. it never calls the payment provider, so no real payment can start.
//
// The ledger is immutable by design, so there is no "delete". A reset ARCHIVES: it
// dissolves the simulated groups and leaves the history intact (see archiveSimulation).

import { randomBytes } from "crypto";
import { v4 as uuidv4 } from "uuid";
import { supabase, createAuthClient } from "../supabase";
import { developerToolsAllowed } from "../environmentIsolation";
import { creditAccount, creditAccountsSplit } from "../ledger";
import { atomicKeys, postFeeChargeResilient } from "../atomicPosting";
import { insertIdempotentTransaction } from "../idempotency";
import { getUserAccount, getGroupPoolAccount, getGroupEmergencyFundAccount, generateGroupAccountNumber, EMERGENCY_FUND_CONTRIBUTION_RATE } from "../groupAccounts";
import { getChiubaOperatingAccount } from "../platformAccounts";
import { calculateFee } from "../fees";
import { generateCycleSchedule, openCycle, runMissedContributionDetection } from "../groupCycles";
import { runAutomaticGroupPayouts } from "../payoutEngine";
import { rankPayoutOrder } from "../rules";
import { voluntarilyRepayDebt } from "../emergencyFundDebt";
import { emitEvent } from "../events";
import { triggerGroupHealth } from "../groupHealth";
import { generateInviteCode } from "../../routes/groups";
import { MIN_GROUP_MEMBERS, MAX_GROUP_MEMBERS } from "../../config/groupSavingsConfig";

import { systemOrigin } from "../transactionOrigin";
export const DEV_PREFIX = "DEV · ";
export const DEV_MONEY_LABEL = "DEV TEST MONEY: not real money";
/** A fresh random password for every simulated user (shown once on the Developer Edition page). Never a shared or fixed value. */
export function generateSimPassword(): string {
  return `${randomBytes(18).toString("base64url")}aA1!`;
}
export const DEV_REFERENCE_PREFIX = "DEVSIM-";

export class DeveloperToolsDisabledError extends Error {
  constructor() { super("Developer tools are not enabled in this environment."); this.name = "DeveloperToolsDisabledError"; }
}
export function assertDeveloperTools(): void {
  if (!developerToolsAllowed()) throw new DeveloperToolsDisabledError();
}

const simMeta = (extra: Record<string, unknown> = {}) => ({ devSimulation: true, label: DEV_MONEY_LABEL, ...extra });
const ref = (tag: string) => `${DEV_REFERENCE_PREFIX}${tag}-${Date.now()}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
export const isSimName = (name: string | null | undefined): boolean => !!name && name.startsWith(DEV_PREFIX);

// ── Users ───────────────────────────────────────────────────────────────────

export type SimUser = { userId: string; name: string; email: string; phone: string; password: string };

export async function createSimUser(name: string): Promise<SimUser> {
  assertDeveloperTools();
  const unique = `${Date.now()}${Math.floor(Math.random() * 1e4)}`;
  const phone = `+2347${unique.slice(-9).padStart(9, "0")}`;
  const email = `dev-sim-${unique}@chiuba.test`;
  const fullName = `${DEV_PREFIX}${name}`;
  const password = generateSimPassword();

  const { data: auth, error: authError } = await supabase.auth.admin.createUser({ phone, email, password, phone_confirm: true, email_confirm: true });
  if (authError || !auth.user) throw new Error(`Could not create the test login: ${authError?.message}`);
  const userId = auth.user.id;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error: rpcError } = await (supabase as any).rpc("create_user_onboarding", {
    p_user_id: userId, p_phone: phone, p_email: email, p_full_name: fullName,
    p_account_number: unique.slice(-10).padStart(10, "0"),
    p_referral_code: `DEV-${unique.slice(-4)}${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
  });
  if (rpcError) {
    // Stage 3 (Batch 1): identity records are never hard-deleted, and deleting the auth user would cascade into them. Only an EMPTY identity (no users row, so nothing protected exists)
    // is removed; if a row exists the identity is left in place and reported.
    const { data: existing } = await supabase.from("users").select("id").eq("id", userId).maybeSingle();
    if (!existing) await supabase.auth.admin.deleteUser(userId);
    else console.error("[DEV SIMULATION] onboarding failed but a users row exists; the identity was NOT deleted (protected records are never hard-deleted)");
    throw new Error(`Could not onboard the test user: ${rpcError.message}`);
  }
  // A simulated user is fully verified, so a flow is not blocked by an onboarding step it is not testing.
  await supabase.from("identity_verification").upsert({
    user_id: userId, bvn_verified: true, nin_verified: true, selfie_verified: true, provider: "vfd",
    verification_level: 1, verification_status: "verified", updated_at: new Date().toISOString(),
  });
  return { userId, name: fullName, email, phone, password };
}

// Credits a wallet with labelled test money. The same shape as a real (mock-provider) deposit.
export async function fundWallet(userId: string, amount: number, note = "simulated top-up"): Promise<{ transactionId: string }> {
  assertDeveloperTools();
  if (!Number.isInteger(amount) || amount <= 0 || amount > 50_000_000) throw new Error("amount must be a whole number of naira between 1 and 50,000,000");
  const account = await getUserAccount(userId);
  if (!account) throw new Error("That user has no wallet account.");
  const transactionId = uuidv4();
  await insertIdempotentTransaction({
    id: transactionId, reference: ref("FUND"), transaction_type: "deposit", ...systemOrigin(), status: "success",
    total_amount: amount, currency: "NGN", initiated_by: userId, metadata: simMeta({ note }),
  });
  await creditAccount({ accountId: account.id, transactionId, amount, description: `${DEV_MONEY_LABEL} (${note})` });
  return { transactionId };
}

// ── Groups ──────────────────────────────────────────────────────────────────

export async function createSimGroup(p: { leaderUserId: string; name: string; contributionAmount: number; frequency: "weekly" | "biweekly" | "monthly"; maxMembers: number }): Promise<{ groupId: string; inviteCode: string; name: string }> {
  assertDeveloperTools();
  if (p.maxMembers < MIN_GROUP_MEMBERS || p.maxMembers > MAX_GROUP_MEMBERS) throw new Error(`maxMembers must be between ${MIN_GROUP_MEMBERS} and ${MAX_GROUP_MEMBERS}`);
  const groupId = uuidv4();
  const inviteCode = await generateInviteCode();
  const name = isSimName(p.name) ? p.name : `${DEV_PREFIX}${p.name}`;
  // The real atomic group-creation function (group row, pool account, Emergency Fund account, leader).
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error } = await (supabase as any).rpc("create_group_with_pool", {
    p_group_id: groupId, p_name: name, p_created_by: p.leaderUserId, p_contribution_amount: p.contributionAmount,
    p_frequency: p.frequency, p_max_members: p.maxMembers, p_start_date: new Date().toISOString().slice(0, 10),
    p_pool_account_number: generateGroupAccountNumber(), p_invite_code: inviteCode, p_visibility: "private",
    p_location: "Enugu (simulated)",   // always pass it: two overloads exist, so omitting it is ambiguous
  });
  if (error) throw new Error(`Could not create the group: ${error.message}`);
  return { groupId, inviteCode, name };
}

export async function addSimMembers(groupId: string, userIds: string[]): Promise<number> {
  assertDeveloperTools();
  for (const userId of userIds) {
    const { data: existing } = await supabase.from("group_members").select("id").eq("group_id", groupId).eq("user_id", userId).maybeSingle();
    if (existing) continue;
    const { error } = await supabase.from("group_members").insert({ group_id: groupId, user_id: userId, role: "member", status: "active", joined_at: new Date().toISOString() });
    if (error) throw new Error(`Could not add a member: ${error.message}`);
  }
  const { count } = await supabase.from("group_members").select("id", { count: "exact", head: true }).eq("group_id", groupId).eq("status", "active");
  await supabase.from("groups").update({ current_member_count: count ?? 0 }).eq("id", groupId);
  return count ?? 0;
}

// Mirrors POST /groups/:groupId/activate: the same ranking, schedule and first-cycle opening.
// Skips only the leader check and the composition rule (a test group of brand-new users can never pass it).
export async function activateSimGroup(groupId: string): Promise<{ cycles: number }> {
  assertDeveloperTools();
  const { data: group } = await supabase.from("groups").select("id, name, status, current_member_count, contribution_frequency, total_cycles_planned").eq("id", groupId).single();
  if (!group) throw new Error("Group not found");
  if (!isSimName(group.name)) throw new Error("Developer tools only act on groups created by the developer tools (name starts with \"DEV · \").");
  if (group.status !== "forming") throw new Error(`Group is already ${group.status}`);
  if ((group.current_member_count ?? 0) < MIN_GROUP_MEMBERS) throw new Error(`Need at least ${MIN_GROUP_MEMBERS} members before activating`);

  const at = new Date();
  await supabase.from("groups").update({ status: "active", cycle_started_at: at.toISOString(), current_cycle: 1 }).eq("id", groupId);
  const rankedOrder = await rankPayoutOrder(groupId);
  for (const entry of rankedOrder) {
    await supabase.from("group_members").update({ payout_position: entry.position, position_assigned_at: at.toISOString(), position_assigned_by: null }).eq("id", entry.memberId);
  }
  const totalCycles = group.total_cycles_planned ?? group.current_member_count ?? rankedOrder.length;
  await generateCycleSchedule({ groupId, cycleStartedAt: at, frequency: group.contribution_frequency, totalCyclesPlanned: totalCycles, rankedOrder });
  await openCycle(groupId, 1);
  const { data: active } = await supabase.from("group_members").select("user_id").eq("group_id", groupId).eq("status", "active");
  for (const m of active ?? []) {
    await emitEvent({ eventType: "group_activated", aggregateId: m.user_id, aggregateType: "user", payload: { groupId, groupName: group.name, activatedAt: at.toISOString() }, source: "dev_edition" });
  }
  triggerGroupHealth(groupId).catch(() => undefined);
  return { cycles: totalCycles };
}

// ── Money movement ──────────────────────────────────────────────────────────

export type Timing = "early" | "on_time" | "late";

// One member's contribution to the group's current cycle: the real contribution-split
// RPC, the real platform fee into chiuba_operating, and the same counters the route
// updates. The wallet is topped up first if it cannot cover the contribution and fee.
export async function contribute(p: { groupId: string; userId: string; timing?: Timing }): Promise<{ transactionId: string; cycle: number; amount: number; fee: number; toppedUp: number }> {
  assertDeveloperTools();
  const timing = p.timing ?? "on_time";
  const { data: group } = await supabase.from("groups").select("id, name, status, current_cycle, contribution_amount, total_contributions_made").eq("id", p.groupId).single();
  if (!group || !isSimName(group.name)) throw new Error("Developer tools only act on groups created by the developer tools.");
  if (group.status !== "active") throw new Error(`The group is ${group.status}, not active.`);
  const cycle = group.current_cycle as number;
  const amount = group.contribution_amount as number;

  const { data: member } = await supabase.from("group_members").select("id, status, total_contributions_made, total_amount_contributed, consecutive_on_time, emergency_fund_contributed").eq("group_id", p.groupId).eq("user_id", p.userId).maybeSingle();
  if (!member || member.status !== "active") throw new Error("That user is not an active member of the group.");
  const { data: slot } = await supabase.from("group_cycle_contributions").select("id, status").eq("group_id", p.groupId).eq("cycle_number", cycle).eq("member_id", member.id).maybeSingle();
  if (slot && ["paid_early", "paid_on_time", "paid_late", "recovered"].includes(slot.status as string)) throw new Error("That member already contributed to this cycle.");

  const [wallet, pool, ef, operating] = await Promise.all([getUserAccount(p.userId), getGroupPoolAccount(p.groupId), getGroupEmergencyFundAccount(p.groupId), getChiubaOperatingAccount()]);
  if (!wallet || !pool || !ef) throw new Error("A wallet or group account is missing.");
  const fee = await calculateFee("contribution", amount);
  const needed = amount + fee.feeAmount;
  let toppedUp = 0;
  if ((wallet.balance ?? 0) < needed) { toppedUp = needed - (wallet.balance ?? 0); await fundWallet(p.userId, toppedUp, "auto top-up for a simulated contribution"); }

  const efAmount = Math.round(amount * EMERGENCY_FUND_CONTRIBUTION_RATE);
  const transactionId = uuidv4();
  await insertIdempotentTransaction({
    id: transactionId, reference: ref("CONTRIB"), transaction_type: "contribution", ...systemOrigin(), status: "pending", total_amount: amount, currency: "NGN",   // pending until the money moves: the ledger guard refuses a transaction that is already closed
    initiated_by: p.userId, metadata: simMeta({ group_id: p.groupId, emergency_fund_amount: efAmount, cycle, timing }),
  });
  await creditAccountsSplit({
    senderAccountId: wallet.id, poolAccountId: pool.id, emergencyFundAccountId: ef.id, transactionId,
    totalAmount: amount, poolAmount: amount - efAmount, emergencyFundAmount: efAmount, description: `${DEV_MONEY_LABEL} (contribution)`,
  });
  await supabase.from("transactions").update({ status: "success", updated_at: new Date().toISOString() }).eq("id", transactionId);

  const now = new Date().toISOString();
  const status = timing === "early" ? "paid_early" : timing === "late" ? "paid_late" : "paid_on_time";
  await Promise.all([
    supabase.from("group_members").update({
      total_contributions_made: (member.total_contributions_made ?? 0) + 1, total_amount_contributed: (member.total_amount_contributed ?? 0) + amount,
      last_contribution_at: now, consecutive_on_time: timing === "late" ? 0 : (member.consecutive_on_time ?? 0) + 1, consecutive_missed_cycles: 0,
      emergency_fund_contributed: (member.emergency_fund_contributed ?? 0) + efAmount,
    }).eq("id", member.id),
    slot ? supabase.from("group_cycle_contributions").update({ status, paid_at: now, transaction_id: transactionId, updated_at: now }).eq("id", slot.id) : Promise.resolve(),
    supabase.from("groups").update({ total_contributions_made: (group.total_contributions_made ?? 0) + 1 }).eq("id", p.groupId),
  ]);

  // The platform fee: a separate transaction, into chiuba_operating, exactly as the route posts it.
  if (fee.feeAmount > 0 && operating) {
    // W3 (OW-92): through the SAME atomic function the route uses (post_fee_charge, key contribution-fee-<contribution>): one database transaction, no "success" fee row inserted directly, so this development-only
    // writer cannot bypass the final insert guard (20261120130000) and stays valid with it installed.
    await postFeeChargeResilient({
      payerAccountId: wallet.id, operatingAccountId: operating.id, userId: p.userId, amount: fee.feeAmount, key: atomicKeys.contributionFee(transactionId),
      description: `${DEV_MONEY_LABEL} (platform fee)`,
      metadata: simMeta({ originalTransactionId: transactionId, feeRuleId: fee.ruleId, reason: "contribution_fee", group_id: p.groupId }),
    });
  }
  return { transactionId, cycle, amount, fee: fee.feeAmount, toppedUp };
}

export type CycleResult = {
  cycle: number; contributed: string[]; missed: string[]; detection: { success: boolean; errors: string[] };
  payouts: { success: boolean; errors: string[]; executed: number }; groupAfter: { status: string; currentCycle: number };
};

// Plays one whole cycle: every active member contributes except `missUserIds`, then the
// cycle's due and grace dates are moved into the past (the only way to skip waiting a
// week) and the REAL missed-contribution detector and automatic payout engine run.
// Both jobs are scoped to this one group, so a run takes seconds, not a scan of the whole database.
export async function runCycle(p: { groupId: string; missUserIds?: string[]; lateUserIds?: string[] }): Promise<CycleResult> {
  assertDeveloperTools();
  const { data: group } = await supabase.from("groups").select("id, name, status, current_cycle").eq("id", p.groupId).single();
  if (!group || !isSimName(group.name)) throw new Error("Developer tools only act on groups created by the developer tools.");
  if (group.status !== "active") throw new Error(`The group is ${group.status}, not active.`);
  const cycle = group.current_cycle as number;
  const miss = new Set(p.missUserIds ?? []);
  const late = new Set(p.lateUserIds ?? []);

  const { data: members } = await supabase.from("group_members").select("user_id").eq("group_id", p.groupId).eq("status", "active");
  const contributed: string[] = [];
  const missed: string[] = [];
  for (const m of members ?? []) {
    if (miss.has(m.user_id)) { missed.push(m.user_id); continue; }
    try { await contribute({ groupId: p.groupId, userId: m.user_id, timing: late.has(m.user_id) ? "late" : "on_time" }); contributed.push(m.user_id); }
    catch (e) { if (!/already contributed/.test((e as Error).message)) throw e; contributed.push(m.user_id); }
  }

  // Move this cycle's due date a week back and its grace period to yesterday.
  const due = new Date(Date.now() - 8 * 86_400_000).toISOString();
  const grace = new Date(Date.now() - 86_400_000).toISOString();
  await supabase.from("group_cycles").update({ due_date: due, grace_ends_at: grace }).eq("group_id", p.groupId).eq("cycle_number", cycle);

  const startedAt = new Date(Date.now() - 5_000).toISOString();
  const detection = await runMissedContributionDetection({ groupIds: [p.groupId] });
  const payouts = await runAutomaticGroupPayouts({ groupIds: [p.groupId] });
  await labelEngineTransactions(p.groupId, startedAt);
  const { data: after } = await supabase.from("groups").select("status, current_cycle").eq("id", p.groupId).single();
  return { cycle, contributed, missed, detection, payouts, groupAfter: { status: after?.status as string, currentCycle: after?.current_cycle as number } };
}

export async function repayEmergencyFundDebt(userId: string, debtId?: string): Promise<{ repaid: number; debtId: string }> {
  assertDeveloperTools();
  let q = supabase.from("group_emergency_fund_debts").select("id, remaining_amount").eq("user_id", userId).eq("status", "outstanding");
  if (debtId) q = q.eq("id", debtId);
  const { data: debt } = await q.limit(1).maybeSingle();
  if (!debt) throw new Error("That user has no outstanding Emergency Fund debt.");
  await fundWallet(userId, debt.remaining_amount as number, "funding for a simulated debt repayment");
  const r = await voluntarilyRepayDebt({ userId, debtId: debt.id as string, amount: debt.remaining_amount as number });
  if (!r.ok) throw new Error(`Repayment was refused: ${JSON.stringify(r)}`);
  return { repaid: debt.remaining_amount as number, debtId: debt.id as string };
}

// The payout engine and the missed-contribution job create their own transactions (payouts,
// Emergency Fund cover, debt) and are deliberately left unmodified, so they do not carry the
// developer label. Add it afterwards: a label in the metadata of transactions that belong to a
// simulated group, nothing else. Amounts, status and the ledger are not touched.
export async function labelEngineTransactions(groupId: string, sinceIso: string): Promise<number> {
  assertDeveloperTools();
  const { data: group } = await supabase.from("groups").select("name").eq("id", groupId).single();
  if (!group || !isSimName(group.name)) throw new Error("Developer tools only act on groups created by the developer tools.");
  const { data: txs } = await supabase.from("transactions").select("id, metadata").contains("metadata", { group_id: groupId }).gte("created_at", sinceIso).limit(500);
  let labelled = 0;
  for (const t of txs ?? []) {
    const meta = (t.metadata ?? {}) as Record<string, unknown>;
    if (meta.devSimulation === true) continue;
    const { error } = await supabase.from("transactions").update({ metadata: { ...meta, devSimulation: true, label: DEV_MONEY_LABEL } }).eq("id", t.id);
    if (!error) labelled++;
  }
  return labelled;
}

// ── Scenarios ───────────────────────────────────────────────────────────────

export type ScenarioSpec = {
  name?: string; members?: number; contributionAmount?: number; frequency?: "weekly" | "biweekly" | "monthly";
  cycles?: number;                                   // full cycles to play after activation
  emergencyFundReserve?: number;                     // naira already in the Emergency Fund (default: one full cycle of contributions; 0 = none)
  misses?: { cycle: number; memberIndex: number }[]; // member 0 is the leader
};
export type ScenarioResult = {
  groupId: string; name: string; inviteCode: string; users: SimUser[]; cycleResults: CycleResult[];
  status: string; currentCycle: number; note: string;
};

const SCENARIO_NAMES = ["Amaka", "Chinedu", "Ngozi", "Emeka", "Ifeoma", "Obinna", "Chioma", "Ikenna", "Adaeze", "Uchenna", "Nneka", "Kelechi"];

export async function seedScenario(spec: ScenarioSpec = {}): Promise<ScenarioResult> {
  assertDeveloperTools();
  const memberCount = Math.min(Math.max(spec.members ?? 6, MIN_GROUP_MEMBERS), MAX_GROUP_MEMBERS);
  const amount = spec.contributionAmount ?? 2000;
  const stamp = new Date().toISOString().slice(5, 16).replace("T", " ");
  const users: SimUser[] = [];
  for (let i = 0; i < memberCount; i++) users.push(await createSimUser(`${SCENARIO_NAMES[i % SCENARIO_NAMES.length]} ${i + 1}`));
  for (const u of users) await fundWallet(u.userId, amount * 20, "starting balance");

  const group = await createSimGroup({ leaderUserId: users[0].userId, name: spec.name ?? `Savings Circle ${stamp}`, contributionAmount: amount, frequency: spec.frequency ?? "weekly", maxMembers: memberCount });
  await addSimMembers(group.groupId, users.slice(1).map((u) => u.userId));
  await activateSimGroup(group.groupId);
  if (spec.emergencyFundReserve !== 0) await seedEmergencyFundReserve(group.groupId, users[0].userId, spec.emergencyFundReserve ?? amount * memberCount);

  const cycleResults: CycleResult[] = [];
  const plan = spec.misses ?? [];
  for (let c = 1; c <= (spec.cycles ?? 0); c++) {
    const missUserIds = plan.filter((m) => m.cycle === c).map((m) => users[m.memberIndex]?.userId).filter(Boolean) as string[];
    cycleResults.push(await runCycle({ groupId: group.groupId, missUserIds }));
    if (cycleResults[cycleResults.length - 1].groupAfter.status !== "active") break;
  }
  const { data: g } = await supabase.from("groups").select("status, current_cycle").eq("id", group.groupId).single();
  return {
    groupId: group.groupId, name: group.name, inviteCode: group.inviteCode, users, cycleResults,
    status: g?.status as string, currentCycle: g?.current_cycle as number,
    note: `All money here is simulated (${DEV_MONEY_LABEL}). Test users sign in with the email and password listed for each of them above. To join this group from the app, register a normal test account (OTP 000000) and use invite code ${group.inviteCode}.`,
  };
}

// A new group's Emergency Fund starts at zero, and a cycle whose payout cannot be fully
// covered stays stuck until its pool is full (the existing lifecycle test documents this and
// seeds a reserve for the same reason). A real group a few weeks old already holds one.
export async function seedEmergencyFundReserve(groupId: string, leaderUserId: string, amount: number): Promise<void> {
  assertDeveloperTools();
  const ef = await getGroupEmergencyFundAccount(groupId);
  if (!ef) throw new Error("Emergency Fund account not found");
  const transactionId = uuidv4();
  await insertIdempotentTransaction({
    id: transactionId, reference: ref("EFSEED"), transaction_type: "deposit", ...systemOrigin(), status: "success", total_amount: amount, currency: "NGN",
    initiated_by: leaderUserId, metadata: simMeta({ note: "simulated pre-existing Emergency Fund reserve", group_id: groupId }),
  });
  await creditAccount({ accountId: ef.id, transactionId, amount, description: `${DEV_MONEY_LABEL} (Emergency Fund reserve)` });
}

// ── Reset (archive) ─────────────────────────────────────────────────────────

// The ledger and transactions are immutable by design (a database trigger rejects
// update and delete for every role), so simulated money can never be deleted. What a
// reset CAN do is retire the simulation: dissolve every still-open simulated group so it
// stops appearing as live, and tag it archived. History, ledger and balances stay intact
// and still reconcile. Only groups named "DEV · " are touched.
export async function archiveSimulation(): Promise<{ archived: number }> {
  assertDeveloperTools();
  const { data: groups, error } = await supabase.from("groups").select("id, name, status").like("name", `${DEV_PREFIX}%`).in("status", ["forming", "active"]);
  if (error) throw new Error(error.message);
  let archived = 0;
  for (const g of groups ?? []) {
    const name = (g.name as string).endsWith("[archived]") ? g.name : `${g.name} [archived]`;
    const { error: e } = await supabase.from("groups").update({ status: "dissolved", name }).eq("id", g.id);
    if (!e) archived++;
  }
  return { archived };
}

// ── Overview ────────────────────────────────────────────────────────────────

export async function listSimulation() {
  assertDeveloperTools();
  const { data: groups } = await supabase.from("groups")
    .select("id, name, status, current_cycle, total_cycles_planned, current_member_count, contribution_amount, contribution_frequency, total_contributions_made, total_contributions_missed, invite_code, created_at")
    .like("name", `${DEV_PREFIX}%`).order("created_at", { ascending: false }).limit(50);
  const { count: users } = await supabase.from("profiles").select("user_id", { count: "exact", head: true }).like("full_name", `${DEV_PREFIX}%`);
  return { groups: groups ?? [], simulatedUsers: users ?? 0 };
}

export const __internal = { createAuthClient };
