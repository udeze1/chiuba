import { defineConfig } from "vitest/config";

// LOCAL-ENGINE verification suite (Stage 3). Runs the real application modules against the DISPOSABLE local PostgreSQL database s3_verify on 127.0.0.1:54350 through
// localdb/pgShim.ts, which refuses any other target. It is deliberately NOT part of the isolated or live suites (it is outside tests/, so the manifest guard is unaffected) and
// it needs the cluster started by localdb/rebuild.sh. Run: VFD_MOCK_MODE=true npx vitest run --config vitest.localdb.config.ts
export default defineConfig({
  test: {
    globals: true,
    environment: "node",
    include: ["localdb/**/*.localdb.test.ts"],
    testTimeout: 280_000,
    hookTimeout: 120_000,
    fileParallelism: false,
    sequence: { concurrent: false },
  },
});
