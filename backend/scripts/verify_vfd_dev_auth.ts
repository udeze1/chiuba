/**
 * CHiUBA — VFD DEV Authentication, live verification.
 *
 * Proves the connection to VFD's real DEV sandbox, and nothing else. This
 * script makes exactly one real HTTP call — POST to VFD's token endpoint —
 * and confirms a real access token comes back. No money-moving operation,
 * no other VFD endpoint, no change to VFD_MOCK_MODE (which stays whatever
 * it already is in .env; this script calls getAccessToken() directly,
 * bypassing VFDPaymentProvider's mock branch entirely rather than flipping
 * a global switch).
 *
 * Requires backend/.env to have real VFD_BASE_URL, VFD_CLIENT_ID,
 * VFD_CLIENT_SECRET (the DEV Consumer Key/Secret from the CHiUBA Sandbox
 * application, confirmed by VFD directly on 2026-09-30 to be DEV-scoped
 * despite the dashboard's "Production Keys" label, which VFD said is a
 * text issue on their end).
 *
 * Run: npx ts-node --transpile-only scripts/verify_vfd_dev_auth.ts
 */

import path from "path";
import dotenv from "dotenv";
dotenv.config({ path: path.join(__dirname, "../.env") });

import { getAccessToken } from "../src/lib/payments/vfdHttpClient";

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

// Never logs the real token value — only its shape/length, so this script's
// own output can't become a second place the credential leaks from.
function describeToken(token: string): string {
  if (token.length <= 8) return "<token too short to safely preview>";
  return `${token.slice(0, 4)}...${token.slice(-4)} (length ${token.length})`;
}

async function main() {
  console.log("=== VFD DEV Authentication — live verification ===\n");
  console.log(`VFD_BASE_URL:  ${process.env.VFD_BASE_URL ?? "(not set)"}`);
  console.log(`VFD_CLIENT_ID: ${process.env.VFD_CLIENT_ID ? "(set)" : "(not set)"}`);
  console.log(`VFD_MOCK_MODE: ${process.env.VFD_MOCK_MODE ?? "(not set)"} — unaffected by this script either way\n`);

  console.log("Test 1: fetch a real access token from VFD's DEV sandbox");
  let token: string | null = null;
  try {
    token = await getAccessToken();
    check("received a non-empty access token", typeof token === "string" && token.length > 0, describeToken(token ?? ""));
  } catch (err) {
    check("received a non-empty access token", false, (err as Error).message);
  }

  if (token) {
    console.log(`\n  Token shape: ${describeToken(token)}`);

    console.log("\nTest 2: second call reuses the cached token (no second HTTP request)");
    const secondToken = await getAccessToken();
    check("cached token is returned unchanged on reuse", secondToken === token);
  }

  console.log(`\n=== ${failures === 0 ? "ALL CHECKS PASSED — real VFD DEV connection confirmed" : `${failures} CHECK(S) FAILED`} ===`);
  // process.exitCode (not process.exit()) — lets Node finish closing fetch's
  // underlying connection on its own rather than forcibly killing the
  // process mid-teardown, which crashes with a libuv assertion on Windows
  // (UV_HANDLE_CLOSING in async.c) despite the test itself having passed.
  process.exitCode = failures === 0 ? 0 : 1;
}

main().catch((err) => {
  console.error("Verification script crashed:", err);
  process.exitCode = 1;
});
