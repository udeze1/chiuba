import { defineConfig } from "vitest/config";

// These are integration tests against a real Supabase project (no mocking —
// matches how every notification-layer bug so far was actually caught: by
// running real code against real data, not by type-checking). Sequential,
// not parallel — several tests share one disposable fixture user and assert
// on that user's exact notification/delivery counts, which parallel runs
// would race.
export default defineConfig({
  test: {
    globals: true,
    environment: "node",
    setupFiles: ["./tests/setup.ts"],
    testTimeout: 60_000,
    hookTimeout: 60_000,
    fileParallelism: false,
    sequence: { concurrent: false },
  },
});
