/**
 * CHiUBA: VFD DEV sandbox probe, read-only: one transaction status query by reference. SANDBOX ONLY.
 * Run: npx ts-node --transpile-only scripts/probe_vfd_ref.ts <reference>
 *
 * Safety guard (fail closed; the same rules the sandbox integration itself uses, src/lib/payments/vfdSandboxGuard.ts):
 * it refuses unless VFD_MOCK_MODE is exactly "false", VFD_SANDBOX_LIVE is exactly "true", NODE_ENV is not production, the
 * credentials are configured and VFD_BASE_URL is exactly VFD's DEV host over https (exact hostname, not a substring match),
 * and a reference is given. The HTTP client re-checks the host before every request. Prints the answer's envelope only.
 */
import path from "path";
import dotenv from "dotenv";
import { evaluateVfdLiveConfig } from "../src/lib/payments/vfdSandboxGuard";
import { transactionStatusQuery } from "../src/lib/payments/vfdHttpClient";

/** Why the probe must not run (a message), or null when it may. Pure: reads only the environment object it is given. */
export function probeRefusal(env: Record<string, string | undefined>, reference: string | undefined): string | null {
  const cfg = evaluateVfdLiveConfig(env);
  if (!cfg.ok) return `refusing: ${cfg.reason}`;
  if (!reference || !reference.trim()) return "refusing: a transaction reference argument is required";
  return null;
}

async function main(): Promise<void> {
  dotenv.config({ path: path.join(__dirname, "../.env") });
  const refusal = probeRefusal(process.env, process.argv[2]);
  if (refusal) { console.error(refusal); process.exitCode = 2; return; }
  const r = await transactionStatusQuery({ reference: process.argv[2] });
  console.log(JSON.stringify(r));
}

if (require.main === module) main().catch(e => { console.error((e as Error).message); process.exitCode = 1; });
