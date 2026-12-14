// Throwaway config: identical to the repo's isolated config, except src/lib/audit.ts is served from `git show HEAD` (the pre-Day-47 committed text). No repository file is touched.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
const repo = execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim();
const root = repo + "/backend";
const manifest = JSON.parse(fs.readFileSync(path.join(root, "tests/isolation-manifest.json"), "utf8"));
const headAudit = execFileSync("git", ["show", "HEAD:backend/src/lib/audit.ts"], { cwd: repo, encoding: "utf8", maxBuffer: 1 << 24 });
const BS = String.fromCharCode(92);
export default {
  root,
  plugins: [{ name: "head-audit", enforce: "pre", load(id) { if (id.split(BS).join("/").endsWith("/src/lib/audit.ts")) return headAudit; } }],
  test: { globals: true, environment: "node", include: manifest.isolated, setupFiles: ["./tests/setup.isolated.ts"], testTimeout: 60000, hookTimeout: 60000, fileParallelism: false, sequence: { concurrent: false } },
};
