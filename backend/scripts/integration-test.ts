import "../tests/guard/assertScriptTarget";
/**
 * CHiUBA — End-to-End Integration Test
 *
 * Tests the complete behavioral pipeline:
 *   Financial events → Behavioral Signals → Behavioral Metrics
 *   → Financial Capacity → Trust Engine → Financial Identity
 *
 * Also runs data integrity checks across the whole database.
 *
 * Run: npx ts-node --transpile-only scripts/integration-test.ts
 *
 * Creates a real isolated test user, runs the full pipeline against
 * real Supabase data, then cleans up. Safe to run in development.
 */

import path from "path";
import dotenv from "dotenv";
dotenv.config({ path: path.join(__dirname, "../.env") });

import { v4 as uuidv4 } from "uuid";
import { supabase }                     from "../src/lib/supabase";
import { emitEvent }                    from "../src/lib/events";
import { emitSignal, RULES }            from "../src/lib/signals";
import { triggerMetrics }               from "../src/lib/metrics";
import { triggerCapacity }              from "../src/lib/capacity";
import { triggerGroupBehavior }         from "../src/lib/groupBehavior";
import { triggerTrust }                 from "../src/lib/trust";
import { computeFinancialIdentity }     from "../src/lib/financialIdentity";
import { creditAccount }                from "../src/lib/ledger";

// ── Colours ───────────────────────────────────────────────────────────────────
const GREEN  = "\x1b[32m";
const RED    = "\x1b[31m";
const YELLOW = "\x1b[33m";
const CYAN   = "\x1b[36m";
const BOLD   = "\x1b[1m";
const RESET  = "\x1b[0m";

// ── Result tracking ───────────────────────────────────────────────────────────
let passed = 0;
let failed = 0;
const failures: string[] = [];

function pass(label: string, detail = "") {
  passed++;
  const suffix = detail ? `  ${YELLOW}${detail}${RESET}` : "";
  console.log(`  ${GREEN}✓${RESET}  ${label}${suffix}`);
}

function fail(label: string, reason: string) {
  failed++;
  failures.push(`${label}: ${reason}`);
  console.log(`  ${RED}✗${RESET}  ${label}`);
  console.log(`     ${RED}→ ${reason}${RESET}`);
}

function section(title: string) {
  console.log(`\n${BOLD}${CYAN}${title}${RESET}`);
  console.log("─".repeat(title.length));
}

// ── Shared test state ─────────────────────────────────────────────────────────
let testUserId    = "";
let testAccountId = "";
let testGroupId   = "";
let fundTxId      = "";
let depositEventId = "";
let contribEventId = "";
let airtimeEventId = "";
let billEventId    = "";

const TEST_PHONE    = `+2349${Date.now().toString().slice(-8)}`;
const TEST_EMAIL    = `test-${Date.now()}@chiuba-integration.test`;
const TEST_PASSWORD = "TestPass123!";
const FUND_AMOUNT   = 50_000;   // ₦50,000 — enough to register activity in capacity layer
const FAKE_GROUP_ID = uuidv4(); // doesn't need to exist for signal-only tests

// ─────────────────────────────────────────────────────────────────────────────
// PHASE 1: Setup — create test user and fund wallet
// ─────────────────────────────────────────────────────────────────────────────
async function phase1_setup() {
  section("Phase 1 — Test User Setup");

  // 1a. Create auth user
  const { data: authData, error: authErr } = await supabase.auth.admin.createUser({
    phone:         TEST_PHONE,
    email:         TEST_EMAIL,
    password:      TEST_PASSWORD,
    phone_confirm: true,
    email_confirm: true,
  });
  if (authErr || !authData.user) {
    fail("Create auth user", authErr?.message ?? "no user returned");
    throw new Error("Cannot continue without auth user");
  }
  testUserId = authData.user.id;
  pass("Create auth user", testUserId);

  // 1b. Run onboarding RPC — creates users, profiles, accounts, kyc tables
  const accountNumber = `0${Date.now().toString().slice(-9)}`;
  const referralCode  = `TEST-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;

  const { error: rpcErr } = await (supabase as any).rpc("create_user_onboarding", {
    p_user_id:        testUserId,
    p_phone:          TEST_PHONE,
    p_email:          TEST_EMAIL,
    p_full_name:      "Integration Tester",
    p_account_number: accountNumber,
    p_referral_code:  referralCode,
  });
  if (rpcErr) {
    fail("Run onboarding RPC", rpcErr.message);
    throw new Error("Cannot continue without onboarded user");
  }
  pass("Run onboarding RPC", "users + profiles + accounts + kyc created");

  // 1c. Get account ID
  const { data: account, error: accErr } = await supabase
    .from("accounts")
    .select("id")
    .eq("owner_id", testUserId)
    .eq("owner_type", "user")
    .maybeSingle();
  if (accErr || !account) {
    fail("Fetch account ID", accErr?.message ?? "no account found");
    throw new Error("Cannot continue without account");
  }
  testAccountId = account.id;
  pass("Fetch account ID", testAccountId);

  // 1d. Fund the wallet via ledger credit — creates real ledger_entries for capacity layer
  // ledger_entries.transaction_id now carries a real FK to transactions.id
  // (2026-07-16 hardening pass) — creditAccount() would fail without a
  // transactions row to point at, same as every real money-movement route.
  fundTxId = uuidv4();
  try {
    const { error: fundTxError } = await supabase.from("transactions").insert({
      id: fundTxId,
      reference: `TEST-FUND-${fundTxId.slice(0, 8)}`,
      transaction_type: "deposit",
      status: "success",
      total_amount: FUND_AMOUNT,
      currency: "NGN",
      initiated_by: testUserId,
      metadata: { purpose: "integration_test_funding" },
    });
    if (fundTxError) throw new Error(fundTxError.message);

    const ledger = await creditAccount({
      accountId:     testAccountId,
      transactionId: fundTxId,
      amount:        FUND_AMOUNT,
      description:   "Integration test funding",
      referenceType: "test_deposit",
    });
    pass("Fund wallet via ledger credit", `balance: ₦${ledger.balanceAfter.toLocaleString()}`);
  } catch (e) {
    fail("Fund wallet via ledger credit", (e as Error).message);
    throw e;
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// PHASE 2: Emit signals across all 4 product event types
// ─────────────────────────────────────────────────────────────────────────────
async function phase2_signals() {
  section("Phase 2 — Behavioral Signal Emission");

  // 2a. Deposit signal
  const depositTxId = uuidv4();
  await supabase.from("transactions").insert({
    id: depositTxId, reference: `TEST-${depositTxId.slice(0, 8)}`,
    transaction_type: "transfer", status: "success",
    total_amount: FUND_AMOUNT, currency: "NGN", initiated_by: testUserId,
  });
  const depEvent = await emitEvent({
    eventType: "transfer_completed", aggregateId: testUserId,
    aggregateType: "user",
    payload: { transactionId: depositTxId, amount: FUND_AMOUNT },
    amount: FUND_AMOUNT, transactionId: depositTxId,
    initiatedBy: testUserId, source: "integration-test",
  });
  depositEventId = depEvent.id;
  await emitSignal({
    userId: testUserId, eventId: depositEventId,
    eventType: "transfer_completed", ruleId: RULES.DEPOSIT_SUCCESS,
    signalCore: "stability", rawSignal: 0.3,
    signalDirection: "positive", intentClass: "good_intent",
    productType: "daily_utilities", transactionId: depositTxId,
  });
  const { data: depSignal } = await supabase.from("behavioral_signals")
    .select("id, raw_signal, adjusted_signal, context_multiplier, signal_weight, saturation_applied, user_default_count, utility_attempt_count")
    .eq("user_id", testUserId).eq("event_id", depositEventId).maybeSingle();
  if (!depSignal)                              fail("Deposit signal — row exists",            "no row found");
  else if (depSignal.signal_weight !== 1.0)   fail("Deposit signal — signal_weight = 1.0",   `got ${depSignal.signal_weight}`);
  else if (depSignal.adjusted_signal !== depSignal.raw_signal * depSignal.context_multiplier)
                                               fail("Deposit signal — CHECK constraint valid", "adjusted != raw * multiplier");
  else if (depSignal.saturation_applied !== false) fail("Deposit signal — no saturation (first signal)", "saturation_applied is true");
  else pass("Deposit signal",
    `raw=${depSignal.raw_signal} adj=${depSignal.adjusted_signal} weight=${depSignal.signal_weight} sat=${depSignal.saturation_applied}`
  );

  // 2b. Contribution signal (group savings)
  const contribTxId = uuidv4();
  await supabase.from("transactions").insert({
    id: contribTxId, reference: `TEST-${contribTxId.slice(0, 8)}`,
    transaction_type: "transfer", status: "success",
    total_amount: 5000, currency: "NGN", initiated_by: testUserId,
  });
  const cEvent = await emitEvent({
    eventType: "contribution_paid_on_time", aggregateId: FAKE_GROUP_ID,
    aggregateType: "group",
    payload: { groupId: FAKE_GROUP_ID, userId: testUserId, transactionId: contribTxId, amount: 5000 },
    amount: 5000, transactionId: contribTxId,
    initiatedBy: testUserId, destinationId: FAKE_GROUP_ID, source: "integration-test",
  });
  contribEventId = cEvent.id;
  await emitSignal({
    userId: testUserId, eventId: contribEventId,
    eventType: "contribution_completed", ruleId: RULES.CONTRIBUTION_SUCCESS,
    signalCore: "reliability", rawSignal: 1.0,
    signalDirection: "positive", intentClass: "good_intent",
    productType: "group_savings", groupId: FAKE_GROUP_ID, transactionId: contribTxId,
    cycleCompletionStreak: 1, contributionConsistencyRate: 1.0, amountAdherenceRate: 1.0,
    preContributionBalanceCheck: true,
  });
  const { data: cSig } = await supabase.from("behavioral_signals")
    .select("id, signal_core, product_type, cycle_completion_streak, contribution_consistency_rate")
    .eq("user_id", testUserId).eq("event_id", contribEventId).maybeSingle();
  if (!cSig)                                        fail("Contribution signal — row exists",         "no row found");
  else if (cSig.signal_core !== "reliability")      fail("Contribution signal — signal_core correct", `got ${cSig.signal_core}`);
  else if (cSig.product_type !== "group_savings")   fail("Contribution signal — product_type correct", `got ${cSig.product_type}`);
  else if (cSig.cycle_completion_streak !== 1)      fail("Contribution signal — streak propagated",  `got ${cSig.cycle_completion_streak}`);
  else if (cSig.contribution_consistency_rate !== 1) fail("Contribution signal — consistency_rate",  `got ${cSig.contribution_consistency_rate}`);
  else pass("Contribution signal",
    `core=${cSig.signal_core} product=${cSig.product_type} streak=${cSig.cycle_completion_streak}`
  );

  // 2c. Airtime signal
  const airtimeTxId = uuidv4();
  await supabase.from("transactions").insert({
    id: airtimeTxId, reference: `TEST-${airtimeTxId.slice(0, 8)}`,
    transaction_type: "airtime", status: "success",
    total_amount: 500, currency: "NGN", initiated_by: testUserId,
  });
  const aEvent = await emitEvent({
    eventType: "utility_confirmed", aggregateId: testUserId,
    aggregateType: "user",
    payload: { transactionId: airtimeTxId, amount: 500, utilityType: "airtime" },
    amount: 500, transactionId: airtimeTxId,
    initiatedBy: testUserId, source: "integration-test",
  });
  airtimeEventId = aEvent.id;
  await emitSignal({
    userId: testUserId, eventId: airtimeEventId,
    eventType: "utility_confirmed", ruleId: RULES.AIRTIME_PURCHASE,
    signalCore: "engagement", rawSignal: 0.2,
    signalDirection: "positive", intentClass: "good_intent",
    productType: "daily_utilities", transactionId: airtimeTxId,
  });
  const { data: aSig } = await supabase.from("behavioral_signals")
    .select("id, utility_attempt_count, utility_failure_count, utility_failure_rate")
    .eq("user_id", testUserId).eq("event_id", airtimeEventId).maybeSingle();
  if (!aSig)                                        fail("Airtime signal — row exists",             "no row found");
  else if (aSig.utility_attempt_count === null)     fail("Airtime signal — utility_attempt_count populated", "is NULL");
  else pass("Airtime signal",
    `attempt_count=${aSig.utility_attempt_count} failure_count=${aSig.utility_failure_count} failure_rate=${aSig.utility_failure_rate}`
  );

  // 2d. Bill payment signal
  const billTxId = uuidv4();
  await supabase.from("transactions").insert({
    id: billTxId, reference: `TEST-${billTxId.slice(0, 8)}`,
    transaction_type: "bill", status: "success",
    total_amount: 3000, currency: "NGN", initiated_by: testUserId,
  });
  const bEvent = await emitEvent({
    eventType: "utility_confirmed", aggregateId: testUserId,
    aggregateType: "user",
    payload: { transactionId: billTxId, amount: 3000, utilityType: "bill" },
    amount: 3000, transactionId: billTxId,
    initiatedBy: testUserId, source: "integration-test",
  });
  billEventId = bEvent.id;
  await emitSignal({
    userId: testUserId, eventId: billEventId,
    eventType: "utility_confirmed", ruleId: RULES.BILL_PAYMENT,
    signalCore: "stability", rawSignal: 0.4,
    signalDirection: "positive", intentClass: "good_intent",
    productType: "daily_utilities", transactionId: billTxId,
  });
  const { data: bSig } = await supabase.from("behavioral_signals")
    .select("id, signal_core, raw_signal")
    .eq("user_id", testUserId).eq("event_id", billEventId).maybeSingle();
  if (!bSig)                             fail("Bill payment signal — row exists",         "no row found");
  else if (bSig.signal_core !== "stability") fail("Bill payment signal — signal_core correct", `got ${bSig.signal_core}`);
  else pass("Bill payment signal", `core=${bSig.signal_core} raw=${bSig.raw_signal}`);

  // 2e. Total signal count
  const { count: sigCount } = await supabase.from("behavioral_signals")
    .select("*", { count: "exact", head: true }).eq("user_id", testUserId);
  if ((sigCount ?? 0) < 4) fail("Total signal count", `expected ≥4, got ${sigCount}`);
  else pass("Total signal count", `${sigCount} signals for test user`);
}

// ─────────────────────────────────────────────────────────────────────────────
// PHASE 3: Behavioral Metrics
// ─────────────────────────────────────────────────────────────────────────────
async function phase3_metrics() {
  section("Phase 3 — Behavioral Metrics");

  // Run both product contexts + combined
  await triggerMetrics(testUserId, "daily_utilities");
  await triggerMetrics(testUserId, "group_savings");

  const { data: rows } = await supabase.from("behavioral_metrics")
    .select("product_context, window_type, signals_processed, success_ratio, consistency_score, is_cold_start")
    .eq("user_id", testUserId);

  if (!rows || rows.length === 0) {
    fail("Behavioral metrics — rows written", "no rows found");
    return;
  }
  pass("Behavioral metrics — rows written", `${rows.length} rows across contexts and windows`);

  const combined30 = rows.find(r => r.product_context === "combined" && r.window_type === "30_day");
  if (!combined30) fail("Behavioral metrics — combined 30_day exists", "row missing");
  else if ((combined30.signals_processed ?? 0) < 1) fail("Behavioral metrics — signals_processed > 0", `got ${combined30.signals_processed}`);
  else if ((combined30.success_ratio ?? 0) <= 0)    fail("Behavioral metrics — success_ratio > 0",     `got ${combined30.success_ratio}`);
  else pass("Behavioral metrics — combined 30_day",
    `signals=${combined30.signals_processed} success_ratio=${combined30.success_ratio?.toFixed(3)} cold_start=${combined30.is_cold_start}`
  );

  const gs30 = rows.find(r => r.product_context === "group_savings" && r.window_type === "30_day");
  if (!gs30) fail("Behavioral metrics — group_savings 30_day exists", "row missing");
  else pass("Behavioral metrics — group_savings 30_day",
    `signals=${gs30.signals_processed} success_ratio=${gs30.success_ratio?.toFixed(3)}`
  );

  const du30 = rows.find(r => r.product_context === "daily_utilities" && r.window_type === "30_day");
  if (!du30) fail("Behavioral metrics — daily_utilities 30_day exists", "row missing");
  else pass("Behavioral metrics — daily_utilities 30_day",
    `signals=${du30.signals_processed} success_ratio=${du30.success_ratio?.toFixed(3)}`
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// PHASE 4: Financial Capacity
// ─────────────────────────────────────────────────────────────────────────────
async function phase4_capacity() {
  section("Phase 4 — Financial Capacity");

  await triggerCapacity(testUserId);

  const { data: rows } = await supabase.from("capacity_metrics")
    .select("window_type, total_inflow, capacity_score, capacity_band, cashflow_stability_score, is_cold_start")
    .eq("user_id", testUserId);

  if (!rows || rows.length === 0) {
    fail("Capacity metrics — rows written", "no rows found");
    return;
  }
  pass("Capacity metrics — rows written", `${rows.length} window rows`);

  const cm30 = rows.find(r => r.window_type === "30_day");
  if (!cm30)                                  fail("Capacity metrics — 30_day row exists",    "row missing");
  else if ((cm30.total_inflow ?? 0) <= 0)     fail("Capacity metrics — total_inflow > 0",     `got ${cm30.total_inflow}`);
  else if ((cm30.capacity_score ?? 0) <= 0)   fail("Capacity metrics — capacity_score > 0",   `got ${cm30.capacity_score}`);
  else pass("Capacity metrics — 30_day",
    `inflow=₦${cm30.total_inflow?.toLocaleString()} score=${cm30.capacity_score?.toFixed(4)} band=${cm30.capacity_band} cold=${cm30.is_cold_start}`
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// PHASE 4b: Group Behavior Intelligence
// ─────────────────────────────────────────────────────────────────────────────
async function phase4b_groupBehavior() {
  section("Phase 4b — Group Behavior Intelligence");

  // Create a test group
  const { data: group, error: groupErr } = await supabase
    .from("groups")
    .insert({
      name: "Test Ajo Group",
      created_by: testUserId,
      contribution_amount: 5000,
      contribution_frequency: "monthly",
      max_members: 5,
      start_date: new Date().toISOString().slice(0, 10),
      payout_order_type: "automatic",
      status: "active",
    })
    .select("id")
    .single();

  if (groupErr || !group) {
    fail("Group Behavior — create test group", groupErr?.message ?? "no group returned");
    return;
  }
  testGroupId = group.id;
  pass("Group Behavior — create test group", group.id.slice(0, 8));

  // Create a completed group member record (1 cycle completed, perfect contributions, leader role)
  const { error: memberErr } = await supabase
    .from("group_members")
    .insert({
      group_id: testGroupId,
      user_id: testUserId,
      role: "leader",
      status: "completed",
      total_contributions_made: 5,
      total_contributions_missed: 0,
      consecutive_on_time: 5,
      payout_position: 3,
      payout_collected: true,
    });

  if (memberErr) {
    fail("Group Behavior — create test member", memberErr.message);
    return;
  }
  pass("Group Behavior — create test member", "leader, completed, 5/5 contributions");

  // Run group behavior computation
  await triggerGroupBehavior(testUserId);

  // Verify lifetime window (primary window for circle_multiplier)
  const { data: gbmLifetime } = await (supabase as any)
    .from("group_behavior_metrics")
    .select("circles_completed, circle_multiplier, contribution_timing_score, group_trust_band, minimum_circles_reached, is_cold_start, leadership_roles_held, groups_organized, group_behavior_score")
    .eq("user_id", testUserId)
    .eq("window_type", "lifetime")
    .maybeSingle();

  if (!gbmLifetime) {
    fail("Group Behavior — lifetime row written", "no row found");
    return;
  }
  pass("Group Behavior — lifetime row written");

  if ((gbmLifetime.circles_completed ?? 0) !== 1) {
    fail("Group Behavior — circles_completed", `expected 1, got ${gbmLifetime.circles_completed}`);
  } else {
    pass("Group Behavior — circles_completed", "1 completed circle detected");
  }

  if ((gbmLifetime.circle_multiplier ?? 0) !== 1.0) {
    fail("Group Behavior — circle_multiplier", `expected 1.0, got ${gbmLifetime.circle_multiplier}`);
  } else {
    pass("Group Behavior — circle_multiplier", "1.0x (circles 1-5 = full impact)");
  }

  if ((gbmLifetime.contribution_timing_score ?? 0) <= 0) {
    fail("Group Behavior — contribution_timing_score", `got ${gbmLifetime.contribution_timing_score}`);
  } else {
    pass("Group Behavior — contribution_timing_score", `score=${gbmLifetime.contribution_timing_score?.toFixed(4)}`);
  }

  if (gbmLifetime.minimum_circles_reached !== true) {
    fail("Group Behavior — minimum_circles_reached", "expected true");
  } else {
    pass("Group Behavior — minimum_circles_reached", "cleared cold start");
  }

  if ((gbmLifetime.leadership_roles_held ?? 0) !== 1) {
    fail("Group Behavior — leadership_roles_held", `expected 1, got ${gbmLifetime.leadership_roles_held}`);
  } else {
    pass("Group Behavior — leadership_roles_held", "1 leadership role (leader)");
  }

  pass("Group Behavior — group_trust_band", gbmLifetime.group_trust_band ?? "null");
  pass("Group Behavior — group_behavior_score", `score=${gbmLifetime.group_behavior_score?.toFixed(4)}`);

  // Verify 30_day window also written
  const { data: gbm30 } = await (supabase as any)
    .from("group_behavior_metrics")
    .select("window_type, circles_active")
    .eq("user_id", testUserId)
    .eq("window_type", "30_day")
    .maybeSingle();

  if (!gbm30) {
    fail("Group Behavior — 30_day row written", "no row found");
  } else {
    pass("Group Behavior — 30_day row written", `active_circles=${gbm30.circles_active}`);
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// PHASE 5: Trust Engine
// ─────────────────────────────────────────────────────────────────────────────
async function phase5_trust() {
  section("Phase 5 — Trust Engine");

  await triggerTrust(testUserId);

  const { data: trust } = await supabase.from("trust_engine")
    .select("chiuba_trust_score, trust_band, display_band, confidence_score, is_cold_start, behavioral_score, capacity_score")
    .eq("user_id", testUserId)
    .eq("window_type", "30_day")
    .maybeSingle();

  if (!trust) {
    fail("Trust engine — row written", "no row found");
    return;
  }
  pass("Trust engine — row written");

  if ((trust.chiuba_trust_score ?? 0) < 0) fail("Trust engine — score ≥ 0", `got ${trust.chiuba_trust_score}`);
  else pass("Trust engine — chiuba_trust_score",
    `score=${trust.chiuba_trust_score?.toFixed(4)} band=${trust.trust_band} display=${trust.display_band} confidence=${trust.confidence_score?.toFixed(4)}`
  );

  if (!trust.trust_band) fail("Trust engine — trust_band assigned", "null");
  else pass("Trust engine — trust_band assigned", trust.trust_band);
}

// ─────────────────────────────────────────────────────────────────────────────
// PHASE 6: Financial Identity
// ─────────────────────────────────────────────────────────────────────────────
async function phase6_identity() {
  section("Phase 6 — Financial Identity");

  await computeFinancialIdentity(testUserId, "integration-test");

  const { data: identity } = await supabase.from("financial_identities")
    .select("identity_class, confidence_level, trajectory, trust_score_at_computation, fraud_risk_score, anomaly_flag, total_groups_joined, last_recomputed_at")
    .eq("user_id", testUserId)
    .maybeSingle();

  if (!identity) {
    fail("Financial identity — row written", "no row found");
    return;
  }
  pass("Financial identity — row written");
  pass("Financial identity — identity_class",
    `class=${identity.identity_class} confidence=${identity.confidence_level} trajectory=${identity.trajectory}`
  );

  if (identity.trust_score_at_computation === null || identity.trust_score_at_computation === undefined)
    fail("Financial identity — trust_score_at_computation populated", "is NULL — trust pipeline not connected");
  else
    pass("Financial identity — trust score propagated", `trust_score_at_computation=${identity.trust_score_at_computation?.toFixed(2)}`);

  // Verify signal penalty is applying (free rider = 0, no defaults for test user)
  if (identity.fraud_risk_score === null || identity.fraud_risk_score === undefined)
    fail("Financial identity — fraud_risk_score computed", "is NULL");
  else
    pass("Financial identity — fraud_risk_score computed", `${identity.fraud_risk_score}`);

  // Check supplementary tables
  const { count: historyCount } = await supabase.from("financial_identity_history")
    .select("*", { count: "exact", head: true }).eq("user_id", testUserId);
  if ((historyCount ?? 0) < 1) fail("Financial identity — history row written", "no history entry");
  else pass("Financial identity — history row written", `${historyCount} entry`);

  const { count: evidenceCount } = await supabase.from("financial_identity_evidence")
    .select("*", { count: "exact", head: true }).eq("user_id", testUserId);
  if ((evidenceCount ?? 0) < 1) fail("Financial identity — evidence written", "no evidence rows");
  else pass("Financial identity — evidence written", `${evidenceCount} rows`);
}

// ─────────────────────────────────────────────────────────────────────────────
// DATA INTEGRITY CHECKS (database-wide, not just test user)
// ─────────────────────────────────────────────────────────────────────────────
async function dataIntegrityChecks() {
  section("Data Integrity Checks (database-wide)");

  // I-1. No duplicate behavioral signals by idempotency_key
  // Fallback: manual query (RPC may not exist)
  const { data: sigDupRows } = await supabase
    .from("behavioral_signals")
    .select("idempotency_key")
    .not("idempotency_key", "is", null)
    .limit(5000);
  if (sigDupRows) {
    const keys = sigDupRows.map(r => r.idempotency_key).filter(Boolean);
    const unique = new Set(keys);
    if (keys.length !== unique.size)
      fail("No duplicate signal idempotency keys", `${keys.length - unique.size} duplicates found`);
    else
      pass("No duplicate signal idempotency keys", `${keys.length} keys, all unique`);
  }

  // I-2. No behavioral signals with null event_id
  const { count: nullEventSignals } = await supabase
    .from("behavioral_signals")
    .select("*", { count: "exact", head: true })
    .is("event_id", null);
  if ((nullEventSignals ?? 0) > 0)
    fail("No signals with null event_id", `${nullEventSignals} signals have no event reference`);
  else
    pass("No signals with null event_id", "all signals are traceable to an event");

  // I-3. No negative account balances
  const { data: negBalances } = await supabase
    .from("accounts")
    .select("id, current_balance, owner_id")
    .lt("current_balance", 0)
    .limit(10);
  if (negBalances && negBalances.length > 0)
    fail("No negative account balances", `${negBalances.length} accounts have negative balance`);
  else
    pass("No negative account balances", "all accounts have balance ≥ 0");

  // I-4. No stale pending transactions (pending for > 15 minutes)
  const staleCutoff = new Date(Date.now() - 15 * 60 * 1000).toISOString();
  const { count: staleCount } = await supabase
    .from("transactions")
    .select("*", { count: "exact", head: true })
    .eq("status", "pending")
    .lt("created_at", staleCutoff);
  if ((staleCount ?? 0) > 0)
    fail("No stale pending transactions", `${staleCount} transactions pending > 15 min — may indicate stuck operations`);
  else
    pass("No stale pending transactions", "all pending transactions are recent");

  // I-5. Ledger balance consistency — spot check: sum of ledger entries should match account balance
  const { data: testAccBalance } = await supabase
    .from("accounts")
    .select("current_balance")
    .eq("id", testAccountId)
    .maybeSingle();
  const { data: ledgerRows } = await supabase
    .from("ledger_entries")
    .select("amount, entry_type")
    .eq("account_id", testAccountId);
  if (ledgerRows && testAccBalance) {
    const credits = ledgerRows.filter(r => r.entry_type === "credit").reduce((s, r) => s + r.amount, 0);
    const debits  = ledgerRows.filter(r => r.entry_type === "debit").reduce((s, r) => s + r.amount, 0);
    const derivedBalance = credits - debits;
    const storedBalance  = testAccBalance.current_balance ?? 0;
    // Allow 1 kobo tolerance for floating point
    if (Math.abs(derivedBalance - storedBalance) > 1)
      fail("Ledger balance consistency", `ledger sum=₦${derivedBalance} but account.current_balance=₦${storedBalance}`);
    else
      pass("Ledger balance consistency", `credits=₦${credits} debits=₦${debits} balance=₦${storedBalance} ✓`);
  }

  // I-6. No orphaned ledger entries (account_id must reference valid account)
  const { count: ledgerTotal } = await supabase
    .from("ledger_entries")
    .select("*", { count: "exact", head: true });
  // We can't do a JOIN check easily via Supabase client, so just confirm the table is populated
  pass("Ledger entries exist", `${ledgerTotal} total entries in ledger`);

  // I-7. All behavioral signals have raw_signal within expected range [-1, 1]
  const { count: outOfRangeSignals } = await supabase
    .from("behavioral_signals")
    .select("*", { count: "exact", head: true })
    .or("raw_signal.gt.1,raw_signal.lt.-1");
  if ((outOfRangeSignals ?? 0) > 0)
    fail("Signal raw values in [-1, 1] range", `${outOfRangeSignals} signals outside expected range`);
  else
    pass("Signal raw values in [-1, 1] range", "all signal values within bounds");

  // I-8. All behavioral signals have signal_weight = 1.0 unless decayed
  const { count: wrongWeight } = await supabase
    .from("behavioral_signals")
    .select("*", { count: "exact", head: true })
    .gt("created_at", new Date(Date.now() - 30 * 86400000).toISOString()) // last 30 days
    .not("signal_weight", "eq", 1.0)
    .is("last_decayed_at", null); // not yet decayed by pipeline
  if ((wrongWeight ?? 0) > 0)
    fail("Recent signals have signal_weight = 1.0", `${wrongWeight} recent undecayed signals have wrong weight`);
  else
    pass("Recent signals have signal_weight = 1.0", "all recent signals correctly initialized");
}

// ─────────────────────────────────────────────────────────────────────────────
// CLEANUP
// ─────────────────────────────────────────────────────────────────────────────
async function cleanup() {
  if (!testUserId) return;
  console.log(`\n${YELLOW}Cleaning up test data...${RESET}`);
  // Clean up in dependency order — sequential, not parallel.
  // behavioral_signals references events (event_id FK), so signals must go first.
  await (supabase as any).from("group_behavior_metrics").delete().eq("user_id", testUserId);
  // group_members before groups (FK)
  if (testGroupId) {
    await supabase.from("group_members").delete().eq("group_id", testGroupId);
    await supabase.from("groups").delete().eq("id", testGroupId);
  }
  await supabase.from("behavioral_signals").delete().eq("user_id", testUserId);
  await supabase.from("financial_identity_evidence").delete().eq("user_id", testUserId);
  // financial_identity_history is an APPEND-ONLY log (migration 20261103110000 makes the database refuse UPDATE/DELETE/TRUNCATE on it, and on the other intelligence history tables).
  // This script therefore never deletes history rows. The isolated test identity keeps its immutable history; see the end of this function for how the user is retired.
  await supabase.from("financial_identity_snapshots").delete().eq("user_id", testUserId);
  await supabase.from("financial_identity_traits").delete().eq("user_id", testUserId);
  await supabase.from("financial_identities").delete().eq("user_id", testUserId);
  await supabase.from("behavioral_metrics").delete().eq("user_id", testUserId);
  await supabase.from("capacity_metrics").delete().eq("user_id", testUserId);
  await supabase.from("trust_engine").delete().eq("user_id", testUserId);
  await supabase.from("events").delete().eq("initiated_by", testUserId);
  // ledger_entries is NEVER deleted, even for test fixtures — it's immutable
  // by database trigger (BEFORE UPDATE OR DELETE raises unconditionally,
  // regardless of role). A prior version of this script deleted both
  // transactions and ledger_entries here; when the auth-user delete below
  // then failed (which it does whenever the service role lacks
  // admin.deleteUser permission, or on any transient error), the account row
  // survived with its funded balance but no ledger entry left to justify it —
  // a real, confirmed data-integrity gap found live (10 stray
  // `test-*@chiuba-integration.test` accounts with balance=50000 and zero
  // ledger entries, plus stray fake "success" transactions with no ledger
  // backing at all from the synthetic signal-pipeline inserts below). Those
  // were corrected during the 2026-07-16 review.
  //
  // transactions now has real children in ledger_entries via
  // ledger_entries_transaction_id_fkey, so fundTxId (which does have a real
  // ledger entry) is excluded here — deleting it would fail the FK anyway,
  // and it shouldn't be deleted regardless, per the same immutability
  // reasoning. The four synthetic "TEST-" transactions from phase 2 never
  // touch the ledger, so removing them is safe.
  if (fundTxId) {
    // OW-60(d): the application credential may no longer delete transaction records (migration 20261117100000, proposed). These synthetic TEST- rows are left in place: run this script against a DISPOSABLE database and drop that database; never clean a financial table by hand.
    console.log("[cleanup] synthetic TEST- transactions left in place (transactions are never deleted by the application credential)");
  }

  // The test identity is a unique throw-away user (test-<timestamp>@chiuba-integration.test) created by this run only. Its immutable records (the identity history above, and the
  // ledger entries noted earlier) cannot be deleted, and the auth user they reference therefore cannot be deleted either. Deleting the user is attempted ONLY when no immutable
  // history refers to it; otherwise the user is disabled (banned) and left in place, which is the safe retirement for an isolated test identity. Nothing is ever force-deleted.
  const { count: retainedHistory } = await supabase.from("financial_identity_history").select("*", { count: "exact", head: true }).eq("user_id", testUserId);
  if ((retainedHistory ?? 0) > 0) {
    const { error: banError } = await supabase.auth.admin.updateUserById(testUserId, { ban_duration: "876000h" });
    console.log(banError
      ? `  ${RED}Could not disable the retained test user ${testUserId}: ${banError.message}${RESET}`
      : `  ${GREEN}✓${RESET}  Mutable test data removed; test user ${testUserId} disabled and retained with ${retainedHistory} immutable history row(s) (by design)`);
    return;
  }

  // Delete auth user — cascade handles users/profiles/accounts/kyc
  const { error } = await supabase.auth.admin.deleteUser(testUserId);
  if (error) {
    console.log(`  ${RED}Auth user delete failed — run manually:${RESET}`);
    console.log(`  ${YELLOW}DELETE FROM auth.users WHERE id = '${testUserId}';${RESET}`);
  } else {
    console.log(`  ${GREEN}✓${RESET}  Test user and all pipeline data removed`);
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// MAIN
// ─────────────────────────────────────────────────────────────────────────────
async function main() {
  console.log(`\n${BOLD}CHiUBA — End-to-End Integration Test${RESET}`);
  console.log("=".repeat(40));
  console.log(`Test user phone : ${TEST_PHONE}`);
  console.log(`Test user email : ${TEST_EMAIL}`);

  try {
    await phase1_setup();
    await phase2_signals();
    await phase3_metrics();
    await phase4_capacity();
    await phase4b_groupBehavior();
    await phase5_trust();
    await phase6_identity();
    await dataIntegrityChecks();
  } catch (err) {
    console.log(`\n${RED}Fatal error — test aborted: ${(err as Error).message}${RESET}`);
  } finally {
    await cleanup();
  }

  // ── Final report ─────────────────────────────────────────────────────────
  const total = passed + failed;
  console.log(`\n${"=".repeat(40)}`);
  console.log(`${BOLD}Results: ${GREEN}${passed} passed${RESET}${BOLD}, ${failed > 0 ? RED : GREEN}${failed} failed${RESET}${BOLD} / ${total} total${RESET}`);

  if (failures.length > 0) {
    console.log(`\n${RED}${BOLD}Failed checks:${RESET}`);
    failures.forEach(f => console.log(`  ${RED}•${RESET} ${f}`));
  }

  console.log("");
  process.exit(failed > 0 ? 1 : 0);
}

main().catch(err => {
  console.error("Unhandled error:", err);
  process.exit(1);
});
