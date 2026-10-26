import { defineConfig } from "vitest/config";
import fs from "node:fs";
import path from "node:path";

// The LIVE suite: integration tests against a real Supabase project (no mocking). Sequential, not parallel: several tests
// share one disposable fixture user and assert on that user's exact notification/delivery counts.
//
// These tests CREATE real users, accounts, groups and transactions, so setup.live.ts runs the hard guard first: it refuses
// production, the shared development project and any project not listed in tests/guard/approved-test-targets.json, and
// requires ALLOW_LIVE_TESTS=1. Run with: npm run test:live
const manifest = JSON.parse(fs.readFileSync(path.resolve(__dirname, "tests/isolation-manifest.json"), "utf8"));

export default defineConfig({
  test: {
    globals: true,
    environment: "node",
    include: manifest.live,
    setupFiles: ["./tests/setup.live.ts"],
    testTimeout: 60_000,
    hookTimeout: 60_000,
    fileParallelism: false,
    sequence: { concurrent: false },
  },
});
