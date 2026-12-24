import { describe, it, expect } from "vitest";
import { supabase } from "../../src/lib/supabase";
import { mapEventToNotification } from "../../src/lib/notificationEventMapping";
import { runSecuritySetupReminders } from "../../src/lib/securitySetup";
import { runSLABreachDetection } from "../../src/lib/supportIntelligence";
import { runDormantAccountReengagement } from "../../src/lib/reengagement";
import { runAnniversaryTracking } from "../../src/lib/anniversaryTracking";
import { runMissedContributionDetection, runGroupReminders } from "../../src/lib/groupCycles";
import { runAutomaticGroupPayouts } from "../../src/lib/payoutEngine";
import { runMonthlyMoneySummary } from "../../src/lib/moneySummary";
import { runUsagePrediction } from "../../src/lib/usagePrediction";
import { sendPlatformBroadcast } from "../../src/lib/broadcasts";
import { runKycIncompleteReminders } from "../../src/lib/kycReminder";
import { processPendingEvents as processPendingEventsOnce } from "../../src/lib/eventProcessor";

// The real processor takes the OLDEST 100 pending events per call (strict FIFO), so on a shared database that already holds older pending events a single call never reaches the
// event this test just created (3 of 31 tests failed in a full-file run on 2026-11-12; each passed alone and the file passed on rerun once the backlog was consumed). The tests'
// subject is what the real jobs and mapping produce, not the queue depth, so keep calling the real processor until it reports nothing left to do. No event is deleted or skipped.
async function processPendingEvents(): Promise<void> {
  for (let i = 0; i < 100; i++) {
    const r = await processPendingEventsOnce(200);
    if (r.processed + r.failed + r.skipped === 0) return;
  }
  throw new Error("pending-event backlog did not drain within 100 batches");
}
import { createTestUser } from "../helpers/testUser";
import { getUserAccount } from "../../src/lib/groupAccounts";
import { creditAccount, debitAccount } from "../../src/lib/ledger";
import { insertIdempotentTransaction } from "../../src/lib/idempotency";
import { v4 as uuidv4 } from "uuid";

// Master Implementation Roadmap — Phase 1 quick wins. One describe block per
// feature, appended to as each ships, so this file becomes the running
// regression suite for the whole roadmap's Phase 1.

describe("Roadmap Phase 1.1 — Utility Manual-Review Hold (MM-13)", () => {
  it("maps utility_manual_review_required to MM-13 with the biller label", async () => {
    const user = await createTestUser("roadmap-mm13");
    const mapped = await mapEventToNotification({
      id: "zz-roadmap-mm13", event_type: "utility_manual_review_required", aggregate_id: user.userId,
      payload: { biller_name: "Electricity" }, amount: 150000, initiated_by: null,
    });
    expect(mapped?.canonicalEventId).toBe("MM-13");
    expect(mapped?.templateVariables.biller_name).toBe("Electricity");
  });
});

describe("Roadmap Phase 1.2 — Chargeback Refund Crediting (MM-24)", () => {
  it("maps chargeback_resolved to MM-24 with the real refunded amount", async () => {
    const user = await createTestUser("roadmap-mm24");
    const mapped = await mapEventToNotification({
      id: "zz-roadmap-mm24", event_type: "chargeback_resolved", aggregate_id: user.userId,
      payload: { chargebackCaseId: "zz-case" }, amount: 5000, initiated_by: null,
    });
    expect(mapped?.canonicalEventId).toBe("MM-24");
    expect(mapped?.templateVariables.amount).toBe("5,000");
  });
});

describe("Roadmap Phase 1.9 — Missed-Contribution Recovery Nudge (GS-34)", () => {
  it("maps contribution_recovery_encouragement to GS-34", async () => {
    const user = await createTestUser("roadmap-gs34-map");
    const mapped = await mapEventToNotification({
      id: "zz-roadmap-gs34", event_type: "contribution_recovery_encouragement", aggregate_id: user.userId,
      payload: { groupName: "Test Circle" }, amount: null, initiated_by: null,
    });
    expect(mapped?.canonicalEventId).toBe("GS-34");
    expect(mapped?.templateVariables.group_name).toBe("Test Circle");
  });

  it("real bug fix regression: contribution_missed (GS-07) now reads the real camelCase groupName instead of always falling back to 'your group'", async () => {
    const user = await createTestUser("roadmap-gs07-fix");
    const mapped = await mapEventToNotification({
      id: "zz-roadmap-gs07", event_type: "contribution_missed", aggregate_id: user.userId,
      payload: { groupName: "Test Circle" }, amount: null, initiated_by: null,
    });
    expect(mapped?.canonicalEventId).toBe("GS-07");
    expect(mapped?.templateVariables.group_name).toBe("Test Circle"); // NOT "your group" — this was the bug
  });

  it("real job: a member's first missed cycle fires both GS-07 and GS-34 with the real group name", { timeout: 120000 }, async () => {
    const user = await createTestUser("roadmap-gs34-job", { withPhone: true });
    const groupName = `ZZ_TEST_GROUP_MISS_${Date.now()}`;

    const { data: group, error } = await supabase
      .from("groups")
      .insert({
        name: groupName, created_by: user.userId, contribution_amount: 1000,
        contribution_frequency: "weekly", start_date: new Date().toISOString().slice(0, 10),
        status: "active", current_cycle: 1,
      })
      .select("id").single();
    if (error) throw new Error(`Failed to create test group: ${error.message}`);

    const { data: member, error: memberError } = await supabase
      .from("group_members")
      .insert({ group_id: group.id, user_id: user.userId, role: "leader", status: "active" })
      .select("id").single();
    if (memberError) throw new Error(`Failed to create test member: ${memberError.message}`);

    const graceEndedYesterday = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
    await supabase.from("group_cycles").insert({
      group_id: group.id, cycle_number: 1,
      due_date: new Date(Date.now() - 3 * 24 * 3600 * 1000).toISOString(),
      grace_ends_at: graceEndedYesterday,
    });
    await supabase.from("group_cycle_contributions").insert({
      group_id: group.id, cycle_number: 1, member_id: member.id, user_id: user.userId, status: "pending",
    });

    const result = await runMissedContributionDetection();
    expect(result.success).toBe(true);

    await processPendingEvents();

    const { data: gs07 } = await supabase.from("notifications").select("rendered_copy").eq("user_id", user.userId).eq("event_type", "GS-07").maybeSingle();
    expect(gs07?.rendered_copy).toContain(groupName);

    const { data: gs34 } = await supabase.from("notifications").select("rendered_copy").eq("user_id", user.userId).eq("event_type", "GS-34").maybeSingle();
    expect(gs34?.rendered_copy).toBe(`There’s still time to catch up on ${groupName} — every cycle has room to recover.`);
  });
});

describe("Roadmap Phase 1.10 — Payout Delay Detection (GS-38)", () => {
  it("maps payout_delayed to GS-38 with group name and the expected-by date", async () => {
    const user = await createTestUser("roadmap-gs38-map");
    const mapped = await mapEventToNotification({
      id: "zz-roadmap-gs38", event_type: "payout_delayed", aggregate_id: user.userId,
      payload: { groupName: "Test Circle", expectedBy: "2026-08-01T00:00:00.000Z" }, amount: null, initiated_by: null,
    });
    expect(mapped?.canonicalEventId).toBe("GS-38");
    expect(mapped?.templateVariables.group_name).toBe("Test Circle");
  });

  it("real job: a payout stuck more than 24h past its grace period (empty pool, nothing contributed) fires GS-38 for the scheduled recipient", { timeout: 120000 }, async () => {
    const user = await createTestUser("roadmap-gs38-job", { withPhone: true });
    const groupName = `ZZ_TEST_GROUP_PAYOUT_DELAY_${Date.now()}`;

    const { data: group, error } = await supabase
      .from("groups")
      .insert({
        name: groupName, created_by: user.userId, contribution_amount: 1000,
        contribution_frequency: "weekly", start_date: new Date().toISOString().slice(0, 10),
        status: "active", current_cycle: 1,
      })
      .select("id").single();
    if (error) throw new Error(`Failed to create test group: ${error.message}`);

    await supabase
      .from("group_members")
      .insert({ group_id: group.id, user_id: user.userId, role: "leader", status: "active" });

    // Grace ended 2 days ago — well past the 24h delay threshold, and the
    // pool has nothing in it (no contributions were ever made), so
    // executeGroupPayout is guaranteed to fail with "not yet payable" rather
    // than actually succeed.
    await supabase.from("group_cycles").insert({
      group_id: group.id, cycle_number: 1,
      due_date: new Date(Date.now() - 5 * 24 * 3600 * 1000).toISOString(),
      grace_ends_at: new Date(Date.now() - 2 * 24 * 3600 * 1000).toISOString(),
      payout_recipient_user_id: user.userId, payout_position: 1,
    });

    const result = await runAutomaticGroupPayouts();
    expect(result.success).toBe(true);

    await processPendingEvents();

    const { data: gs38 } = await supabase.from("notifications").select("rendered_copy").eq("user_id", user.userId).eq("event_type", "GS-38").maybeSingle();
    expect(gs38?.rendered_copy).toContain(groupName);
  });
});

describe("Roadmap Phase 1.8 — Anniversary & Tenure Tracking (GS-33, RL-04)", () => {
  it("maps group_anniversary to GS-33 with a full 'N years' phrase", async () => {
    const user = await createTestUser("roadmap-gs33-map");
    const oneYear = await mapEventToNotification({
      id: "zz-roadmap-gs33-1", event_type: "group_anniversary", aggregate_id: user.userId,
      payload: { groupName: "Test Circle", years: 1 }, amount: null, initiated_by: null,
    });
    expect(oneYear?.canonicalEventId).toBe("GS-33");
    expect(oneYear?.templateVariables.years).toBe("1 year");

    const twoYears = await mapEventToNotification({
      id: "zz-roadmap-gs33-2", event_type: "group_anniversary", aggregate_id: user.userId,
      payload: { groupName: "Test Circle", years: 2 }, amount: null, initiated_by: null,
    });
    expect(twoYears?.templateVariables.years).toBe("2 years");
  });

  it("maps membership_milestone_reached to RL-04", async () => {
    const user = await createTestUser("roadmap-rl04-map");
    const mapped = await mapEventToNotification({
      id: "zz-roadmap-rl04", event_type: "membership_milestone_reached", aggregate_id: user.userId,
      payload: { label: "6 months" }, amount: null, initiated_by: null,
    });
    expect(mapped?.canonicalEventId).toBe("RL-04");
    expect(mapped?.templateVariables.milestone_label).toBe("6 months");
  });

  it("real job: a group created exactly 1 year ago fires GS-33 for its active member", { timeout: 120000 }, async () => {
    // runAnniversaryTracking() scans every group and every user in the DB —
    // this environment has accumulated a lot of test fixtures over this
    // session's history, so a real full run genuinely takes longer than
    // vitest's 60s default. Not a bug in the job; a scale characteristic of
    // running it against a long-lived dev database.
    const user = await createTestUser("roadmap-gs33-job", { withPhone: true });
    const oneYearAgo = new Date();
    oneYearAgo.setFullYear(oneYearAgo.getFullYear() - 1);
    const groupName = `ZZ_TEST_GROUP_ANNIV_${Date.now()}`;

    const { data: group, error } = await supabase
      .from("groups")
      .insert({
        name: groupName, created_by: user.userId, contribution_amount: 1000,
        contribution_frequency: "weekly", start_date: oneYearAgo.toISOString().slice(0, 10),
        created_at: oneYearAgo.toISOString(), status: "active",
      })
      .select("id").single();
    if (error) throw new Error(`Failed to create test group: ${error.message}`);

    await supabase.from("group_members").insert({
      group_id: group.id, user_id: user.userId, role: "leader", status: "active",
    });

    const result = await runAnniversaryTracking();
    expect(result.success).toBe(true);
    await processPendingEvents();

    const { data: notif } = await supabase
      .from("notifications")
      .select("rendered_copy")
      .eq("user_id", user.userId)
      .eq("event_type", "GS-33")
      .maybeSingle();
    expect(notif?.rendered_copy).toBe(`It’s been 1 year since ${groupName} started. Look how far you’ve all come.`);
  });

  it("real job: a user created exactly 1 month ago fires RL-04", { timeout: 120000 }, async () => {
    const user = await createTestUser("roadmap-rl04-job");
    const oneMonthAgo = new Date();
    oneMonthAgo.setMonth(oneMonthAgo.getMonth() - 1);
    await supabase.from("users").update({ created_at: oneMonthAgo.toISOString() }).eq("id", user.userId);

    // Scoped to this test's own user: the job otherwise scans every user in the shared dev
    // database, which fires milestones for every old fixture that shares today's day-of-month.
    const result = await runAnniversaryTracking({ userIds: [user.userId] });
    expect(result.success).toBe(true);
    await processPendingEvents();

    const { data: notif } = await supabase
      .from("notifications")
      .select("rendered_copy")
      .eq("user_id", user.userId)
      .eq("event_type", "RL-04")
      .maybeSingle();
    expect(notif?.rendered_copy).toBe("It’s been 1 month since you joined CHiUBA — here’s to the next one.");
  });
});

describe("Roadmap Phase 1.7 — Dormant Account Re-engagement (RL-03)", () => {
  it("maps account_reengagement_nudge to RL-03 with a resolved first name", async () => {
    const user = await createTestUser("roadmap-rl03-map");
    const mapped = await mapEventToNotification({
      id: "zz-roadmap-rl03", event_type: "account_reengagement_nudge", aggregate_id: user.userId,
      payload: {}, amount: null, initiated_by: null,
    });
    expect(mapped?.canonicalEventId).toBe("RL-03");
    expect(mapped?.templateVariables.first_name).toBe("ZZ_TEST_FIXTURE");
  });

  it("real job: nudges a user with no login in 30+ days, respects the cooldown", async () => {
    const user = await createTestUser("roadmap-rl03-job");
    const fortyDaysAgo = new Date(Date.now() - 40 * 24 * 3600 * 1000).toISOString();
    await supabase.from("users").update({ last_login_at: fortyDaysAgo }).eq("id", user.userId);

    const result = await runDormantAccountReengagement({ userIds: [user.userId] });
    expect(result.success).toBe(true);

    await processPendingEvents();

    const { data: notif } = await supabase
      .from("notifications")
      .select("rendered_copy")
      .eq("user_id", user.userId)
      .eq("event_type", "RL-03")
      .maybeSingle();
    expect(notif?.rendered_copy).toContain("We haven’t seen you in a while");

    await runDormantAccountReengagement({ userIds: [user.userId] });
    const { data: allReminders } = await supabase.from("notifications").select("id").eq("user_id", user.userId).eq("event_type", "RL-03");
    expect(allReminders?.length).toBe(1);
  });
});

describe("Roadmap Phase 1.6 — Phone Re-Verification (IG-04)", () => {
  it("maps phone_verified to IG-04", async () => {
    const user = await createTestUser("roadmap-ig04");
    const mapped = await mapEventToNotification({
      id: "zz-roadmap-ig04", event_type: "phone_verified", aggregate_id: user.userId,
      payload: {}, amount: null, initiated_by: null,
    });
    expect(mapped?.canonicalEventId).toBe("IG-04");
  });
});

describe("Roadmap Phase 1.5 — Support SLA User-Facing Nudge (SC-09)", () => {
  it("maps support_ticket_taking_longer to SC-09 with ticket_id and a future date", async () => {
    const user = await createTestUser("roadmap-sc09-map");
    const mapped = await mapEventToNotification({
      id: "zz-roadmap-sc09", event_type: "support_ticket_taking_longer", aggregate_id: user.userId,
      payload: { ticketRef: "TK-2026-ABC123", expectedUpdateBy: "2026-08-15T00:00:00.000Z" }, amount: null, initiated_by: null,
    });
    expect(mapped?.canonicalEventId).toBe("SC-09");
    expect(mapped?.templateVariables.ticket_id).toBe("TK-2026-ABC123");
    expect(mapped?.templateVariables.date).not.toBe("");
  });

  it("real job: a breached high-priority ticket fires both the internal SC-08 signal and the real user-facing SC-09 notification", async () => {
    const user = await createTestUser("roadmap-sc09-job");
    const tenHoursAgo = new Date(Date.now() - 10 * 3600 * 1000).toISOString();

    const { data: ticket, error } = await supabase
      .from("support_tickets")
      .insert({
        org_id: "94b405cd-2136-4a48-8535-5128f681dd0c", user_id: user.userId, ticket_type: "Transactions & Payments",
        subject: "Test SLA breach ticket", description: "Verification ticket for SC-09",
        status: "open", priority: "high", created_at: tenHoursAgo,
      })
      .select("id")
      .single();
    if (error) throw new Error(`Failed to create test ticket: ${error.message}`);

    const result = await runSLABreachDetection();
    expect(result.success).toBe(true);
    expect(result.newlyBreached).toBeGreaterThanOrEqual(1);

    await processPendingEvents();

    const { data: notif } = await supabase
      .from("notifications")
      .select("rendered_copy")
      .eq("user_id", user.userId)
      .eq("event_type", "SC-09")
      .maybeSingle();
    expect(notif?.rendered_copy).toContain("is taking a bit longer than usual");

    // Cleanup
    await supabase.from("support_tickets").delete().eq("id", ticket.id);
  });
});

describe("Roadmap Phase 1.4 — Security Setup Completeness Check (SR-10)", () => {
  it("maps security_setup_incomplete to SR-10", async () => {
    const user = await createTestUser("roadmap-sr10-map");
    const mapped = await mapEventToNotification({
      id: "zz-roadmap-sr10", event_type: "security_setup_incomplete", aggregate_id: user.userId,
      payload: {}, amount: null, initiated_by: null,
    });
    expect(mapped?.canonicalEventId).toBe("SR-10");
  });

  it("real job: reminds a user who onboarded 8+ days ago and never set a PIN, respects the grace period and cooldown", async () => {
    const user = await createTestUser("roadmap-sr10-job");
    const eightDaysAgo = new Date(Date.now() - 8 * 24 * 3600 * 1000).toISOString();

    // Simulate "onboarded over a week ago, still no PIN" — createTestUser's
    // onboarding RPC leaves onboarding_completed=false and created_at=now,
    // neither of which would match the real job's real query.
    await supabase.from("profiles").update({ onboarding_completed: true, created_at: eightDaysAgo }).eq("user_id", user.userId);

    const result = await runSecuritySetupReminders({ userIds: [user.userId] });
    expect(result.success).toBe(true);

    // emitEvent() only writes the raw events-table row — turning it into a
    // notification is eventProcessor.ts's separate, normally-scheduled job.
    // Not a bug in the new code; the test needs to drive both steps.
    await processPendingEvents();

    const { data: notif } = await supabase
      .from("notifications")
      .select("id, rendered_copy")
      .eq("user_id", user.userId)
      .eq("event_type", "SR-10")
      .maybeSingle();
    expect(notif?.rendered_copy).toBe("Adding a PIN or fingerprint takes a minute and makes your account harder to access without you.");

    // Second run within the cooldown window must not create a duplicate.
    await runSecuritySetupReminders({ userIds: [user.userId] });
    const { data: allReminders } = await supabase
      .from("notifications")
      .select("id")
      .eq("user_id", user.userId)
      .eq("event_type", "SR-10");
    expect(allReminders?.length).toBe(1);
  });
});

describe("Roadmap Phase 1.3 — Biometric Settings Endpoint (SR-15)", () => {
  it("maps biometric_setting_changed to SR-15 with enabled/disabled status", async () => {
    const user = await createTestUser("roadmap-sr15");
    const enabled = await mapEventToNotification({
      id: "zz-roadmap-sr15-on", event_type: "biometric_setting_changed", aggregate_id: user.userId,
      payload: { status: "enabled" }, amount: null, initiated_by: null,
    });
    expect(enabled?.canonicalEventId).toBe("SR-15");
    expect(enabled?.templateVariables.status).toBe("enabled");

    const disabled = await mapEventToNotification({
      id: "zz-roadmap-sr15-off", event_type: "biometric_setting_changed", aggregate_id: user.userId,
      payload: { status: "disabled" }, amount: null, initiated_by: null,
    });
    expect(disabled?.templateVariables.status).toBe("disabled");
  });
});

describe("Roadmap Phase 2.1 — Money Summary / Digest Engine (MM-18)", () => {
  it("maps money_summary_generated to MM-18 with formatted amounts", async () => {
    const user = await createTestUser("roadmap-mm18-map");
    const mapped = await mapEventToNotification({
      id: "zz-roadmap-mm18", event_type: "money_summary_generated", aggregate_id: user.userId,
      payload: { month: "July", totalIn: 50000, totalOut: 20000, net: 30000 }, amount: null, initiated_by: null,
    });
    expect(mapped?.canonicalEventId).toBe("MM-18");
    expect(mapped?.templateVariables.month).toBe("July");
    expect(mapped?.templateVariables.total_in).toBe("50,000");
    expect(mapped?.templateVariables.total_out).toBe("20,000");
    expect(mapped?.templateVariables.net).toBe("30,000");
  });

  it("real job: a user with real ledger activity this month gets a real MM-18 summary with the right totals", { timeout: 300000 }, async () => {
    const user = await createTestUser("roadmap-mm18-job", { withPhone: true });
    const account = await getUserAccount(user.userId);
    if (!account) throw new Error("Test user has no active account");

    const creditTxId = uuidv4();
    await insertIdempotentTransaction({
      id: creditTxId, reference: `REF-${Date.now()}-CR`, transaction_type: "deposit",
      status: "success", total_amount: 50000, currency: "NGN", initiated_by: user.userId, metadata: {},
    });
    await creditAccount({ accountId: account.id, transactionId: creditTxId, amount: 50000, description: "ZZ test credit" });

    const debitTxId = uuidv4();
    await insertIdempotentTransaction({
      id: debitTxId, reference: `REF-${Date.now()}-DR`, transaction_type: "withdrawal",
      status: "success", total_amount: 20000, currency: "NGN", initiated_by: user.userId, metadata: {},
    });
    await debitAccount({ accountId: account.id, transactionId: debitTxId, amount: 20000, description: "ZZ test debit" });

    // Ledger entries are insert-only/immutable (no legitimate way to
    // backdate created_at for a test fixture), so instead of trying to place
    // these entries "last month," we ask the job to run "as of" the 1st of
    // next month — its previous-month window then lands exactly on the real
    // calendar month these entries were just created in.
    const now = new Date();
    const asOf = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)).toISOString();

    const result = await runMonthlyMoneySummary(asOf, { ownerIds: [user.userId] });
    expect(result.success).toBe(true);

    await processPendingEvents();

    const { data: mm18 } = await supabase.from("notifications").select("rendered_copy").eq("user_id", user.userId).eq("event_type", "MM-18").maybeSingle();
    expect(mm18?.rendered_copy).toContain("30,000");
  });
});

describe("Roadmap Phase 2.2 — Balance & Usage Monitoring (MM-14, MM-17)", () => {
  it("maps low_balance_warning to MM-14 with balance/amount/date", async () => {
    const user = await createTestUser("roadmap-mm14-map");
    const mapped = await mapEventToNotification({
      id: "zz-roadmap-mm14", event_type: "low_balance_warning", aggregate_id: user.userId,
      payload: { balance: 0, amount: 5000, date: "2026-08-01T00:00:00.000Z" }, amount: null, initiated_by: null,
    });
    expect(mapped?.canonicalEventId).toBe("MM-14");
    expect(mapped?.templateVariables.balance).toBe("0");
    expect(mapped?.templateVariables.amount).toBe("5,000");
  });

  it("maps utility_low_balance_predicted to MM-17 with no variables", async () => {
    const user = await createTestUser("roadmap-mm17-map");
    const mapped = await mapEventToNotification({
      id: "zz-roadmap-mm17", event_type: "utility_low_balance_predicted", aggregate_id: user.userId,
      payload: { avgIntervalDays: 3, daysSinceLast: 3 }, amount: null, initiated_by: null,
    });
    expect(mapped?.canonicalEventId).toBe("MM-17");
  });

  it("real job: a member whose wallet balance can't cover their due-soon contribution gets a real MM-14 warning", { timeout: 300000 }, async () => {
    const user = await createTestUser("roadmap-mm14-job", { withPhone: true });
    const groupName = `ZZ_TEST_GROUP_LOW_BALANCE_${Date.now()}`;

    const { data: group, error } = await supabase
      .from("groups")
      .insert({
        name: groupName, created_by: user.userId, contribution_amount: 5000,
        contribution_frequency: "weekly", start_date: new Date().toISOString().slice(0, 10),
        status: "active", current_cycle: 1,
      })
      .select("id").single();
    if (error) throw new Error(`Failed to create test group: ${error.message}`);

    const { data: member, error: memberError } = await supabase
      .from("group_members")
      .insert({ group_id: group.id, user_id: user.userId, role: "leader", status: "active" })
      .select("id").single();
    if (memberError) throw new Error(`Failed to create test member: ${memberError.message}`);

    const dueDate = new Date(Date.now() + 2 * 24 * 3600 * 1000).toISOString();
    await supabase.from("group_cycles").insert({
      group_id: group.id, cycle_number: 1,
      due_date: dueDate,
      grace_ends_at: new Date(Date.now() + 9 * 24 * 3600 * 1000).toISOString(),
    });
    await supabase.from("group_cycle_contributions").insert({
      group_id: group.id, cycle_number: 1, member_id: member.id, user_id: user.userId, status: "pending",
    });

    const result = await runGroupReminders();
    expect(result.success).toBe(true);

    await processPendingEvents();

    const { data: mm14 } = await supabase.from("notifications").select("rendered_copy").eq("user_id", user.userId).eq("event_type", "MM-14").maybeSingle();
    expect(mm14?.rendered_copy).toContain("5,000"); // the balance (a brand-new test user's real ₦0) can't cover it
  });

  it("real job: three airtime/data purchases 3 days apart, with 3 days since the last one, predict a real MM-17 nudge", { timeout: 300000 }, async () => {
    const user = await createTestUser("roadmap-mm17-job");

    const purchaseDaysAgo = [9, 6, 3];
    for (const daysAgo of purchaseDaysAgo) {
      const txId = uuidv4();
      await insertIdempotentTransaction({
        id: txId, reference: `REF-${Date.now()}-${daysAgo}`, transaction_type: "airtime",
        status: "success", total_amount: 500, currency: "NGN", initiated_by: user.userId, metadata: {},
        created_at: new Date(Date.now() - daysAgo * 24 * 3600 * 1000).toISOString(),
      });
    }

    const result = await runUsagePrediction();
    expect(result.success).toBe(true);

    await processPendingEvents();

    const { data: mm17 } = await supabase.from("notifications").select("rendered_copy").eq("user_id", user.userId).eq("event_type", "MM-17").maybeSingle();
    expect(mm17?.rendered_copy).toBeTruthy();
  });
});

describe("Roadmap Phase 2.3 — Platform Broadcast System (RT-02, RL-10, RL-11)", () => {
  it("maps incident_notice to RT-02 with the affected feature", async () => {
    const user = await createTestUser("roadmap-rt02-map");
    const mapped = await mapEventToNotification({
      id: "zz-roadmap-rt02", event_type: "incident_notice", aggregate_id: user.userId,
      payload: { feature: "Bill Payments" }, amount: null, initiated_by: null,
    });
    expect(mapped?.canonicalEventId).toBe("RT-02");
    expect(mapped?.templateVariables.feature).toBe("Bill Payments");
  });

  it("maps feature_announced to RL-10 with the new feature's name", async () => {
    const user = await createTestUser("roadmap-rl10-map");
    const mapped = await mapEventToNotification({
      id: "zz-roadmap-rl10", event_type: "feature_announced", aggregate_id: user.userId,
      payload: { feature: "Recurring Payments" }, amount: null, initiated_by: null,
    });
    expect(mapped?.canonicalEventId).toBe("RL-10");
    expect(mapped?.templateVariables.feature_name).toBe("Recurring Payments");
  });

  it("maps policy_update_notice to RL-11 with no variables", async () => {
    const user = await createTestUser("roadmap-rl11-map");
    const mapped = await mapEventToNotification({
      id: "zz-roadmap-rl11", event_type: "policy_update_notice", aggregate_id: user.userId,
      payload: {}, amount: null, initiated_by: null,
    });
    expect(mapped?.canonicalEventId).toBe("RL-11");
  });

  it("real job: sendPlatformBroadcast fans a real feature announcement out to its recipient list", { timeout: 60000 }, async () => {
    const user = await createTestUser("roadmap-rl10-job", { withPhone: true });

    // Scoped to just this test's own user via recipientUserIds — the
    // production route (no override) defaults to every active user on the
    // platform; fanning out to the real accumulated dev DB's entire user
    // base here would both be extremely slow and pollute every other test
    // fixture's notifications with a bogus broadcast.
    const { recipientCount } = await sendPlatformBroadcast({ broadcastType: "feature_announcement", feature: "ZZ Test Feature", recipientUserIds: [user.userId] });
    expect(recipientCount).toBe(1);

    await processPendingEvents();

    const { data: rl10 } = await supabase.from("notifications").select("rendered_copy").eq("user_id", user.userId).eq("event_type", "RL-10").maybeSingle();
    expect(rl10?.rendered_copy).toContain("ZZ Test Feature");
  });
});

describe("Roadmap Phase 2.4 — KYC-Incomplete Gentle Reminder (RL-02)", () => {
  it("maps kyc_incomplete_reminder to RL-02 with no variables", async () => {
    const user = await createTestUser("roadmap-rl02-map");
    const mapped = await mapEventToNotification({
      id: "zz-roadmap-rl02", event_type: "kyc_incomplete_reminder", aggregate_id: user.userId,
      payload: {}, amount: null, initiated_by: null,
    });
    expect(mapped?.canonicalEventId).toBe("RL-02");
  });

  it("real job: reminds a user who onboarded 3+ days ago and never submitted KYC, respects the grace period and cooldown", { timeout: 120000 }, async () => {
    // Same scale characteristic as GS-33/RL-04's anniversary job above —
    // runKycIncompleteReminders() scans every onboarded-but-unverified
    // profile in the DB, and this dev environment has accumulated a lot of
    // test fixtures (many left with kyc_status still 'pending'/kyc_tier 0)
    // over this session's history, so a real full run genuinely takes
    // longer than vitest's 60s default. Not a bug in the job.
    const user = await createTestUser("roadmap-rl02-job");
    const fourDaysAgo = new Date(Date.now() - 4 * 24 * 3600 * 1000).toISOString();

    // createTestUser's onboarding RPC leaves onboarding_completed=false and
    // created_at=now, neither of which would match the real job's real query
    // — kyc_status/kyc_tier are already the real 'pending'/0 defaults, so
    // only these two need forcing. Same pattern as SR-10's test.
    await supabase.from("profiles").update({ onboarding_completed: true, created_at: fourDaysAgo }).eq("user_id", user.userId);

    const result = await runKycIncompleteReminders();
    expect(result.success).toBe(true);

    await processPendingEvents();

    const { data: notif } = await supabase
      .from("notifications")
      .select("id, rendered_copy")
      .eq("user_id", user.userId)
      .eq("event_type", "RL-02")
      .maybeSingle();
    expect(notif?.rendered_copy).toBe("Finish verifying your account to unlock transfers, group savings, and higher limits — it only takes a few minutes.");

    // Second run within the cooldown window must not create a duplicate.
    await runKycIncompleteReminders();
    const { data: allReminders } = await supabase
      .from("notifications")
      .select("id")
      .eq("user_id", user.userId)
      .eq("event_type", "RL-02");
    expect(allReminders?.length).toBe(1);
  });
});
