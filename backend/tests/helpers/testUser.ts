import { supabase } from "../../src/lib/supabase";

// Disposable, clearly-labeled real users for integration tests — created
// through the same create_user_onboarding RPC auth.ts's /register route
// uses, so tests exercise the same profiles/accounts row shape real users
// get. Never deleted: notifications and notification_deliveries this suite
// creates are real ledger rows, and notification_deliveries → notifications
// has NO ACTION (not CASCADE) on delete specifically so nothing —
// including a cascading auth.users delete — can ever remove a notification
// once it exists (CLAUDE.md §14: "no deletion of ledger records"). Trying to
// delete these test users back out would either violate that guarantee or
// fail outright once a test has generated a notification. Test users are
// named/emailed with a "zz-test-notif-" prefix so they're trivially
// filterable out of any real reporting.
export type TestUser = {
  userId: string;
  phone: string;
  email: string;
};

let counter = 0;

export async function createTestUser(label: string, opts: { withDeviceToken?: boolean; withPhone?: boolean } = {}): Promise<TestUser> {
  const { withDeviceToken = false, withPhone = true } = opts;
  const unique = `${Date.now()}${counter++}`;
  // 0803 is an assigned Nigerian mobile range, so the number passes the current phone contract (src/lib/phone.ts). The old +2347<9 digits> form fell into unassigned ranges (e.g. 0793...), which the OTP routes now reject.
  const phone = `+234803${unique.slice(-7).padStart(7, "0")}`;
  const email = `zz-test-notif-${label}-${unique}@chiuba.test`;

  const { data: authData, error: authError } = await supabase.auth.admin.createUser({
    phone,
    email,
    password: "TestPass123!",
    phone_confirm: true,
    email_confirm: true,
  });
  if (authError || !authData.user) {
    throw new Error(`[testUser] Failed to create auth user: ${authError?.message}`);
  }
  const userId = authData.user.id;

  const accountNumber = unique.slice(-10).padStart(10, "0");
  // 2026-09-26: real, reproducible collisions found in this session's own
  // regression runs (3 separate failures, "profiles_referral_code_key"),
  // traced to Date.now()'s effective resolution on Windows being much
  // coarser than 1ms — combined with `counter` resetting to 0 for every
  // test file (vitest gives each file a fresh module instance), two
  // different files' very first createTestUser() call can land in the same
  // coarse timer tick with the same counter value, producing an identical
  // 6-character slice. Unlike phone/email (enough entropy from the full
  // `unique` string that this was never observed there), the referral code
  // only ever used 6 characters. Adding real randomness on top of
  // time+counter, same convention already used elsewhere in this codebase
  // for generating unique test/transaction references.
  const referralCode = `ZZT-${unique.slice(-4)}${Math.random().toString(36).slice(2, 6).toUpperCase()}`;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error: rpcError } = await (supabase as any).rpc("create_user_onboarding", {
    p_user_id: userId,
    p_phone: phone,
    p_email: email,
    p_full_name: `ZZ_TEST_FIXTURE (${label})`,
    p_account_number: accountNumber,
    p_referral_code: referralCode,
  });
  if (rpcError) {
    await supabase.auth.admin.deleteUser(userId); // safe here — nothing ledger-bearing exists yet
    throw new Error(`[testUser] Onboarding failed: ${rpcError.message}`);
  }

  // Test-origin marker (system-controlled, see docs/evidence/money_movement_closure/test_origin_marker_design_2026-11-12.md): where the database has it and the run asks for it, every fixture user is MARKED as
  // test-origin through the one audited function that can do that. A database without the migration simply has no such function, which is not an error.
  if (process.env.TEST_ORIGIN_MARKING === "1") {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { error: markError } = await (supabase as any).rpc("mark_account_test_origin", { p_user_id: userId, p_reason: `test fixture: ${label}` });
    if (markError && !/PGRST202|Could not find the function|42883/i.test(`${markError.code ?? ""} ${markError.message ?? ""}`)) {
      throw new Error(`[testUser] Could not mark the fixture as test-origin: ${markError.message}`);
    }
  }

  // create_user_onboarding doesn't touch identity_verification (that upsert
  // lives in auth.ts's /auth/verify-identity route, which this helper
  // deliberately bypasses — see this function's own header comment). Without
  // this, every test-fixture user would read selfie_verified=false and get
  // blocked by rules.ts's new liveness-verification rule the moment any test
  // exercises a money-moving action — exactly the same reason phone_confirm/
  // email_confirm above are hardcoded true rather than making every test
  // walk a real OTP flow: a test fixture represents a FULLY set-up user by
  // default, not one mid-onboarding.
  await supabase.from("identity_verification").upsert({
    user_id: userId,
    bvn_verified: true,
    nin_verified: true,
    selfie_verified: true,
    provider: "vfd",
    verification_level: 1,
    verification_status: "verified",
    updated_at: new Date().toISOString(),
  });

  // Onboarding always sets a phone number. Some tests need a user with NO
  // reachable channel at all (to exercise the real "no delivery target"
  // failure path, not a fabricated one) — null it out for those.
  if (!withPhone) {
    await supabase.from("profiles").update({ phone_number: null }).eq("user_id", userId);
  }

  if (withDeviceToken) {
    await supabase.from("device_tokens").insert({
      user_id: userId,
      token: `zz-test-device-token-${unique}`,
      platform: "ios",
      active: true,
      last_seen_at: new Date().toISOString(),
    });
  }

  return { userId, phone, email };
}
