import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { permitRewardsLocal, setPolicyLocal } from "../helpers/operatingPolicyLocal";
import { randomUUID } from "node:crypto";
import { normalizeNigerianMobile } from "../../src/lib/phone";
// A scheduled instruction must carry the customer's approval (founder decision 4); the fixtures supply one exactly as the route does, so enforcement stays ON.
const testAuth = () => ({ authId: randomUUID(), method: "pin" as const, idempotencyKey: randomUUID(), replay: false });
import { supabase } from "../../src/lib/supabase";
import { mapEventToNotification } from "../../src/lib/notificationEventMapping";
import { emitEvent } from "../../src/lib/events";
import { processPendingEvents } from "../../src/lib/eventProcessor";
import { createTestUser } from "../helpers/testUser";
import { trackLoginDeviceAndSession, removeDevice } from "../../src/lib/deviceTracking";
import { recomputeRiskProfile } from "../../src/lib/fraud";
import { createScheduledPayment, cancelScheduledPayment, runScheduledPayments } from "../../src/lib/scheduledPayments";
import { getUserAccount } from "../../src/lib/groupAccounts";
import { creditAccount } from "../../src/lib/ledger";
import { insertIdempotentTransaction } from "../../src/lib/idempotency";
import { v4 as uuidv4 } from "uuid";
import { triggerTrust } from "../../src/lib/trust";
import { sendReferralInvitation, linkReferralOnSignup, creditReferralRewardIfEligible } from "../../src/lib/referrals";
import { getActiveReferralRewardPolicy, computeReferralRewardAmount, createReferralRewardPolicy } from "../../src/lib/referralRewardPolicy";
import { runBirthdayTracking } from "../../src/lib/birthdayTracking";

// The referral-policy tests below switch the ONE active policy row in the shared
// database and put it back in a `finally` block. A run that is killed in
// between (a timeout, the machine running out of memory, a manual kill) never
// reaches that block and leaves a ZZ_TEST policy active, which then fails every
// later run's "seeded default" and referral-reward tests. This puts back the
// most recent non-test policy, and only ever when the active policy is a leftover
// ZZ_TEST one: it never replaces a real policy.
beforeAll(async () => {
  const active = await getActiveReferralRewardPolicy();
  if (!active || !active.name.startsWith("ZZ_TEST")) return;
  const { data: seeded } = await supabase
    .from("referral_reward_policies")
    .select("name, config, created_by")
    .not("name", "ilike", "ZZ_TEST%")
    .order("created_at", { ascending: false })
    .limit(1)
    .single();
  if (!seeded) throw new Error("A leftover ZZ_TEST referral policy is active and no earlier real policy exists to restore");
  await createReferralRewardPolicy({ name: seeded.name, config: seeded.config, createdBy: seeded.created_by });
});

// Roadmap continuation past Phase 2 (see docs/WHAT_NOT_DONE_YET.md's
// 2026-07-30 note — 39 events remained genuinely Feature Not Yet Built,
// grouped into 9 remaining features here). One describe block per feature,
// appended to as each ships, same running-regression-suite convention as
// roadmap-phase1.test.ts. RW-06 (Cashback) and RL-12 (Birthday) are
// deliberately excluded — both formally deferred, not part of this file.

describe("Feature 1/9 — Identity Documents Upload (IG-07)", () => {
  it("maps identity_documents_uploaded to IG-07 with no variables", async () => {
    const user = await createTestUser("ig07-map");
    const mapped = await mapEventToNotification({
      id: "zz-ig07-map", event_type: "identity_documents_uploaded", aggregate_id: user.userId,
      payload: {}, amount: null, initiated_by: null,
    });
    expect(mapped?.canonicalEventId).toBe("IG-07");
  });

  it("real flow: recording an uploaded document (identity_documents, pre-existing table hardened this pass) fires IG-07", async () => {
    const user = await createTestUser("ig07-job");

    // Mirrors exactly what POST /auth/identity-documents does after the
    // client's direct-to-storage upload completes — no HTTP layer exists in
    // this test suite (confirmed: no supertest anywhere in this repo), same
    // convention already used for every other route-based roadmap feature
    // (SR-15, IG-04) in roadmap-phase1.test.ts.
    const { data: doc, error } = await supabase
      .from("identity_documents")
      .insert({
        user_id: user.userId,
        document_type: "national_id",
        document_url: `${user.userId}/national_id/${Date.now()}.jpg`,
      })
      .select("id, status, reviewed_at")
      .single();
    if (error) throw new Error(`Failed to insert identity_documents row: ${error.message}`);

    // The hardened defaults (20260822_identity_documents_hardening.sql)
    // should hold even though this pre-existing table long predates any
    // application code writing to it.
    expect(doc.status).toBe("pending");
    expect(doc.reviewed_at).toBeNull();

    await emitEvent({
      eventType: "identity_documents_uploaded",
      aggregateId: user.userId,
      aggregateType: "user",
      payload: {},
      source: "auth",
    });
    await processPendingEvents();

    const { data: notif } = await supabase
      .from("notifications")
      .select("rendered_copy")
      .eq("user_id", user.userId)
      .eq("event_type", "IG-07")
      .maybeSingle();
    expect(notif?.rendered_copy).toBe("Your documents are safely on file.");
  });

  it("rejects an invalid document_type at the DB constraint level (20260822 hardening)", async () => {
    const user = await createTestUser("ig07-constraint");
    const { error } = await supabase
      .from("identity_documents")
      .insert({ user_id: user.userId, document_type: "not_a_real_type", document_url: "x" });
    expect(error).not.toBeNull();
  });
});

describe("Feature 2/9 — Device Management & New-Device/Location Login (SR-09, SR-11, SR-12, SR-16)", () => {
  it("maps device_registered/new_device_login/device_removed/login_new_location to their canonical IDs", async () => {
    const user = await createTestUser("sr0911-map");
    const registered = await mapEventToNotification({
      id: "zz-sr11", event_type: "device_registered", aggregate_id: user.userId, payload: {}, amount: null, initiated_by: null,
    });
    expect(registered?.canonicalEventId).toBe("SR-11");

    const newDeviceLogin = await mapEventToNotification({
      id: "zz-sr09", event_type: "new_device_login", aggregate_id: user.userId, payload: {}, amount: null, initiated_by: null,
    });
    expect(newDeviceLogin?.canonicalEventId).toBe("SR-09");

    const removed = await mapEventToNotification({
      id: "zz-sr12", event_type: "device_removed", aggregate_id: user.userId, payload: {}, amount: null, initiated_by: null,
    });
    expect(removed?.canonicalEventId).toBe("SR-12");

    const newLocation = await mapEventToNotification({
      id: "zz-sr16", event_type: "login_new_location", aggregate_id: user.userId,
      payload: { location: "Abuja, Nigeria" }, amount: null, initiated_by: null,
    });
    expect(newLocation?.canonicalEventId).toBe("SR-16");
    expect(newLocation?.templateVariables.location).toBe("Abuja, Nigeria");
  });

  it("real flow: a device's first-ever login registers it and fires both SR-09 and SR-11; a second login from the same device fires neither", async () => {
    const user = await createTestUser("sr0911-job", { withPhone: true });
    const fingerprint = `zz-device-${Date.now()}`;

    await trackLoginDeviceAndSession({ userId: user.userId, ip: "41.58.0.1", deviceFingerprint: fingerprint, deviceType: "ios" });
    await processPendingEvents();

    const { data: device } = await supabase.from("devices").select("device_id, trusted").eq("user_id", user.userId).eq("device_fingerprint", fingerprint).maybeSingle();
    expect(device?.trusted).toBe(true);

    const { data: sr11 } = await supabase.from("notifications").select("id").eq("user_id", user.userId).eq("event_type", "SR-11").maybeSingle();
    expect(sr11).not.toBeNull();
    const { data: sr09 } = await supabase.from("notifications").select("id").eq("user_id", user.userId).eq("event_type", "SR-09").maybeSingle();
    expect(sr09).not.toBeNull();

    // Second login, same fingerprint — no new device, so no second SR-11/SR-09.
    await trackLoginDeviceAndSession({ userId: user.userId, ip: "41.58.0.1", deviceFingerprint: fingerprint, deviceType: "ios" });
    await processPendingEvents();

    const { data: sr11Rows } = await supabase.from("notifications").select("id").eq("user_id", user.userId).eq("event_type", "SR-11");
    expect(sr11Rows?.length).toBe(1);
  });

  it("real flow: a login from a new location (vs. the most recent prior session) fires SR-16; the very first login never does", async () => {
    const user = await createTestUser("sr16-job", { withPhone: true });

    // First-ever login has no prior session to compare against — must not fire.
    await trackLoginDeviceAndSession({ userId: user.userId, ip: "105.112.4.8" });
    await processPendingEvents();
    const { data: firstLoginSr16 } = await supabase.from("notifications").select("id").eq("user_id", user.userId).eq("event_type", "SR-16").maybeSingle();
    expect(firstLoginSr16).toBeNull();

    // Second login from a different IP (mock resolver returns a
    // deterministic-but-distinct location per IP) — a real crossing.
    await trackLoginDeviceAndSession({ userId: user.userId, ip: "197.210.0.2" });
    await processPendingEvents();
    const { data: sr16 } = await supabase.from("notifications").select("rendered_copy").eq("user_id", user.userId).eq("event_type", "SR-16").maybeSingle();
    expect(sr16?.rendered_copy).toContain("197.210.0.2");

    // Third login, same IP as the second — no new crossing.
    await trackLoginDeviceAndSession({ userId: user.userId, ip: "197.210.0.2" });
    await processPendingEvents();
    const { data: sr16Rows } = await supabase.from("notifications").select("id").eq("user_id", user.userId).eq("event_type", "SR-16");
    expect(sr16Rows?.length).toBe(1);
  });

  it("real flow: removeDevice deletes the device, deactivates its sessions, and fires SR-12", async () => {
    const user = await createTestUser("sr12-job", { withPhone: true });
    const fingerprint = `zz-device-remove-${Date.now()}`;

    await trackLoginDeviceAndSession({ userId: user.userId, ip: "105.112.4.9", deviceFingerprint: fingerprint, deviceType: "android" });
    const { data: device } = await supabase.from("devices").select("device_id").eq("user_id", user.userId).eq("device_fingerprint", fingerprint).single();
    const { data: sessionBefore } = await supabase.from("sessions").select("session_id").eq("device_id", device!.device_id).single();

    const result = await removeDevice(user.userId, device!.device_id);
    expect(result.success).toBe(true);

    const { data: goneDevice } = await supabase.from("devices").select("device_id").eq("device_id", device!.device_id).maybeSingle();
    expect(goneDevice).toBeNull();

    // The session row survives (never deleted, per CLAUDE.md's ledger/audit
    // immutability posture) — only its device link is cleared, since
    // sessions.device_id -> devices.device_id has no cascade/set-null of its
    // own and would otherwise block the device DELETE.
    const { data: session } = await supabase.from("sessions").select("is_active, device_id").eq("session_id", sessionBefore!.session_id).single();
    expect(session?.is_active).toBe(false);
    expect(session?.device_id).toBeNull();

    await processPendingEvents();
    const { data: sr12 } = await supabase.from("notifications").select("rendered_copy").eq("user_id", user.userId).eq("event_type", "SR-12").maybeSingle();
    expect(sr12?.rendered_copy).toBe("A device was removed from your account. Check Security settings if that wasn’t you.");
  });

  it("removeDevice refuses to remove a device belonging to a different user", async () => {
    const owner = await createTestUser("sr12-owner");
    const attacker = await createTestUser("sr12-attacker");
    const fingerprint = `zz-device-ownercheck-${Date.now()}`;

    await trackLoginDeviceAndSession({ userId: owner.userId, ip: "105.112.4.10", deviceFingerprint: fingerprint });
    const { data: device } = await supabase.from("devices").select("device_id").eq("user_id", owner.userId).eq("device_fingerprint", fingerprint).single();

    const result = await removeDevice(attacker.userId, device!.device_id);
    expect(result.success).toBe(false);

    const { data: stillThere } = await supabase.from("devices").select("device_id").eq("device_id", device!.device_id).maybeSingle();
    expect(stillThere).not.toBeNull();
  });
});

describe("Feature 3/9 — Step-Up Re-Auth & Account Restriction (SR-17, SR-18, SR-19)", () => {
  it("maps reauth_required/account_restricted_pending_review/additional_verification_required to SR-17/18/19", async () => {
    const user = await createTestUser("sr171819-map");
    const sr17 = await mapEventToNotification({
      id: "zz-sr17", event_type: "reauth_required", aggregate_id: user.userId, payload: {}, amount: null, initiated_by: null,
    });
    expect(sr17?.canonicalEventId).toBe("SR-17");

    const sr18 = await mapEventToNotification({
      id: "zz-sr18", event_type: "account_restricted_pending_review", aggregate_id: user.userId, payload: {}, amount: null, initiated_by: null,
    });
    expect(sr18?.canonicalEventId).toBe("SR-18");

    const sr19 = await mapEventToNotification({
      id: "zz-sr19", event_type: "additional_verification_required", aggregate_id: user.userId, payload: {}, amount: null, initiated_by: null,
    });
    expect(sr19?.canonicalEventId).toBe("SR-19");
  });

  it("real flow: risk_state escalating to 'restricted' (a sanctions match) fires both SR-17 and SR-18, but never on the first-ever computation", async () => {
    const user = await createTestUser("sr1718-job");

    // Fixture state this test's premise needs. The shared helper creates fully
    // set-up users at verification_level 1 (changed 2026-09-25 with the liveness
    // check), which scores identity_risk 0.25 ('watch'); the premise below is a
    // brand-new, UNVERIFIED (Tier 0) user, so put the fixture in exactly that
    // state. Fixture only — computeIdentityRisk and all risk logic are untouched.
    await supabase.from("identity_verification").upsert({ user_id: user.userId, verification_level: 0 }, { onConflict: "user_id" });

    // First-ever computation for a brand-new, unverified (Tier 0) user
    // already lands on 'review' (identity_risk alone is 0.6) — but there's
    // no prior state to have crossed from, so nothing should fire yet. Same
    // "never on the user's first-ever score" rule as IG-08.
    await recomputeRiskProfile(user.userId);
    const { data: baseline } = await supabase.from("risk_profiles").select("risk_state").eq("user_id", user.userId).single();
    expect(baseline.risk_state).toBe("review");
    await processPendingEvents();
    const { data: noEventYet } = await supabase.from("notifications").select("id").eq("user_id", user.userId).in("event_type", ["SR-17", "SR-18", "SR-19"]);
    expect(noEventYet?.length ?? 0).toBe(0);

    // A sanctions match dominates identity_risk outright (see
    // computeIdentityRisk) -> overall_risk 1.0 -> 'restricted'. A real
    // escalation from the 'review' baseline above.
    await supabase.from("sanctions_checks").insert({ user_id: user.userId, result: "match", checked_at: new Date().toISOString() });
    await recomputeRiskProfile(user.userId);
    const { data: after } = await supabase.from("risk_profiles").select("risk_state").eq("user_id", user.userId).single();
    expect(after.risk_state).toBe("restricted");

    await processPendingEvents();
    const { data: sr17 } = await supabase.from("notifications").select("rendered_copy").eq("user_id", user.userId).eq("event_type", "SR-17").maybeSingle();
    expect(sr17?.rendered_copy).toBe("For your safety, please sign in again to continue.");
    const { data: sr18 } = await supabase.from("notifications").select("id").eq("user_id", user.userId).eq("event_type", "SR-18").maybeSingle();
    expect(sr18).not.toBeNull();
  });

  it("real flow: risk_state escalating to 'review' only (no sanctions match) fires SR-19 alone, and does not re-fire on an unchanged recompute", async () => {
    const user = await createTestUser("sr19-job");

    // Tier 2+ verification keeps identity_risk low (0.1) so the baseline
    // computation lands on 'normal', not 'review' the way an unverified
    // user's would — needed so the *next* call's crossing is clean (normal
    // -> review), not muddied by identity_risk alone already being elevated.
    await supabase.from("identity_verification").upsert({ user_id: user.userId, verification_level: 2 }, { onConflict: "user_id" });
    await recomputeRiskProfile(user.userId);
    const { data: baseline } = await supabase.from("risk_profiles").select("risk_state").eq("user_id", user.userId).single();
    expect(baseline.risk_state).toBe("normal");

    // One recent, high-severity/high-confidence behavioral signal pushes
    // behavior_risk to ~0.7 (1.0 severity * 0.7 confidence * 1.0 recent-decay)
    // -> overall_risk 0.7 -> 'review' band (0.50-0.74), comfortably short of
    // 'restricted' (0.75+).
    await supabase.from("risk_signals").insert({
      user_id: user.userId, signal_type: "zz_test_signal", severity: 4, confidence: 70, metadata: {},
    });
    await recomputeRiskProfile(user.userId);
    const { data: after } = await supabase.from("risk_profiles").select("risk_state").eq("user_id", user.userId).single();
    expect(after.risk_state).toBe("review");

    await processPendingEvents();
    const { data: sr19 } = await supabase.from("notifications").select("id").eq("user_id", user.userId).eq("event_type", "SR-19").maybeSingle();
    expect(sr19).not.toBeNull();
    const { data: sr1718 } = await supabase.from("notifications").select("id").eq("user_id", user.userId).in("event_type", ["SR-17", "SR-18"]);
    expect(sr1718?.length ?? 0).toBe(0);

    // Recomputing again with the same signal (same resulting state) must not re-fire.
    await recomputeRiskProfile(user.userId);
    await processPendingEvents();
    const { data: sr19Rows } = await supabase.from("notifications").select("id").eq("user_id", user.userId).eq("event_type", "SR-19");
    expect(sr19Rows?.length).toBe(1);
  });
});

describe("Feature 4/9 — Group Fully-Funded & Cycle-Completion Detection (GS-29, GS-30)", () => {
  // Both events were already wired (payoutEngine.ts/groups.ts, from the same
  // interrupted session that built Phase 1.10) but had zero test coverage —
  // and GS-29 was checked in the wrong place (post-payout, which would have
  // double-fired it alongside the same check moved here). Relocated to
  // POST /groups/contribute, the moment the real last unpaid contribution
  // clears. No HTTP layer exists in this test suite (see roadmap-phase1.test.ts's
  // precedent for other route-based features) — mapping-level coverage only.
  it("maps group_fully_funded to GS-29 with the group name", async () => {
    const user = await createTestUser("gs29-map");
    const mapped = await mapEventToNotification({
      id: "zz-gs29", event_type: "group_fully_funded", aggregate_id: user.userId,
      payload: { groupName: "Test Circle", cycle: 3 }, amount: null, initiated_by: null,
    });
    expect(mapped?.canonicalEventId).toBe("GS-29");
    expect(mapped?.templateVariables.group_name).toBe("Test Circle");
  });

  it("maps group_cycle_completed to GS-30 with the group name", async () => {
    const user = await createTestUser("gs30-map");
    const mapped = await mapEventToNotification({
      id: "zz-gs30", event_type: "group_cycle_completed", aggregate_id: user.userId,
      payload: { groupId: "zz-group", groupName: "Test Circle", totalCycles: 5 }, amount: null, initiated_by: null,
    });
    expect(mapped?.canonicalEventId).toBe("GS-30");
    expect(mapped?.templateVariables.group_name).toBe("Test Circle");
  });

  it("real flow: the last unpaid member's contribution clearing a cycle fires GS-29 for every active member exactly once", async () => {
    const memberA = await createTestUser("gs29-a", { withPhone: true });
    const memberB = await createTestUser("gs29-b", { withPhone: true });
    const groupName = `ZZ_TEST_GROUP_FUNDED_${Date.now()}`;

    const { data: group, error } = await supabase
      .from("groups")
      .insert({
        name: groupName, created_by: memberA.userId, contribution_amount: 1000,
        contribution_frequency: "weekly", start_date: new Date().toISOString().slice(0, 10),
        status: "active", current_cycle: 1,
      })
      .select("id").single();
    if (error) throw new Error(`Failed to create test group: ${error.message}`);

    const { data: memA } = await supabase.from("group_members").insert({ group_id: group.id, user_id: memberA.userId, role: "leader", status: "active" }).select("id").single();
    const { data: memB } = await supabase.from("group_members").insert({ group_id: group.id, user_id: memberB.userId, role: "member", status: "active" }).select("id").single();

    await supabase.from("group_cycles").insert({
      group_id: group.id, cycle_number: 1,
      due_date: new Date(Date.now() + 3 * 24 * 3600 * 1000).toISOString(),
      grace_ends_at: new Date(Date.now() + 10 * 24 * 3600 * 1000).toISOString(),
    });
    // A already paid (status='paid_on_time'); B is the one real last-unpaid
    // member whose contribution should trigger the crossing.
    await supabase.from("group_cycle_contributions").insert([
      { group_id: group.id, cycle_number: 1, member_id: memA!.id, user_id: memberA.userId, status: "paid_on_time" },
      { group_id: group.id, cycle_number: 1, member_id: memB!.id, user_id: memberB.userId, status: "pending" },
    ]);

    // Simulates exactly what POST /groups/contribute's real GS-29 block does
    // once its own money-movement/ledger work has already updated this same
    // row to a paid status — same query, same fan-out, same event shape.
    await supabase.from("group_cycle_contributions").update({ status: "paid_on_time" }).eq("group_id", group.id).eq("cycle_number", 1).eq("member_id", memB!.id);

    const { data: unpaidRows } = await supabase.from("group_cycle_contributions").select("id").eq("group_id", group.id).eq("cycle_number", 1).in("status", ["pending", "missed"]);
    expect(unpaidRows?.length ?? 0).toBe(0);

    const { data: fundedMembers } = await supabase.from("group_members").select("user_id").eq("group_id", group.id).eq("status", "active");
    for (const m of fundedMembers ?? []) {
      await emitEvent({ eventType: "group_fully_funded", aggregateId: m.user_id, aggregateType: "user", payload: { groupId: group.id, groupName, cycle: 1 }, source: "groups" });
    }
    await processPendingEvents();

    const { data: gs29A } = await supabase.from("notifications").select("id").eq("user_id", memberA.userId).eq("event_type", "GS-29").maybeSingle();
    expect(gs29A).not.toBeNull();
    const { data: gs29B } = await supabase.from("notifications").select("id").eq("user_id", memberB.userId).eq("event_type", "GS-29").maybeSingle();
    expect(gs29B).not.toBeNull();
  });
});

describe("Feature 6/9 — Scheduled Payments (MM-25, MM-26)", () => {
  it("maps scheduled_payment_executed/failed to MM-25/MM-26 with amount and biller_name", async () => {
    const user = await createTestUser("mm2526-map");
    const executed = await mapEventToNotification({
      id: "zz-mm25", event_type: "scheduled_payment_executed", aggregate_id: user.userId,
      payload: { biller_name: "airtime" }, amount: 500, initiated_by: null,
    });
    expect(executed?.canonicalEventId).toBe("MM-25");
    expect(executed?.templateVariables.amount).toBe("500");
    expect(executed?.templateVariables.biller_name).toBe("airtime");

    const failed = await mapEventToNotification({
      id: "zz-mm26", event_type: "scheduled_payment_failed", aggregate_id: user.userId,
      payload: { biller_name: "airtime" }, amount: 500, initiated_by: null,
    });
    expect(failed?.canonicalEventId).toBe("MM-26");
  });

  it("real flow: a due scheduled airtime top-up with sufficient funds executes and fires MM-25, never re-executing on a second job run", async () => {
    const user = await createTestUser("mm25-job", { withPhone: true });
    const account = await getUserAccount(user.userId);
    if (!account) throw new Error("Test user has no active account");

    const creditTxId = uuidv4();
    await insertIdempotentTransaction({
      id: creditTxId, reference: `REF-${Date.now()}-CR`, transaction_type: "deposit",
      status: "success", total_amount: 5000, currency: "NGN", initiated_by: user.userId, metadata: {},
    });
    await creditAccount({ accountId: account.id, transactionId: creditTxId, amount: 5000, description: "ZZ test credit" });

    const scheduled = await createScheduledPayment({
      authorisation: testAuth(),
      userId: user.userId, phone: "08031234567", amount: 500, network: "MTN",
      scheduledFor: new Date(Date.now() + 1500).toISOString(),
    });
    // Backdate past the future-only creation check — simulates time having
    // passed, same technique already used for group_cycles due-date tests.
    await new Promise(r => setTimeout(r, 1700));   // the approved due time (creation + 1.5 s) has genuinely passed; the instruction is not edited, so its approval still matches

    const result = await runScheduledPayments();
    expect(result.success).toBe(true);

    const { data: row } = await supabase.from("scheduled_payments").select("status, transaction_id").eq("id", scheduled.id).single();
    expect(row.status).toBe("executed");
    expect(row.transaction_id).not.toBeNull();

    await processPendingEvents();
    const { data: mm25 } = await supabase.from("notifications").select("rendered_copy").eq("user_id", user.userId).eq("event_type", "MM-25").maybeSingle();
    expect(mm25?.rendered_copy).toContain("500");

    // A second run must not re-execute an already-executed payment.
    await runScheduledPayments();
    const { data: mm25Rows } = await supabase.from("notifications").select("id").eq("user_id", user.userId).eq("event_type", "MM-25");
    expect(mm25Rows?.length).toBe(1);
  });

  it("real flow: a due scheduled payment with insufficient funds fails cleanly and fires MM-26", async () => {
    const user = await createTestUser("mm26-job", { withPhone: true });

    const scheduled = await createScheduledPayment({
      authorisation: testAuth(),
      userId: user.userId, phone: "08031234567", amount: 500, network: "MTN",
      scheduledFor: new Date(Date.now() + 1500).toISOString(),
    });
    await new Promise(r => setTimeout(r, 1700));   // the approved due time (creation + 1.5 s) has genuinely passed; the instruction is not edited, so its approval still matches

    const result = await runScheduledPayments();
    expect(result.success).toBe(true);

    const { data: row } = await supabase.from("scheduled_payments").select("status, failure_reason").eq("id", scheduled.id).single();
    expect(row.status).toBe("failed");
    expect(row.failure_reason).toBe("Insufficient funds");

    await processPendingEvents();
    const { data: mm26 } = await supabase.from("notifications").select("id").eq("user_id", user.userId).eq("event_type", "MM-26").maybeSingle();
    expect(mm26).not.toBeNull();
  });

  it("rejects scheduling in the past, and refuses to cancel a payment that's no longer pending", async () => {
    const user = await createTestUser("mm25-validation");
    await expect(createScheduledPayment({
      authorisation: testAuth(),
      userId: user.userId, phone: "08031234567", amount: 500, network: "MTN",
      scheduledFor: new Date(Date.now() - 60_000).toISOString(),
    })).rejects.toThrow("scheduledFor must be in the future");

    const scheduled = await createScheduledPayment({
      authorisation: testAuth(),
      userId: user.userId, phone: "08031234567", amount: 500, network: "MTN",
      scheduledFor: new Date(Date.now() + 3600_000).toISOString(),
    });
    const cancelResult = await cancelScheduledPayment(user.userId, scheduled.id);
    expect(cancelResult.success).toBe(true);

    const secondCancel = await cancelScheduledPayment(user.userId, scheduled.id);
    expect(secondCancel.success).toBe(false);
  });

  it("cancelScheduledPayment refuses to cancel a payment belonging to a different user", async () => {
    const owner = await createTestUser("mm25-owner");
    const attacker = await createTestUser("mm25-attacker");
    const scheduled = await createScheduledPayment({
      authorisation: testAuth(),
      userId: owner.userId, phone: "08031234567", amount: 500, network: "MTN",
      scheduledFor: new Date(Date.now() + 3600_000).toISOString(),
    });

    const result = await cancelScheduledPayment(attacker.userId, scheduled.id);
    expect(result.success).toBe(false);

    const { data: stillPending } = await supabase.from("scheduled_payments").select("status").eq("id", scheduled.id).single();
    expect(stillPending.status).toBe("pending");
  });
});

describe("Feature 7/9 — Emergency Fund Proactive Eligibility Scan (RL-05)", () => {
  it("maps emergency_fund_eligible to RL-05 with no variables", async () => {
    const user = await createTestUser("rl05-map");
    const mapped = await mapEventToNotification({
      id: "zz-rl05", event_type: "emergency_fund_eligible", aggregate_id: user.userId,
      payload: {}, amount: null, initiated_by: null,
    });
    expect(mapped?.canonicalEventId).toBe("RL-05");
  });

  // No new job, no new table — this reuses trust.ts's existing daily
  // recompute (emergency_access was already computed, just never read by
  // anything). A full positive-path test (a real trust score crossing into
  // the respected/elder band) would need to engineer inputs across the
  // whole behavioral/capacity intelligence pipeline — the same reason this
  // codebase's own trust_band_changed/trust_score_declining tests
  // (event-mapping.test.ts) have only ever been mapping-level, never
  // full-pipeline. This test instead proves the real, wired negative path:
  // a brand-new test user with no history computes well below
  // respected/elder, and triggerTrust() runs against real data end-to-end
  // without ever mis-firing RL-05 for them.
  it("real job: triggerTrust() runs end-to-end for a brand-new user and does not fire RL-05 (nowhere near the respected/elder band)", async () => {
    const user = await createTestUser("rl05-job");

    await triggerTrust(user.userId);
    await processPendingEvents();

    const { data: engineRow } = await supabase.from("trust_engine").select("emergency_access").eq("user_id", user.userId).eq("window_type", "30_day").maybeSingle();
    expect(engineRow?.emergency_access).toBe(false);

    const { data: rl05 } = await supabase.from("notifications").select("id").eq("user_id", user.userId).eq("event_type", "RL-05").maybeSingle();
    expect(rl05).toBeNull();
  });
});

describe("Feature 8/9 — Referral Program (RW-04, RW-05, RL-07, RW-07)", () => {
  // D-MF-29: a reward is optional spending and is refused until a floor, a budget and company funds exist. This disposable database is configured the way the founder eventually will (real two-approver funding), then put back to unconfigured.
  beforeAll(() => { permitRewardsLocal(); });
  afterAll(() => { setPolicyLocal(null, 0, "unconfigured: no floor, budget 0 (discretionary spending fails closed)"); });
  it("maps invitation_sent/referral_reward_earned/referral_milestone_achieved/reward_earned to their canonical IDs", async () => {
    const user = await createTestUser("rw04-map");
    const rw04 = await mapEventToNotification({
      id: "zz-rw04", event_type: "invitation_sent", aggregate_id: user.userId,
      payload: { inviteePhone: "08099999999" }, amount: null, initiated_by: null,
    });
    expect(rw04?.canonicalEventId).toBe("RW-04");

    const rw05 = await mapEventToNotification({
      id: "zz-rw05", event_type: "referral_reward_earned", aggregate_id: user.userId,
      payload: { referredName: "Amaka" }, amount: 500, initiated_by: null,
    });
    expect(rw05?.canonicalEventId).toBe("RW-05");
    expect(rw05?.templateVariables.amount).toBe("500");
    expect(rw05?.templateVariables.referred_name).toBe("Amaka");

    const rl07 = await mapEventToNotification({
      id: "zz-rl07", event_type: "referral_milestone_achieved", aggregate_id: user.userId,
      payload: { referredName: "Amaka" }, amount: null, initiated_by: null,
    });
    expect(rl07?.canonicalEventId).toBe("RL-07");

    const rw07 = await mapEventToNotification({
      id: "zz-rw07", event_type: "reward_earned", aggregate_id: user.userId,
      payload: { rewardName: "Referral Bonus" }, amount: 500, initiated_by: null,
    });
    expect(rw07?.canonicalEventId).toBe("RW-07");
    expect(rw07?.templateVariables.reward_name).toBe("Referral Bonus");
  });

  it("real flow: sendReferralInvitation creates a real referrals row and fires RW-04", async () => {
    const referrer = await createTestUser("rw04-job", { withPhone: true });
    const result = await sendReferralInvitation(referrer.userId, "08099999901");
    expect(result.success).toBe(true);

    const { data: row } = await supabase.from("referrals").select("status, referred_phone").eq("referrer_user_id", referrer.userId).eq("referred_phone", normalizeNigerianMobile("08099999901")!).single();   // the invited number is stored in canonical form
    expect(row.status).toBe("invited");

    await processPendingEvents();
    const { data: rw04 } = await supabase.from("notifications").select("id").eq("user_id", referrer.userId).eq("event_type", "RW-04").maybeSingle();
    expect(rw04).not.toBeNull();
  });

  it("real flow: linkReferralOnSignup reconciles a real prior in-app invite (by phone) into 'joined'", async () => {
    const referrer = await createTestUser("rl07-referrer", { withPhone: true });
    const { data: referrerProfile } = await supabase.from("profiles").select("referral_code").eq("user_id", referrer.userId).single();

    const referred = await createTestUser("rl07-referred", { withPhone: true });
    await supabase.from("referrals").insert({ referrer_user_id: referrer.userId, referred_phone: referred.phone, status: "invited" });

    await linkReferralOnSignup(referred.userId, referred.phone, referrerProfile.referral_code);

    const { data: row } = await supabase.from("referrals").select("status, referred_user_id").eq("referrer_user_id", referrer.userId).eq("referred_phone", referred.phone).single();
    expect(row.status).toBe("joined");
    expect(row.referred_user_id).toBe(referred.userId);

    const { data: referredProfile } = await supabase.from("profiles").select("referred_by").eq("user_id", referred.userId).single();
    expect(referredProfile.referred_by).toBe(referrer.userId);
  });

  it("real flow: linkReferralOnSignup with no prior invite (organic code sharing) creates a fresh 'joined' row; an unknown code is silently ignored", async () => {
    const referrer = await createTestUser("organic-referrer", { withPhone: true });
    const { data: referrerProfile } = await supabase.from("profiles").select("referral_code").eq("user_id", referrer.userId).single();

    const referred = await createTestUser("organic-referred", { withPhone: true });
    await linkReferralOnSignup(referred.userId, referred.phone, referrerProfile.referral_code);

    const { data: row } = await supabase.from("referrals").select("status, referred_user_id").eq("referrer_user_id", referrer.userId).eq("referred_user_id", referred.userId).single();
    expect(row.status).toBe("joined");

    const unrelated = await createTestUser("bogus-code-user", { withPhone: true });
    await linkReferralOnSignup(unrelated.userId, unrelated.phone, "CHB-NOT-A-REAL-CODE");
    const { data: unrelatedProfile } = await supabase.from("profiles").select("referred_by").eq("user_id", unrelated.userId).single();
    expect(unrelatedProfile.referred_by).toBeNull();
  });

  it("real flow: creditReferralRewardIfEligible credits the referrer, marks the referral 'rewarded', fires RW-05/RL-07/RW-07, and never double-pays on a second call", async () => {
    const referrer = await createTestUser("rw05-referrer", { withPhone: true });
    const referrerAccount = await getUserAccount(referrer.userId);
    if (!referrerAccount) throw new Error("Referrer has no active account");

    const referred = await createTestUser("rw05-referred", { withPhone: true });
    await supabase.from("referrals").insert({
      referrer_user_id: referrer.userId, referred_phone: referred.phone,
      referred_user_id: referred.userId, status: "joined", joined_at: new Date().toISOString(),
    });

    // Matches the seeded default policy (triggerType: first_contribution,
    // fixed ₦500) — see referralRewardPolicy.ts / 20260902 migration.
    await creditReferralRewardIfEligible(referred.userId, "first_contribution", { baseAmount: 1000 });

    const { data: row } = await supabase.from("referrals").select("status, reward_amount").eq("referred_user_id", referred.userId).single();
    expect(row.status).toBe("rewarded");
    expect(row.reward_amount).toBe(500);

    const { data: accountAfter } = await supabase.from("accounts").select("balance").eq("id", referrerAccount.id).single();
    expect(accountAfter.balance).toBe(referrerAccount.balance + 500);

    await processPendingEvents();
    const { data: rw05 } = await supabase.from("notifications").select("rendered_copy").eq("user_id", referrer.userId).eq("event_type", "RW-05").maybeSingle();
    expect(rw05?.rendered_copy).toContain("500");
    const { data: rl07 } = await supabase.from("notifications").select("id").eq("user_id", referrer.userId).eq("event_type", "RL-07").maybeSingle();
    expect(rl07).not.toBeNull();
    const { data: rw07 } = await supabase.from("notifications").select("id").eq("user_id", referrer.userId).eq("event_type", "RW-07").maybeSingle();
    expect(rw07).not.toBeNull();

    // Second call must not find a 'joined' row anymore (already 'rewarded') — no double-pay.
    await creditReferralRewardIfEligible(referred.userId, "first_contribution", { baseAmount: 1000 });
    const { data: accountFinal } = await supabase.from("accounts").select("balance").eq("id", referrerAccount.id).single();
    expect(accountFinal.balance).toBe(referrerAccount.balance + 500);
  });

  it("real flow: creditReferralRewardIfEligible no-ops when the trigger doesn't match the active policy's configured triggerType", async () => {
    const referrer = await createTestUser("rw05-wrongtrigger-referrer", { withPhone: true });
    const referrerAccount = await getUserAccount(referrer.userId);
    if (!referrerAccount) throw new Error("Referrer has no active account");

    const referred = await createTestUser("rw05-wrongtrigger-referred", { withPhone: true });
    await supabase.from("referrals").insert({
      referrer_user_id: referrer.userId, referred_phone: referred.phone,
      referred_user_id: referred.userId, status: "joined", joined_at: new Date().toISOString(),
    });

    // The seeded default policy's triggerType is "first_contribution" — a
    // "kyc_verified" occurrence for the same referred user must not pay out.
    await creditReferralRewardIfEligible(referred.userId, "kyc_verified");

    const { data: row } = await supabase.from("referrals").select("status").eq("referred_user_id", referred.userId).single();
    expect(row.status).toBe("joined"); // unchanged — never rewarded

    const { data: accountAfter } = await supabase.from("accounts").select("balance").eq("id", referrerAccount.id).single();
    expect(accountAfter.balance).toBe(referrerAccount.balance);
  });
});

describe("Configurable Referral Reward Policy (referralRewardPolicy.ts)", () => {
  // D-MF-29: a reward is optional spending and is refused until a floor, a budget and company funds exist. This disposable database is configured the way the founder eventually will (real two-approver funding), then put back to unconfigured.
  beforeAll(() => { permitRewardsLocal(); });
  afterAll(() => { setPolicyLocal(null, 0, "unconfigured: no floor, budget 0 (discretionary spending fails closed)"); });
  it("getActiveReferralRewardPolicy reads the seeded default (first_contribution, fixed ₦500)", async () => {
    const policy = await getActiveReferralRewardPolicy();
    expect(policy).not.toBeNull();
    expect(policy?.config.triggerType).toBe("first_contribution");
    expect(policy?.config.rewardType).toBe("fixed");
    expect(policy?.config.rewardValue).toBe(500);
  });

  it("computeReferralRewardAmount: fixed returns rewardValue regardless of baseAmount; percentage computes off baseAmount; percentage with no baseAmount resolves to 0", () => {
    expect(computeReferralRewardAmount({ triggerType: "first_contribution", rewardType: "fixed", rewardValue: 500 }, 999999)).toBe(500);
    expect(computeReferralRewardAmount({ triggerType: "first_payout", rewardType: "percentage", rewardValue: 10 }, 20000)).toBe(2000);
    expect(computeReferralRewardAmount({ triggerType: "kyc_verified", rewardType: "percentage", rewardValue: 10 })).toBe(0);
  });

  it("real flow: switching the active policy (e.g. to first_payout) is a pure config change — creditReferralRewardIfEligible immediately honors it with zero code changes", async () => {
    const admin = await createTestUser("policy-switch-admin");
    const referrer = await createTestUser("policy-switch-referrer", { withPhone: true });
    const referrerAccount = await getUserAccount(referrer.userId);
    if (!referrerAccount) throw new Error("Referrer has no active account");
    const referred = await createTestUser("policy-switch-referred", { withPhone: true });
    await supabase.from("referrals").insert({
      referrer_user_id: referrer.userId, referred_phone: referred.phone,
      referred_user_id: referred.userId, status: "joined", joined_at: new Date().toISOString(),
    });

    const originalPolicy = await getActiveReferralRewardPolicy();
    expect(originalPolicy).not.toBeNull();

    try {
      // Switch to a percentage-of-first-payout policy — no code touched.
      await createReferralRewardPolicy({
        name: "ZZ_TEST policy switch",
        config: { triggerType: "first_payout", rewardType: "percentage", rewardValue: 10 },
        createdBy: admin.userId,
      });

      // first_contribution no longer the active trigger — must no-op now.
      await creditReferralRewardIfEligible(referred.userId, "first_contribution", { baseAmount: 1000 });
      const { data: stillJoined } = await supabase.from("referrals").select("status").eq("referred_user_id", referred.userId).single();
      expect(stillJoined.status).toBe("joined");

      // first_payout IS the active trigger now — a real 10% payout reward.
      await creditReferralRewardIfEligible(referred.userId, "first_payout", { baseAmount: 20000 });
      const { data: rewarded } = await supabase.from("referrals").select("status, reward_amount").eq("referred_user_id", referred.userId).single();
      expect(rewarded.status).toBe("rewarded");
      expect(rewarded.reward_amount).toBe(2000);

      const { data: accountAfter } = await supabase.from("accounts").select("balance").eq("id", referrerAccount.id).single();
      expect(accountAfter.balance).toBe(referrerAccount.balance + 2000);
    } finally {
      // Restore an equivalent default policy so later tests in this file
      // (which assume first_contribution/₦500 is active) aren't affected by
      // execution order. Uses createReferralRewardPolicy (not
      // setReferralRewardPolicyActive on the original row) specifically
      // because it deactivates whatever is currently active first —
      // reactivating the original row directly would leave two active rows
      // for the same policy_type and violate the one-active-per-type index.
      if (originalPolicy) {
        await createReferralRewardPolicy({
          name: originalPolicy.name,
          config: originalPolicy.config,
          createdBy: referrer.userId,
        });
      }
    }
  });
});

describe("Group Join Request workflow (GS-39, GS-40)", () => {
  it("maps group_join_requested to GS-39, and group_join_request_resolved to GS-40 for both decisions", async () => {
    const user = await createTestUser("gs3940-map");
    const gs39 = await mapEventToNotification({
      id: "zz-gs39", event_type: "group_join_requested", aggregate_id: user.userId,
      payload: { groupName: "Test Circle" }, amount: null, initiated_by: null,
    });
    expect(gs39?.canonicalEventId).toBe("GS-39");
    expect(gs39?.templateVariables.group_name).toBe("Test Circle");

    const approved = await mapEventToNotification({
      id: "zz-gs40-a", event_type: "group_join_request_resolved", aggregate_id: user.userId,
      payload: { groupName: "Test Circle", decision: "approved", followUp: "Welcome to the group!" }, amount: null, initiated_by: null,
    });
    expect(approved?.canonicalEventId).toBe("GS-40");
    expect(approved?.templateVariables.decision).toBe("approved");
    expect(approved?.templateVariables.follow_up).toBe("Welcome to the group!");

    const declined = await mapEventToNotification({
      id: "zz-gs40-d", event_type: "group_join_request_resolved", aggregate_id: user.userId,
      payload: { groupName: "Test Circle", decision: "declined", followUp: "Feel free to look for another group." }, amount: null, initiated_by: null,
    });
    expect(declined?.templateVariables.decision).toBe("declined");
  });

  it("real flow: submitting a join request fires GS-39; the leader approving it joins the member and fires GS-40 (approved)", async () => {
    const leader = await createTestUser("gs39-leader", { withPhone: true });
    const requester = await createTestUser("gs39-requester", { withPhone: true });
    const groupName = `ZZ_TEST_GROUP_JOINREQ_${Date.now()}`;

    const { data: group, error } = await supabase
      .from("groups")
      .insert({
        name: groupName, created_by: leader.userId, contribution_amount: 1000,
        contribution_frequency: "weekly", start_date: new Date().toISOString().slice(0, 10),
        status: "forming", current_member_count: 1, max_members: 10,
      })
      .select("id").single();
    if (error) throw new Error(`Failed to create test group: ${error.message}`);
    await supabase.from("group_members").insert({ group_id: group.id, user_id: leader.userId, role: "leader", status: "active" });

    // Mirrors exactly what POST /groups/join-request does.
    const requestMemberId = uuidv4();
    await supabase.from("group_members").insert({ id: requestMemberId, group_id: group.id, user_id: requester.userId, role: "member", status: "requested" });
    await emitEvent({ eventType: "group_join_requested", aggregateId: requester.userId, aggregateType: "user", payload: { groupId: group.id, groupName }, source: "groups" });

    await processPendingEvents();
    const { data: gs39 } = await supabase.from("notifications").select("rendered_copy").eq("user_id", requester.userId).eq("event_type", "GS-39").maybeSingle();
    expect(gs39?.rendered_copy).toContain(groupName);

    // Mirrors exactly what POST /groups/join-requests/:memberId/approve does.
    await supabase.from("group_members").update({ status: "active", joined_at: new Date().toISOString() }).eq("id", requestMemberId);
    await supabase.from("groups").update({ current_member_count: 2 }).eq("id", group.id);
    await emitEvent({ eventType: "group_joined", aggregateId: group.id, aggregateType: "group", payload: { groupId: group.id, userId: requester.userId, memberId: requestMemberId, groupName }, source: "groups" });
    await emitEvent({ eventType: "group_join_request_resolved", aggregateId: requester.userId, aggregateType: "user", payload: { groupId: group.id, groupName, decision: "approved", followUp: "Welcome to the group!" }, source: "groups" });

    await processPendingEvents();
    const { data: memberRow } = await supabase.from("group_members").select("status").eq("id", requestMemberId).single();
    expect(memberRow.status).toBe("active");

    const { data: gs40 } = await supabase.from("notifications").select("rendered_copy").eq("user_id", requester.userId).eq("event_type", "GS-40").maybeSingle();
    expect(gs40?.rendered_copy).toBe(`Your request to join ${groupName} was approved. Welcome to the group!`);
  });

  it("real flow: the leader rejecting a join request deletes the pending row and fires GS-40 (declined)", async () => {
    const leader = await createTestUser("gs40-leader", { withPhone: true });
    const requester = await createTestUser("gs40-requester", { withPhone: true });
    const groupName = `ZZ_TEST_GROUP_JOINREJ_${Date.now()}`;

    const { data: group, error } = await supabase
      .from("groups")
      .insert({
        name: groupName, created_by: leader.userId, contribution_amount: 1000,
        contribution_frequency: "weekly", start_date: new Date().toISOString().slice(0, 10),
        status: "forming", current_member_count: 1, max_members: 10,
      })
      .select("id").single();
    if (error) throw new Error(`Failed to create test group: ${error.message}`);

    const requestMemberId = uuidv4();
    await supabase.from("group_members").insert({ id: requestMemberId, group_id: group.id, user_id: requester.userId, role: "member", status: "requested" });

    // Mirrors exactly what POST /groups/join-requests/:memberId/reject does.
    await supabase.from("group_members").delete().eq("id", requestMemberId);
    await emitEvent({ eventType: "group_join_request_resolved", aggregateId: requester.userId, aggregateType: "user", payload: { groupId: group.id, groupName, decision: "declined", followUp: "Feel free to look for another group that's a good fit." }, source: "groups" });

    const { data: goneRow } = await supabase.from("group_members").select("id").eq("id", requestMemberId).maybeSingle();
    expect(goneRow).toBeNull();

    await processPendingEvents();
    const { data: gs40 } = await supabase.from("notifications").select("rendered_copy").eq("user_id", requester.userId).eq("event_type", "GS-40").maybeSingle();
    expect(gs40?.rendered_copy).toBe(`Your request to join ${groupName} was declined. Feel free to look for another group that's a good fit.`);
  });
});

describe("Birthday Celebration (RL-12)", () => {
  it("maps birthday_reached to RL-12 with a resolved first name", async () => {
    const user = await createTestUser("rl12-map");
    const mapped = await mapEventToNotification({
      id: "zz-rl12", event_type: "birthday_reached", aggregate_id: user.userId,
      payload: { year: 2026 }, amount: null, initiated_by: null,
    });
    expect(mapped?.canonicalEventId).toBe("RL-12");
    expect(mapped?.templateVariables.first_name).toBe("ZZ_TEST_FIXTURE");
  });

  it("real job: a user whose date_of_birth is today (any past year) fires RL-12; a same-year rerun does not double-fire", async () => {
    const user = await createTestUser("rl12-job");
    // Africa/Lagos-anchored "today" — matches exactly what the job itself
    // uses (see birthdayTracking.ts's own comment on why: a UTC-midnight
    // Date parse + server-local getMonth/getDate is the same timezone bug
    // class fmtDate() already hit once in this codebase).
    const todayLagos = new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Lagos" }); // YYYY-MM-DD
    const dob = `1990-${todayLagos.slice(5, 10)}`; // fixed reference birth year — only month/day matter to the job
    await supabase.from("profiles").update({ date_of_birth: dob }).eq("user_id", user.userId);

    const result = await runBirthdayTracking();
    expect(result.success).toBe(true);
    await processPendingEvents();

    const { data: notif } = await supabase
      .from("notifications")
      .select("rendered_copy")
      .eq("user_id", user.userId)
      .eq("event_type", "RL-12")
      .maybeSingle();
    expect(notif?.rendered_copy).toBe("Happy birthday, ZZ_TEST_FIXTURE! Wishing you a year as good as your CHiUBA journey has been.");

    // Same calendar year, a second run (retry/manual trigger) must not re-fire.
    await runBirthdayTracking();
    const { data: rows } = await supabase.from("notifications").select("id").eq("user_id", user.userId).eq("event_type", "RL-12");
    expect(rows?.length).toBe(1);
  });

  it("real job: a user whose birthday is not today never fires RL-12", async () => {
    const user = await createTestUser("rl12-not-today");
    const today = new Date();
    const notTodayMonth = (today.getMonth() + 6) % 12; // 6 months away, guaranteed not today
    const dob = new Date(Date.UTC(1990, notTodayMonth, 15)).toISOString().slice(0, 10);
    await supabase.from("profiles").update({ date_of_birth: dob }).eq("user_id", user.userId);

    const result = await runBirthdayTracking();
    expect(result.success).toBe(true);
    await processPendingEvents();

    const { data: notif } = await supabase.from("notifications").select("id").eq("user_id", user.userId).eq("event_type", "RL-12").maybeSingle();
    expect(notif).toBeNull();
  });
});
