import { execSync } from "child_process";

// Which exact version of the code is this process running? The Developer Edition and
// Production run the SAME source, so the proof that they are in step is that they report
// the same commit. A deployed environment sets GIT_SHA at build or release time; a developer
// machine reads it from git.

let cached: { gitSha: string; dirty: boolean } | null = null;

export function buildInfo(): { gitSha: string; dirty: boolean } {
  if (cached) return cached;
  const fromEnv = (process.env.GIT_SHA || process.env.RENDER_GIT_COMMIT)?.trim(); // RENDER_GIT_COMMIT is set by Render itself (a commit id, not a secret)
  if (fromEnv) {
    cached = { gitSha: fromEnv, dirty: false };
    return cached;
  }
  try {
    const sha = execSync("git rev-parse HEAD", { stdio: ["ignore", "pipe", "ignore"], timeout: 3000 }).toString().trim();
    const dirty = execSync("git status --porcelain", { stdio: ["ignore", "pipe", "ignore"], timeout: 3000 }).toString().trim().length > 0;
    cached = { gitSha: sha, dirty };
  } catch {
    cached = { gitSha: "unknown", dirty: false };
  }
  return cached;
}
