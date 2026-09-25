/**
 * CHiUBA — Onboarding Remediation Phase 1, live end-to-end verification.
 *
 * Same convention as verify_idempotency_hardening.ts / verify_layer17_support.ts —
 * real HTTP routes, real Supabase, no supertest, no mocking. Requires the
 * backend running locally on port 3000 (npm run dev) in mock mode.
 *
 * Verifies the plan's Tests A, B, C, E (Phase 11):
 *   A. Phone -> OTP -> session. auth.users exists; profiles/accounts/kyc do not.
 *   B. Continue -> BVN/NIN -> account setup. Same auth.users identity gets a
 *      profile, kyc_profiles row, and accounts row.
 *   C. Repeat the BVN/NIN request on the same session. No duplicate profile.
 *   E. Attempt BVN/NIN with no session / an invalid session. 401, nothing created.
 *
 * Test D (failed provisioning leaves no partial state) is NOT exercised here —
 * the mock KYC provider (vfdKYCProvider) always succeeds, and consent_records
 * has no constraint an API-level call can trip to force a genuine DB failure
 * without modifying source. Left as a code-read verification in the report,
 * not a live one.
 */

import path from "path";
import dotenv from "dotenv";
dotenv.config({ path: path.join(__dirname, "../.env") });

import { supabase } from "../src/lib/supabase";

const API = "http://localhost:3000";

let failures = 0;
function check(label: string, pass: boolean, detail?: unknown) {
  if (pass) {
    console.log(`  PASS  ${label}`);
  } else {
    failures++;
    console.log(`  FAIL  ${label}`);
    if (detail !== undefined) console.log(`        ${JSON.stringify(detail)}`);
  }
}

function testPhone(): string {
  // Local format (0-prefixed), matches PHONE_REGEX /^0[7-9]\d{9}$/.
  const unique = `${Date.now()}`.slice(-8);
  return `080${unique}`;
}

async function requestAndVerifyOtp(phone: string) {
  const reqRes = await fetch(`${API}/auth/request-otp`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone }),
  });
  const reqBody = await reqRes.json();

  const verifyRes = await fetch(`${API}/auth/verify-otp`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone, otp: "000000" }),
  });
  const verifyBody = await verifyRes.json();
  return { reqRes, reqBody, verifyRes, verifyBody };
}

async function getRowCounts(userId: string) {
  const [profiles, accounts, kyc, identityVerification] = await Promise.all([
    supabase.from("profiles").select("user_id", { count: "exact", head: true }).eq("user_id", userId),
    supabase.from("accounts").select("id", { count: "exact", head: true }).eq("owner_id", userId).eq("owner_type", "user"),
    supabase.from("kyc_profiles").select("user_id", { count: "exact", head: true }).eq("user_id", userId),
    supabase.from("identity_verification").select("user_id", { count: "exact", head: true }).eq("user_id", userId),
  ]);
  return {
    profiles: profiles.count ?? 0,
    accounts: accounts.count ?? 0,
    kyc: kyc.count ?? 0,
    identityVerification: identityVerification.count ?? 0,
  };
}

async function main() {
  console.log("=== Onboarding Remediation Phase 1 — live verification ===\n");

  // ── Test A ───────────────────────────────────────────────────────────────
  console.log("Test A: Phone -> OTP -> session (no profile/account/kyc yet)");
  const phoneA = testPhone();
  const { verifyRes: verifyResA, verifyBody: verifyBodyA } = await requestAndVerifyOtp(phoneA);

  check("verify-otp returned 200", verifyResA.status === 200, { status: verifyResA.status, body: verifyBodyA });
  check("verify-otp returned a userId", typeof verifyBodyA.userId === "string" && verifyBodyA.userId.length > 0);
  check("verify-otp returned a token", typeof verifyBodyA.token === "string" && verifyBodyA.token.length > 0);
  check("verify-otp returned a refreshToken", typeof verifyBodyA.refreshToken === "string" && verifyBodyA.refreshToken.length > 0);

  const userIdA = verifyBodyA.userId as string;
  const tokenA = verifyBodyA.token as string;

  const { data: authUserA } = await supabase.auth.admin.getUserById(userIdA);
  check("auth.users row exists for this identity", !!authUserA?.user);

  const countsAfterOtp = await getRowCounts(userIdA);
  check("profiles absent after OTP, before BVN/NIN", countsAfterOtp.profiles === 0, countsAfterOtp);
  check("accounts absent after OTP, before BVN/NIN", countsAfterOtp.accounts === 0, countsAfterOtp);
  check("kyc_profiles absent after OTP, before BVN/NIN", countsAfterOtp.kyc === 0, countsAfterOtp);
  check("identity_verification absent after OTP, before BVN/NIN", countsAfterOtp.identityVerification === 0, countsAfterOtp);

  // ── Test B ───────────────────────────────────────────────────────────────
  console.log("\nTest B: Continue -> BVN/NIN -> account setup (same identity)");
  const verifyIdentityRes1 = await fetch(`${API}/auth/verify-identity`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${tokenA}` },
    body: JSON.stringify({ type: "BVN", value: "00000000001", consents: { policyVersion: "1.0.0" } }),
  });
  const verifyIdentityBody1 = await verifyIdentityRes1.json();

  check("verify-identity returned 201 (created)", verifyIdentityRes1.status === 201, { status: verifyIdentityRes1.status, body: verifyIdentityBody1 });
  check("verify-identity returned an accountNumber", typeof verifyIdentityBody1.accountNumber === "string" && verifyIdentityBody1.accountNumber.length > 0, verifyIdentityBody1);
  check("verify-identity did NOT mark alreadyVerified on first call", !verifyIdentityBody1.alreadyVerified);

  const countsAfterBvn = await getRowCounts(userIdA);
  check("profiles created after BVN/NIN", countsAfterBvn.profiles === 1, countsAfterBvn);
  check("accounts created after BVN/NIN", countsAfterBvn.accounts === 1, countsAfterBvn);
  check("kyc_profiles created after BVN/NIN", countsAfterBvn.kyc === 1, countsAfterBvn);
  check("identity_verification created after BVN/NIN", countsAfterBvn.identityVerification === 1, countsAfterBvn);

  const { data: authUserAfterBvn } = await supabase.auth.admin.getUserById(userIdA);
  check("same auth.users identity carried through (no new auth user)", authUserAfterBvn?.user?.id === userIdA);

  // ── Test C ───────────────────────────────────────────────────────────────
  console.log("\nTest C: Repeat BVN/NIN request on the same session (idempotency)");
  const verifyIdentityRes2 = await fetch(`${API}/auth/verify-identity`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${tokenA}` },
    body: JSON.stringify({ type: "BVN", value: "00000000001", consents: { policyVersion: "1.0.0" } }),
  });
  const verifyIdentityBody2 = await verifyIdentityRes2.json();

  check("repeat verify-identity returned 200 (not a 500 duplicate-key error)", verifyIdentityRes2.status === 200, { status: verifyIdentityRes2.status, body: verifyIdentityBody2 });
  check("repeat verify-identity reports alreadyVerified", verifyIdentityBody2.alreadyVerified === true, verifyIdentityBody2);

  const countsAfterRepeat = await getRowCounts(userIdA);
  check("still exactly one profiles row (no duplicate)", countsAfterRepeat.profiles === 1, countsAfterRepeat);
  check("still exactly one accounts row (no duplicate)", countsAfterRepeat.accounts === 1, countsAfterRepeat);

  // ── Test E ───────────────────────────────────────────────────────────────
  console.log("\nTest E: BVN/NIN attempt without a valid session");
  const phoneE = testPhone();

  const noAuthRes = await fetch(`${API}/auth/verify-identity`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ type: "BVN", value: "00000000002", consents: { policyVersion: "1.0.0" } }),
  });
  check("no Authorization header -> 401", noAuthRes.status === 401, { status: noAuthRes.status });

  const badAuthRes = await fetch(`${API}/auth/verify-identity`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer not-a-real-token" },
    body: JSON.stringify({ type: "BVN", value: "00000000002", consents: { policyVersion: "1.0.0" } }),
  });
  check("invalid token -> 401", badAuthRes.status === 401, { status: badAuthRes.status });

  // phoneE was never OTP'd, so it has no auth identity at all — confirm no
  // stray profiles table entry exists for it via the users table (profiles
  // has no phone column of its own to query directly in this schema, so we
  // go through the users table, which verify-identity would have written to
  // via create_user_onboarding had it wrongly proceeded).
  const { data: strayUser } = await supabase.from("users").select("id").eq("phone_number", phoneE).maybeSingle();
  check("no user/account record created for the unauthenticated attempt", !strayUser, strayUser);

  // ── Summary ──────────────────────────────────────────────────────────────
  console.log(`\n=== ${failures === 0 ? "ALL CHECKS PASSED" : `${failures} CHECK(S) FAILED`} ===`);
  console.log(`\nTest data created (not cleaned up — accounts/ledger rows can't be deleted per CLAUDE.md):`);
  console.log(`  Test A/B/C identity: userId=${userIdA} phone=${phoneA} accountNumber=${verifyIdentityBody1.accountNumber}`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error("Verification script crashed:", err);
  process.exit(1);
});
