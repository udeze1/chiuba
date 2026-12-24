import { defineConfig } from "vitest/config";

// VFD DEV-sandbox end-to-end suite (D-MF-16). Deliberately separate from the isolated and live suites: it calls VFD's DEV sandbox over the network and needs
// RUN_VFD_SANDBOX=1, VFD_MOCK_MODE=false and VFD_SANDBOX_LIVE=true supplied to the process only (never written to .env). Launch with ~/chiuba-tools/s1live/run_vfd_sandbox.sh.
// Without those variables every test in it is skipped, so it can never run by accident.
export default defineConfig({
  test: {
    globals: true,
    environment: "node",
    include: ["tests/transactions/**/*.sandbox.test.ts"],
    setupFiles: ["./tests/setup.live.ts"],
    testTimeout: 300_000,
    hookTimeout: 90_000,
    fileParallelism: false,
    sequence: { concurrent: false },
  },
});
