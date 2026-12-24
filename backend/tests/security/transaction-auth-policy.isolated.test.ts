import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { AUTH_PURPOSES } from "../../src/lib/transactionAuth";

// WHICH operations need a Transaction PIN / biometric approval, checked from the source of the routes (static analysis: it proves the wiring; the behaviour is proved by
// transaction-auth.live.test.ts). Founder policy: external transfers, Chiuba-to-Chiuba transfers, airtime, data, electricity and other bills, and the creation of scheduled airtime are
// PROTECTED; automated group contributions, Emergency Fund repayments, deposits and incoming money are NOT, and nothing else may be added without the policy being changed on purpose
// (this test fails if it is).
const SRC = path.join(__dirname, "..", "..", "src");
const read = (rel: string) => fs.readFileSync(path.join(SRC, rel), "utf8").replace(/\r\n/g, "\n");
const allTs = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? allTs(path.join(dir, e.name)) : e.name.endsWith(".ts") ? [path.join(dir, e.name)] : []);
/** The route declarations of a router file: method, path, and the text between the path and the handler's `async (` (the middleware chain). */
function routes(rel: string): { method: string; route: string; chain: string }[] {
  return [...read(rel).matchAll(/router\.(get|post|put|patch|delete)\(\s*"([^"]+)"([\s\S]*?)async \(/g)].map(m => ({ method: m[1], route: m[2], chain: m[3] }));
}
const guardOf = (chain: string) => chain.match(/requireTransactionAuthorisation\("([a-z_]+)"\)/)?.[1] ?? null;

describe("transaction authorisation policy (static wiring)", () => {
  it("the six protected payment kinds are exactly the approved list, and 'contribution' is not one of them", () => {
    expect([...AUTH_PURPOSES].sort()).toEqual(["airtime", "airtime_schedule", "bill", "data", "transfer", "withdraw"]);
  });

  it("each protected route carries the gate with its own purpose, AFTER the session, device, Login-PIN and device-signature checks", () => {
    const want: Record<string, string> = {
      "wallet.ts POST /transfer": "transfer", "wallet.ts POST /withdraw": "withdraw", "utilities.ts POST /airtime": "airtime", "utilities.ts POST /data": "data",
      "utilities.ts POST /bill": "bill", "utilities.ts POST /airtime/schedule": "airtime_schedule",
    };
    const seen: Record<string, string | null> = {};
    for (const f of ["routes/wallet.ts", "routes/utilities.ts"]) for (const r of routes(f)) if (guardOf(r.chain)) seen[`${path.basename(f)} ${r.method.toUpperCase()} ${r.route}`] = guardOf(r.chain);
    expect(seen).toEqual(want);
    for (const f of ["routes/wallet.ts", "routes/utilities.ts"]) for (const r of routes(f)) if (guardOf(r.chain)) {
      const order = ["requireBoundDevice", "requirePinVerified", "requireDeviceSignature", "requireTransactionAuthorisation"].map(n => r.chain.indexOf(n));
      expect(order.every(i => i >= 0), `${f} ${r.route}`).toBe(true);
      expect([...order].sort((a, b) => a - b), `${f} ${r.route}`).toEqual(order);
    }
  });

  it("nothing else in the backend uses the gate: contributions, Emergency Fund repayments, deposits, payouts, schedulers and webhooks are NOT protected (no accidental policy expansion)", () => {
    const code = (f: string) => fs.readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");        // comments may mention the gate
    const users = allTs(SRC).filter(f => /requireTransactionAuthorisation\(/.test(code(f)) && !f.endsWith("requireTransactionAuthorisation.ts"));
    expect(users.map(f => path.relative(SRC, f).replace(/\\/g, "/")).sort()).toEqual(["routes/utilities.ts", "routes/wallet.ts"]);
    for (const r of routes("routes/groups.ts")) expect(guardOf(r.chain), `groups.ts ${r.route}`).toBeNull();
    for (const r of routes("routes/wallet.ts")) if (/deposit|webhook|fund|incoming/i.test(r.route)) expect(guardOf(r.chain), `wallet.ts ${r.route}`).toBeNull();
    expect(routes("routes/groups.ts").find(r => r.route === "/contribute")).toBeDefined();
    expect(routes("routes/groups.ts").find(r => /emergency-fund\/repay/.test(r.route))).toBeDefined();
    expect(routes("routes/wallet.ts").find(r => r.route === "/deposit")).toBeDefined();
    // the jobs that move money on their own never import the middleware or the authorisation library
    for (const f of ["lib/scheduler.ts", "lib/payoutEngine.ts", "lib/groupCycles.ts", "lib/emergencyFundDebt.ts", "lib/missedContributions.ts"]) {
      const p = path.join(SRC, f); if (!fs.existsSync(p)) continue;
      expect(code(p), f).not.toMatch(/requireTransactionAuthorisation|beginAuthorisation|consumeAuthorisation/);
    }
    // scheduled airtime EXECUTION does not prompt: it checks the stored approval evidence instead
    const sched = code(path.join(SRC, "lib/scheduledPayments.ts"));
    expect(sched).not.toMatch(/beginAuthorisation|consumeAuthorisation|requireTransactionAuthorisation\(/);
    expect(sched).toMatch(/hasValidScheduleApproval/);
  });

  it("the gate fails closed: it calls next() only after a successful consume (or the development-only switch); any exception blocks", () => {
    const src = read("middleware/requireTransactionAuthorisation.ts");
    expect((src.match(/next\(\)/g) ?? []).length).toBe(2);                              // the development switch and the consumed/replay branch, nothing else
    expect(src).toMatch(/TRANSACTION_AUTH_ENFORCED === "false"\) \{ next\(\); return; \}/);
    expect(src).toMatch(/outcome === "consumed" \|\| outcome === "replay_of_same_request"\)/);
    expect(src).toMatch(/catch \(err\)[\s\S]*?503/);
  });

  it("Login PIN policy for the Transaction PIN: FIRST creation asks for NO Login PIN; CHANGE and RESET require it", () => {
    const src = read("routes/transactionPin.ts");
    const handler = (name: string) => { const i = src.indexOf(`router.post("/${name}"`); expect(i, name).toBeGreaterThan(-1); const j = Math.min(...["\nrouter.", "\n// POST", "\n// ──"].map(m => { const k = src.indexOf(m, i + 10); return k < 0 ? Infinity : k; })); return src.slice(i, Number.isFinite(j) ? j : undefined); };
    const create = handler("create"), change = handler("change"), reset = handler("reset");
    expect(create).not.toMatch(/proveLoginPin|loginPin/);                       // no Login PIN read, no Login PIN check
    expect(create).toMatch(/checkTransactionPinAgainstLoginPin/);                // the Login-PIN-overlap rule is still enforced (from the session's stored portions)
    expect(create).toMatch(/PIN_VERIFICATION_REQUIRED/);                         // and it never skips the comparison when no record exists
    for (const h of [change, reset]) { expect(h).toMatch(/proveLoginPin\(req, res, userId, loginPin\)/); expect(h).toMatch(/transactionPinConflictsWithLoginPin/); }
    expect(change).toMatch(/checkTransactionPin\(userId, currentPin\)/);        // the independent Transaction PIN lockout still applies
    expect(reset).toMatch(/FRESH_OTP_REQUIRED/); expect(reset).toMatch(/openRecoveryCase/); // recovery safeguards intact
    for (const h of [change, reset]) expect(h).toMatch(/invalidateTransactionAuthorisations/);
    expect(reset).toMatch(/revokeBiometricKeys/);
  });

  it("the app's scheduling screen asks for the approval before creating, offers no edit (cancel + create again), and every app payment call site carries an approval", () => {
    const APP = path.join(__dirname, "..", "..", "..", "src");
    const screen = fs.readFileSync(path.join(APP, "screens/bills/ScheduleAirtimeScreen.tsx"), "utf8");
    expect(screen).toMatch(/\/utilities\/airtime\/schedule"[\s\S]{0,200}authorise: \{ purpose: "airtime_schedule"/);
    expect(screen).not.toMatch(/method: "(PUT|PATCH)"/);
    expect(screen).toMatch(/method: "DELETE"/);
    const calls: Record<string, number> = {};
    const walk = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [path.join(dir, e.name)] : []);
    // every call to a protected endpoint is made with `authorise:` (bills, schedule) or after authoriseTransaction() (transfers)
    const protectedPaths = ["/utilities/airtime\"", "/utilities/data\"", "/utilities/bill\"", "/utilities/airtime/schedule\""];
    for (const f of walk(APP)) {
      const t = fs.readFileSync(f, "utf8");
      for (const p of protectedPaths) { let from = 0; for (;;) { const i = t.indexOf(`apiRequest`, from); if (i < 0) break; from = i + 10; const call = t.slice(i, i + 400); if (call.includes(`(${JSON.stringify(p.slice(0, -1))}`) && /method: "POST"/.test(call)) { calls[path.basename(f)] = (calls[path.basename(f)] ?? 0) + 1; expect(call, path.basename(f)).toMatch(/authorise: \{/); } } }
    }
    expect(Object.keys(calls).sort()).toEqual(["AirtimeScreen.tsx", "BettingScreen.tsx", "BillsScreen.tsx", "DataScreen.tsx", "ElectricityScreen.tsx", "ScheduleAirtimeScreen.tsx", "TvScreen.tsx"]);
    const transfer = fs.readFileSync(path.join(APP, "screens/TransferReviewScreen.tsx"), "utf8");
    expect(transfer).toMatch(/authoriseTransaction\(/); expect(transfer).toMatch(/headers/);
  });

  it("scheduled payments cannot be edited: the only code that writes recipient / amount / time is the creation function (no edit endpoint exists)", () => {
    const writers = allTs(SRC).filter(f => /from\("scheduled_payments"\)\s*\.(insert|update|upsert)/.test(fs.readFileSync(f, "utf8").replace(/\s+/g, " ").replace(/\) \./g, ").")));
    expect(writers.map(f => path.relative(SRC, f).replace(/\\/g, "/")).sort()).toEqual(["lib/outwardPayments.ts", "lib/scheduledPayments.ts"]);   // outwardPayments only settles the status
    for (const m of read("lib/outwardPayments.ts").matchAll(/from\("scheduled_payments"\)\.update\(\{([^}]*)\}\)/g)) expect(m[1]).not.toMatch(/\b(phone|network|amount|scheduled_for|user_id)\b/);
    const scheduleRoutes = routes("routes/utilities.ts").filter(r => /airtime\/schedule/.test(r.route)).map(r => r.method).sort();
    expect(scheduleRoutes).toEqual(["delete", "get", "post"]);                         // no PUT / PATCH
  });
});
