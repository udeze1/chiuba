import { defineConfig } from "vitest/config";
import fs from "node:fs";
import path from "node:path";

// DEFAULT = the ISOLATED suite (`npm test`, `npx vitest run`): every test here mocks or fakes its external services, and
// setup.isolated.ts forces the database address to a dead local port, so nothing in this run can reach a real project.
// The integration tests that need a real Supabase project are in vitest.live.config.ts, behind a hard guard
// (tests/guard) that refuses production, the shared development project and any project not explicitly approved.
// Which file is which: tests/isolation-manifest.json.
const manifest = JSON.parse(fs.readFileSync(path.resolve(__dirname, "tests/isolation-manifest.json"), "utf8"));

export default defineConfig({
  test: {
    globals: true,
    environment: "node",
    include: manifest.isolated,
    setupFiles: ["./tests/setup.isolated.ts"],
    testTimeout: 60_000,
    hookTimeout: 60_000,
    fileParallelism: false,
    sequence: { concurrent: false },
  },
});
