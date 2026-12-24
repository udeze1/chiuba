import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { supabase } from "../../src/lib/supabase";
import { createTestUser } from "../helpers/testUser";
import { getUserAccount } from "../../src/lib/groupAccounts";
import { getChiubaOperatingAccount } from "../../src/lib/platformAccounts";
import { chargePlatformExpense } from "../../src/lib/ledger";
import { getOperatingSpendContext, checkDiscretionarySpend, parseDiscretionaryBlock } from "../../src/lib/operatingPolicy";
import { getOperatingFundsReport } from "../../src/lib/operatingFunds";
import { creditReferralRewardIfEligible } from "../../src/lib/referrals";
import express from "express";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import operatingFundsRouter from "../../src/routes/adminOperatingFunds";
import { governanceModeLocal, localPsql, setPolicyLocal, operatingBalanceLocal, fundOperatingLocal, ensureFundingStaffLocal, trySqlAs, actorSqlText, mintLocalJwt, FOUNDER_ID, CONTROLLER_ID, PROPOSER_ID } from "../helpers/operatingPolicyLocal";
import { testDb } from "../helpers/targetDb";

// D-MF-29 operating-account controls against the LOCAL disposable database only (migration supabase/proposed/20261113120000_operating_account_controls.sql applied there).
// Rules under test: optional (discretionary) spending is gated INSIDE the database transaction after the account rows are locked; an unconfigured floor or budget fails closed; obligations to customers
// are always honoured even when the operating balance is negative; company funding needs two different explicit approvers, one bank reference once, and posts atomically and idempotently.

const LOCAL = /^http:\/\/127\.0\.0\.1/.test(process.env.SUPABASE_URL ?? "") && process.env.TWOPIN_LIVE === "1";
const d = describe.skipIf(!LOCAL);
// The two-person journeys below are DUAL-APPROVAL behaviour. In sole-founder mode (the default after the governance migration) they do not apply and are skipped, not failed; the sole-founder lifecycle is tested in
// operating-funding-governance.live.test.ts. They run on a database that is already in dual-approval mode.
const GOV = LOCAL ? governanceModeLocal() : "dual_approval";
const dualD = describe.skipIf(!LOCAL || GOV === "sole_founder");
const PSQL = path.join(os.homedir(), "chiuba-tools", "pgsql", "bin", "psql.exe");
const UNCONFIGURED = "unconfigured: no floor, budget 0 (discretionary spending fails closed)";

/** Run SQL and capture the error text instead of throwing: refusals ARE the thing being tested. */
const trySql = (sqlText: string): { out: string; err: string } => {
  try { return { out: localPsql(sqlText), err: "" }; }
  catch (e) { const x = e as { stderr?: string; message: string }; return { out: "", err: String(x.stderr ?? x.message).replace(/\r/g, "") }; }
};
const psqlAsync = (sqlText: string): Promise<{ out: string; err: string }> => new Promise((resolve) => {
  execFile(PSQL, ["-h", "127.0.0.1", "-p", "5432", "-U", "postgres", "-d", testDb("twopin_rehearsal"), "-At", "-c", sqlText], { encoding: "utf8" }, (error, stdout, stderr) => resolve({ out: String(stdout).replace(/\r/g, "").trim(), err: error ? String(stderr || error.message).replace(/\r/g, "") : "" }));
});

type Ctx = { operating: string; recipient: string };
async function setup(label: string): Promise<Ctx> {
  const operating = await getChiubaOperatingAccount(); if (!operating) throw new Error("no operating account");
  const u = await createTestUser(`opctl-${label}`); const acct = await getUserAccount(u.userId); if (!acct) throw new Error("no recipient account");
  return { operating: operating.id, recipient: acct.id };
}
async function claim(type: "reward" | "refund", amount: number, initiator: string): Promise<string> {
  const id = randomUUID();
  const { error } = await supabase.from("transactions").insert({ id, transaction_type: type, status: "success", total_amount: amount, initiated_by: initiator, metadata: { test: "operating-account-controls" } });
  if (error) throw new Error(error.message);
  return id;
}
const bal = async (accountId: string) => Number((await supabase.from("accounts").select("balance").eq("id", accountId).single()).data?.balance);
const entries = async (txId: string) => (await supabase.from("ledger_entries").select("id").eq("transaction_id", txId)).data?.length ?? 0;
const ids = { initiator: "" };
/** What the application does when the database gate refuses a claim (lib/referrals.ts): close the claim as failed, so an unpaid claim never lingers as "reserved". Proves that update is permitted. */
async function failClaim(id: string) {
  const { error } = await supabase.from("transactions").update({ status: "failed", metadata: { test: "operating-account-controls", discretionaryBlocked: true } }).eq("id", id).eq("status", "success");
  expect(error).toBeNull();
  expect((await supabase.from("transactions").select("status").eq("id", id).single()).data?.status).toBe("failed");
}

d("operating-account controls (D-MF-29), local disposable database", () => {
  beforeAll(async () => {
    ensureFundingStaffLocal();
    const u = await createTestUser("opctl-initiator"); ids.initiator = u.userId;
    setPolicyLocal(null, 0, UNCONFIGURED);
  }, 60000);
  afterAll(() => { setPolicyLocal(null, 0, UNCONFIGURED); });

  it("the shipped default is closed: floor not configured, budget 0, and the database refuses a reward (direct RPC, no application code)", async () => {
    const c = await setup("default");
    const ctx = await getOperatingSpendContext(c.operating);
    expect(ctx?.floor_configured).toBe(false);
    expect(ctx?.budget_configured).toBe(false);
    expect(ctx?.monthly_discretionary_budget_naira).toBe(0);
    const tx = await claim("reward", 5, ids.initiator);
    const before = { op: await bal(c.operating), rec: await bal(c.recipient) };
    let message = ""; try { await chargePlatformExpense({ operatingAccountId: c.operating, recipientAccountId: c.recipient, transactionId: tx, amount: 5, description: "gate test" }); } catch (e) { message = (e as Error).message; }
    const block = parseDiscretionaryBlock(new Error(message));
    expect(block.blocked).toBe(true);
    expect(block.reason).toBe("floor_not_configured");
    expect(await bal(c.operating)).toBe(before.op);
    expect(await bal(c.recipient)).toBe(before.rec);
    expect(await entries(tx)).toBe(0);
    await failClaim(tx);
    const pre = await checkDiscretionarySpend(5);
    expect(pre.allowed).toBe(false);
    expect(pre.reason).toBe("floor_not_configured");
  }, 60000);

  it("a configured floor with a budget of 0 is still closed (budget_not_configured); the explanation is plain", async () => {
    const c = await setup("budget0");
    setPolicyLocal(0, 0, "test: floor set, budget 0");
    const tx = await claim("reward", 5, ids.initiator);
    let message = ""; try { await chargePlatformExpense({ operatingAccountId: c.operating, recipientAccountId: c.recipient, transactionId: tx, amount: 5, description: "gate test" }); } catch (e) { message = (e as Error).message; }
    expect(parseDiscretionaryBlock(new Error(message)).reason).toBe("budget_not_configured");
    expect((await checkDiscretionarySpend(5)).message).toMatch(/budget/i);
    expect(await entries(tx)).toBe(0);
    await failClaim(tx);
  }, 60000);

  it("obligations to customers are ALWAYS honoured, even when the operating balance is negative and the policy is unconfigured", async () => {
    const c = await setup("obligation");
    setPolicyLocal(null, 0, UNCONFIGURED);
    const refund = await claim("refund", 7, ids.initiator);
    const opBefore = await bal(c.operating), recBefore = await bal(c.recipient);
    const out = await chargePlatformExpense({ operatingAccountId: c.operating, recipientAccountId: c.recipient, transactionId: refund, amount: 7, description: "customer refund while policy unconfigured" });
    expect(out.operatingBalanceAfter).toBe(opBefore - 7);
    expect(await bal(c.recipient)).toBe(recBefore + 7);
    expect(await entries(refund)).toBe(2);   // one debit, one credit: traceable
  }, 60000);

  it("with funding, a floor and a budget, a reward is allowed; a floor that would be breached and an exhausted budget each block with their own reason", async () => {
    const c = await setup("config");
    fundOperatingLocal(1_000_000);
    const ctx0 = await getOperatingSpendContext(c.operating);
    const used = (ctx0?.discretionary_spent_this_month ?? 0) + (ctx0?.reserved_discretionary.amount ?? 0);
    setPolicyLocal(0, used + 100, "test: budget for exactly 100 more");
    expect(operatingBalanceLocal()).toBeGreaterThan(0);

    const ok = await claim("reward", 60, ids.initiator);
    await chargePlatformExpense({ operatingAccountId: c.operating, recipientAccountId: c.recipient, transactionId: ok, amount: 60, description: "allowed reward" });
    expect(await entries(ok)).toBe(2);

    const over = await claim("reward", 60, ids.initiator);   // 60 + 60 > 100
    let m1 = ""; try { await chargePlatformExpense({ operatingAccountId: c.operating, recipientAccountId: c.recipient, transactionId: over, amount: 60, description: "over budget" }); } catch (e) { m1 = (e as Error).message; }
    // the first reward is already a success claim, so the second sees it as spent
    expect(parseDiscretionaryBlock(new Error(m1)).reason).toBe("budget_exceeded");
    expect(await entries(over)).toBe(0);
    await failClaim(over);

    const balance = operatingBalanceLocal();
    setPolicyLocal(balance + 1_000, used + 10_000, "test: floor above the balance");
    const low = await claim("reward", 5, ids.initiator);
    let m2 = ""; try { await chargePlatformExpense({ operatingAccountId: c.operating, recipientAccountId: c.recipient, transactionId: low, amount: 5, description: "below floor" }); } catch (e) { m2 = (e as Error).message; }
    expect(parseDiscretionaryBlock(new Error(m2)).reason).toBe("below_floor");
    expect(await entries(low)).toBe(0);
    await failClaim(low);
  }, 90000);

  it("CONCURRENCY: five simultaneous rewards when only one fits the budget -> exactly one is paid, the rest are refused, no overspend", async () => {
    const c = await setup("race");
    fundOperatingLocal(1_000_000);
    const ctx0 = await getOperatingSpendContext(c.operating);
    const used = (ctx0?.discretionary_spent_this_month ?? 0) + (ctx0?.reserved_discretionary.amount ?? 0);
    setPolicyLocal(0, used + 60, "test: room for exactly one 60 reward");
    const txs: string[] = []; for (let i = 0; i < 5; i++) txs.push(await claim("reward", 60, ids.initiator));
    const results = await Promise.all(txs.map((t) => psqlAsync(`select * from public.process_platform_expense('${c.operating}', '${c.recipient}', '${t}', 60, 'race');`)));
    const paid = results.filter((r) => !r.err).length;
    const refused = results.filter((r) => /DISCRETIONARY_SPEND_BLOCKED/.test(r.err)).length;
    expect(paid).toBe(1);
    expect(refused).toBe(4);
    let withEntries = 0; for (const t of txs) { if ((await entries(t)) > 0) withEntries++; else await failClaim(t); }
    expect(withEntries).toBe(1);
  }, 120000);

  it("the policy and the funding evidence cannot be edited by API roles (service role included) and are never deletable", async () => {
    const upd = await (supabase as unknown as { from: (t: string) => { update: (v: unknown) => { eq: (a: string, b: unknown) => Promise<{ error: { message: string } | null }> } } }).from("operating_policy").update({ operating_floor_naira: 1 }).eq("id", true);
    expect(upd.error).not.toBeNull();
    const direct = (supabase as unknown as { from: (t: string) => { select: (c: string) => Promise<{ error: { message: string } | null }> } }).from("operating_funding_requests").select("id");
    expect((await direct).error).not.toBeNull();
    expect(trySql(`delete from public.operating_policy;`).err).toMatch(/cannot be removed/);
    expect(trySql(`truncate public.operating_funding_requests;`).err).toMatch(/cannot be deleted/);
  }, 30000);

  dualD("company funding: two different explicit approvers, idempotent atomic posting (dual-approval mode)", () => {
    // Each action runs as its OWN simulated signed-in session (identity = the session claims; no person is passed as an argument).
    const propose = (amount: number, ref: string, key: string, who = PROPOSER_ID) => trySqlAs(who, `select public.propose_operating_funding(${amount}, '${ref}', 'funding for the test of the approval rules', '${key}');`);
    const approve = (id: string, who: string, slot: string) => trySqlAs(who, `select public.approve_operating_funding('${id}', '${slot}');`);
    const reject = (id: string, who: string, reason: string) => trySqlAs(who, `select public.reject_operating_funding('${id}', '${reason}');`);
    const cancel = (id: string, who: string) => trySqlAs(who, `select public.cancel_operating_funding('${id}');`);
    const post = (id: string, who = PROPOSER_ID) => trySqlAs(who, `select public.post_operating_funding('${id}');`);
    const lastLine = (o: string) => o.split("\n").map((l) => l.trim()).filter((l) => l && l !== "COMMIT" && l !== "BEGIN" && l !== "SET").pop() ?? "";
    const status = (id: string) => localPsql(`select status from public.operating_funding_requests where id='${id}';`);
    const uniq = () => `${Date.now()}${Math.random().toString(36).slice(2, 7)}`;

    it("happy path: propose -> founder -> a DIFFERENT controller -> post: one transaction, one ledger credit, evidence audited; a retry changes nothing", async () => {
      const u = uniq(); const before = operatingBalanceLocal();
      const id = propose(2500, `BANK-${u}`, `k-${u}`).out;
      expect(id).toMatch(/^[0-9a-f-]{36}$/);
      expect(propose(2500, `BANK-${u}`, `k-${u}`).out).toBe(id);          // same key + same facts = same request
      expect(status(id)).toBe("pending");
      expect(post(id).err).toMatch(/two different explicit approvals/);   // not postable yet
      expect(approve(id, FOUNDER_ID, "founder").err).toBe("");
      expect(status(id)).toBe("pending");
      expect(approve(id, CONTROLLER_ID, "controller").err).toBe("");
      expect(status(id)).toBe("approved");
      const first = post(id).out;
      const second = post(id).out;
      expect(JSON.parse(first).alreadyPosted).toBe(false);
      expect(JSON.parse(second).alreadyPosted).toBe(true);
      expect(JSON.parse(second).transactionId).toBe(JSON.parse(first).transactionId);
      expect(operatingBalanceLocal()).toBe(before + 2500);                 // credited exactly once
      const txId = JSON.parse(first).transactionId as string;
      expect(Number(localPsql(`select count(*) from ledger_entries where transaction_id='${txId}';`))).toBe(1);
      expect(localPsql(`select transaction_type from transactions where id='${txId}';`)).toBe("operating_funding");
      expect(Number(localPsql(`select count(*) from audit_logs where entity_id='${id}' and action in ('operating_funding_proposed','operating_funding_approved','operating_funding_posted');`))).toBe(4);
      expect(trySql(`update public.operating_funding_requests set amount = 1 where id='${id}';`).err).toMatch(/facts of a funding request cannot be changed/);
      expect(trySql(`delete from public.operating_funding_requests where id='${id}';`).err).toMatch(/cannot be deleted/);
    }, 90000);

    it("self-approval and same-person protections: the proposer cannot be the controller; one person cannot give both approvals; a wrong or wildcard permission is refused", async () => {
      const u = uniq();
      const id = propose(1000, `BANK-${u}`, `k-${u}`, CONTROLLER_ID).out;          // the controller proposes ...
      expect(approve(id, CONTROLLER_ID, "controller").err).toMatch(/proposed the funding cannot be the controller/);   // ... and cannot then approve
      expect(approve(id, PROPOSER_ID, "controller").err).toMatch(/does not hold the explicit operating_funds_controller/);   // no controller permission
      expect(approve(id, CONTROLLER_ID, "founder").err).toMatch(/does not hold the explicit operating_funds_founder/);       // controller cannot take the founder slot
      // a wildcard (owner) role does NOT satisfy the explicit key
      const wild = randomUUID();
      localPsql(`do $$ declare org uuid; rid uuid; begin select org_id into org from public.admin_roles limit 1; insert into public.admin_roles (org_id, name, permissions) values (org, 'ZZ_TEST wildcard ${u}', '{"*": true}') returning id into rid; insert into public.admin_users (org_id, user_id, role_id, is_active) values (org, '${wild}', rid, true); end $$;`.replace(/\n/g, " "));
      expect(approve(id, wild, "founder").err).toMatch(/does not hold the explicit operating_funds_founder/);
      expect(approve(id, wild, "controller").err).toMatch(/does not hold the explicit operating_funds_controller/);
      expect(approve(id, FOUNDER_ID, "founder").err).toBe("");
      expect(approve(id, FOUNDER_ID, "founder").err).toMatch(/already recorded|can no longer be approved|cannot be/);   // replayed approval changes nothing
      // an inactive approver no longer qualifies
      localPsql(`update public.admin_users set is_active=false where user_id='${CONTROLLER_ID}';`);
      try { expect(approve(id, CONTROLLER_ID, "controller").err).toMatch(/does not hold the explicit/); }
      finally { localPsql(`update public.admin_users set is_active=true where user_id='${CONTROLLER_ID}';`); }
    }, 90000);

    it("one bank reference can fund only once; a reused idempotency key with different facts is refused; rejection and cancellation end a request for good", async () => {
      const u = uniq();
      const a = propose(500, `BANK-${u}`, `ka-${u}`).out;
      expect(a).toMatch(/^[0-9a-f-]{36}$/);
      expect(propose(500, `BANK-${u}`, `kb-${u}`).err).toMatch(/bank_reference_once|duplicate key/);                    // same bank reference, new key
      expect(propose(501, `BANK-${u}`, `ka-${u}`).err).toMatch(/already used for a different funding request/);          // same key, different amount
      expect(reject(a, PROPOSER_ID, "nope").err).toMatch(/only an approver can reject/);
      expect(reject(a, CONTROLLER_ID, "").err).toMatch(/reason is required/);
      expect(reject(a, CONTROLLER_ID, "amount does not match the bank statement").err).toBe("");
      expect(status(a)).toBe("rejected");
      expect(approve(a, FOUNDER_ID, "founder").err).toMatch(/rejected and can no longer be approved/);
      expect(propose(500, `BANK-${u}`, `kc-${u}`).err).toBe("");                                                        // a rejected reference may be proposed again
      const b = propose(700, `BANK2-${u}`, `kd-${u}`).out;
      expect(cancel(b, CONTROLLER_ID).err).toMatch(/only the person who proposed/);
      expect(cancel(b, PROPOSER_ID).err).toBe("");
      expect(status(b)).toBe("cancelled");
      expect(post(b).err).toMatch(/two different explicit approvals/);
    }, 90000);

    it("concurrent posting of one approved request credits exactly once", async () => {
      const u = uniq(); const before = operatingBalanceLocal();
      const id = propose(3000, `BANK-${u}`, `k-${u}`).out;
      approve(id, FOUNDER_ID, "founder"); approve(id, CONTROLLER_ID, "controller");
      const r = await Promise.all([1, 2, 3, 4].map(() => psqlAsync(actorSqlText(PROPOSER_ID, `select public.post_operating_funding('${id}');`))));
      expect(r.every((x) => !x.err)).toBe(true);
      expect(operatingBalanceLocal()).toBe(before + 3000);
      expect(new Set(r.map((x) => JSON.parse(lastLine(x.out)).transactionId)).size).toBe(1);
    }, 90000);
  });

  it("REFERRAL FLOW: blocked while unconfigured (no claim row, referral stays 'joined'); a previously failed claim is reopened and paid exactly once when funding, floor and budget allow", async () => {
    setPolicyLocal(null, 0, UNCONFIGURED);
    const referrer = await createTestUser("opctl-ref-referrer", { withPhone: true });
    const referrerAccount = await getUserAccount(referrer.userId); if (!referrerAccount) throw new Error("no referrer account");
    const referred = await createTestUser("opctl-ref-referred", { withPhone: true });
    const { data: ref, error } = await supabase.from("referrals").insert({ referrer_user_id: referrer.userId, referred_phone: referred.phone, referred_user_id: referred.userId, status: "joined", joined_at: new Date().toISOString() }).select("id").single();
    expect(error).toBeNull();
    const key = `referral-reward-${ref!.id}`;
    const claimRows = async () => (await supabase.from("transactions").select("id, status").eq("idempotency_key", key)).data ?? [];

    await creditReferralRewardIfEligible(referred.userId, "first_contribution", { baseAmount: 1000 });
    expect((await supabase.from("referrals").select("status").eq("id", ref!.id).single()).data?.status).toBe("joined");   // nothing paid, nothing lost
    expect(await claimRows()).toHaveLength(0);                                                                           // refused BEFORE any claim row existed
    expect(await bal(referrerAccount.id)).toBe(Number(referrerAccount.balance));

    // an earlier attempt was refused by the database gate and closed as failed (what referrals.ts does): the next successful attempt reopens THE SAME claim
    const failedId = randomUUID();
    const ins = await supabase.from("transactions").insert({ id: failedId, reference: `RWD-TEST-${Date.now()}`, transaction_type: "reward", status: "failed", total_amount: 500, initiated_by: referrer.userId, idempotency_key: key, metadata: { discretionaryBlocked: true } });
    expect(ins.error).toBeNull();

    fundOperatingLocal(1_000_000);
    const c0 = await getOperatingSpendContext();
    setPolicyLocal(0, (c0?.discretionary_spent_this_month ?? 0) + (c0?.reserved_discretionary.amount ?? 0) + 10_000, "test: budget for the referral reward");
    await creditReferralRewardIfEligible(referred.userId, "first_contribution", { baseAmount: 1000 });
    const rows = await claimRows();
    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBe(failedId);                                  // the SAME claim, reopened
    expect(rows[0].status).toBe("success");
    expect((await supabase.from("referrals").select("status, reward_amount").eq("id", ref!.id).single()).data).toMatchObject({ status: "rewarded", reward_amount: 500 });
    expect(await bal(referrerAccount.id)).toBe(Number(referrerAccount.balance) + 500);
    expect(await entries(failedId)).toBe(2);
    await creditReferralRewardIfEligible(referred.userId, "first_contribution", { baseAmount: 1000 });                   // replay: no second reward
    expect(await bal(referrerAccount.id)).toBe(Number(referrerAccount.balance) + 500);
    setPolicyLocal(null, 0, UNCONFIGURED);
  }, 120000);

  it("the operating report explains the state in operator words: unconfigured floor, budget 0, blocked reason; negative stays visible", async () => {
    setPolicyLocal(null, 0, UNCONFIGURED);
    const r = await getOperatingFundsReport();
    expect(r.bufferConfigured).toBe(false);
    expect(r.spend.discretionary.allowed).toBe(false);
    expect(r.spend.discretionary.reason).toBe("floor_not_configured");
    expect(r.plain.join(" ")).toMatch(/floor has not been configured/);
    expect(r.spend.context?.budget_configured).toBe(false);
    setPolicyLocal(0, 1_000_000_000, "test: configured");
    const r2 = await getOperatingFundsReport();
    expect(r2.bufferConfigured).toBe(true);
    expect(r2.floorSource).toBe("configured");
    setPolicyLocal(null, 0, UNCONFIGURED);
  }, 60000);
});

dualD("operating-funds ADMIN ROUTES (explicit permissions, header-driven identity, real database; dual-approval mode)", () => {
  let server: Server; let base = "";
  // identity is injected the way the admin guard would after a verified JWT: who they are and which role they hold
  const WHO: Record<string, { id: string; permissions: Record<string, boolean> }> = {
    proposer: { id: PROPOSER_ID, permissions: { manage_operating_funds: true } },
    founder: { id: FOUNDER_ID, permissions: { operating_funds_founder: true, manage_operating_funds: true } },
    controller: { id: CONTROLLER_ID, permissions: { operating_funds_controller: true, manage_operating_funds: true } },
    owner: { id: randomUUID(), permissions: { "*": true } },
    viewer: { id: randomUUID(), permissions: { view_money_integrity: true } },
    nobody: { id: randomUUID(), permissions: {} },
  };
  beforeAll(async () => {
    ensureFundingStaffLocal();
    const app = express(); app.use(express.json());
    app.use((req, _res, next) => { const w = WHO[String(req.headers["x-who"] ?? "nobody")]; (req as unknown as { adminRole: unknown }).adminRole = { name: "test", permissions: w.permissions }; (req as unknown as { userId: string }).userId = w.id; next(); });
    app.use("/admin/operating-funds", operatingFundsRouter);
    await new Promise<void>((r) => { server = app.listen(0, "127.0.0.1", () => r()); }); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => { await new Promise<void>((r) => (server ? server.close(() => r()) : r())); });
  const call = async (who: string, method: string, p: string, body?: unknown, headers: Record<string, string> = {}) => {
    const r = await fetch(base + "/admin/operating-funds" + p, { method, headers: { "content-type": "application/json", "x-who": who, authorization: `Bearer ${mintLocalJwt(WHO[who].id)}`, ...headers }, body: body ? JSON.stringify(body) : undefined });   // the route forwards THIS bearer token to the database: each person acts with their own signed session
    return { status: r.status, json: (await r.json()) as Record<string, any> };   // eslint-disable-line @typescript-eslint/no-explicit-any
  };
  const uniq = () => `${Date.now()}${Math.random().toString(36).slice(2, 7)}`;

  it("reading: viewers see policy and statement; a person with no permission is refused; the policy answer says unconfigured", async () => {
    setPolicyLocal(null, 0, UNCONFIGURED);
    expect((await call("nobody", "GET", "/policy")).status).toBe(403);
    const p = await call("viewer", "GET", "/policy");
    expect(p.status).toBe(200);
    expect(p.json.installed).toBe(true);
    expect(p.json.context.floor_configured).toBe(false);
    expect(p.json.discretionary.allowed).toBe(false);
    const s = await call("viewer", "GET", "/statement?limit=5");
    expect(s.status).toBe(200);
    expect(s.json.derivedFrom).toBe("ledger_entries");
    expect(s.json.testOriginExcluded).toBe(true);
  }, 60000);

  it("the owner wildcard CANNOT propose, approve, post or cancel: funding authority is explicit, not inherited from superadmin", async () => {
    const u = uniq();
    expect((await call("owner", "POST", "/requests", { amount: 1000, bankReference: `RB-${u}`, reason: "owner tries to fund alone" }, { "idempotency-key": `ro-${u}` })).status).toBe(403);
    const ok = await call("proposer", "POST", "/requests", { amount: 1000, bankReference: `RB-${u}`, reason: "proposed by the proposer role" }, { "idempotency-key": `rp-${u}` });
    expect(ok.status).toBe(201);
    const id = ok.json.requestId as string;
    expect((await call("owner", "POST", `/requests/${id}/approve`, { slot: "founder" })).status).toBe(403);
    expect((await call("owner", "POST", `/requests/${id}/approve`, { slot: "controller" })).status).toBe(403);
    expect((await call("owner", "POST", `/requests/${id}/post`)).status).toBe(403);
    expect((await call("owner", "POST", `/requests/${id}/cancel`)).status).toBe(403);
  }, 60000);

  it("propose needs an Idempotency-Key, a whole-naira amount, a bank reference and a reason; a retry returns the same request", async () => {
    const u = uniq(); const good = { amount: 4000, bankReference: `RB-${u}`, reason: "validated funding request body" };
    expect((await call("proposer", "POST", "/requests", good)).status).toBe(400);                                              // no key
    expect((await call("proposer", "POST", "/requests", { ...good, amount: 10.5 }, { "idempotency-key": `v1-${u}` })).status).toBe(400);
    expect((await call("proposer", "POST", "/requests", { ...good, bankReference: "x" }, { "idempotency-key": `v2-${u}` })).status).toBe(400);
    expect((await call("proposer", "POST", "/requests", { ...good, reason: "short" }, { "idempotency-key": `v3-${u}` })).status).toBe(400);
    const a = await call("proposer", "POST", "/requests", good, { "idempotency-key": `v4-${u}` });
    const b = await call("proposer", "POST", "/requests", good, { "idempotency-key": `v4-${u}` });
    expect(a.status).toBe(201); expect(b.json.requestId).toBe(a.json.requestId);
    const dup = await call("proposer", "POST", "/requests", good, { "idempotency-key": `v5-${u}` });                           // same bank reference, different key
    expect(dup.status).toBe(409);
    expect(dup.json.error).toMatch(/bank reference is already used/);
  }, 60000);

  it("full journey over HTTP: founder + a DIFFERENT controller approve, post is idempotent; wrong slot, controller-as-founder and proposer-as-controller are refused with plain reasons, and the refusal is audited", async () => {
    const u = uniq(); const before = operatingBalanceLocal();
    const created = await call("controller", "POST", "/requests", { amount: 6000, bankReference: `RB-${u}`, reason: "journey where the controller proposes" }, { "idempotency-key": `j-${u}` });
    const id = created.json.requestId as string;
    expect((await call("controller", "POST", `/requests/${id}/approve`, { slot: "founder" })).status).toBe(403);               // controller lacks the founder key
    const self = await call("controller", "POST", `/requests/${id}/approve`, { slot: "controller" });                          // proposer cannot be the controller
    expect(self.status).toBe(403);
    expect(self.json.error).toMatch(/proposed the funding cannot be the controller/);
    expect((await call("founder", "POST", `/requests/${id}/approve`, { slot: "founder" })).json.status).toBe("pending");
    expect((await call("founder", "POST", `/requests/${id}/approve`, { slot: "controller" })).status).toBe(403);               // founder lacks the controller key
    expect((await call("founder", "POST", `/requests/${id}/approve`, { slot: "nonsense" })).status).toBe(400);
    expect((await call("proposer", "POST", `/requests/${id}/post`)).status).toBe(403);                                         // not approved yet: refused by the database
    // the controller cannot approve their own proposal, so a DIFFERENT proposer is needed for a completed journey
    const second = await call("proposer", "POST", "/requests", { amount: 6000, bankReference: `RB2-${u}`, reason: "journey proposed by someone else" }, { "idempotency-key": `j2-${u}` });
    const id2 = second.json.requestId as string;
    expect((await call("controller", "POST", `/requests/${id2}/approve`, { slot: "controller" })).json.status).toBe("pending");
    expect((await call("founder", "POST", `/requests/${id2}/approve`, { slot: "founder" })).json.status).toBe("approved");
    const p1 = await call("proposer", "POST", `/requests/${id2}/post`); const p2 = await call("proposer", "POST", `/requests/${id2}/post`);
    expect(p1.status).toBe(200); expect(p1.json.alreadyPosted).toBe(false);
    expect(p2.json.alreadyPosted).toBe(true); expect(p2.json.transactionId).toBe(p1.json.transactionId);
    expect(operatingBalanceLocal()).toBe(before + 6000);
    expect(Number(localPsql(`select count(*) from audit_logs where entity_id='${id}' and action='operating_funding_approval_refused';`))).toBeGreaterThanOrEqual(1);   // refusals are evidence too
    const list = await call("viewer", "GET", "/requests");
    expect(list.json.requests.some((r: { id: string }) => r.id === id2)).toBe(true);
    const st = await call("viewer", "GET", "/statement?limit=20");
    expect(st.json.entries.some((e: { transaction_id: string }) => e.transaction_id === p1.json.transactionId)).toBe(true);        // visible in the ledger-derived statement
  }, 90000);

  it("rejection needs an approver role and a reason; cancellation only by the proposer", async () => {
    const u = uniq();
    const r = await call("proposer", "POST", "/requests", { amount: 800, bankReference: `RB-${u}`, reason: "request to be rejected later" }, { "idempotency-key": `x-${u}` });
    const id = r.json.requestId as string;
    expect((await call("proposer", "POST", `/requests/${id}/reject`, { reason: "no" })).status).toBe(403);
    expect((await call("controller", "POST", `/requests/${id}/reject`, {})).status).toBe(400);
    expect((await call("controller", "POST", `/requests/${id}/reject`, { reason: "amount does not match the bank statement" })).json.status).toBe("rejected");
    expect((await call("founder", "POST", `/requests/${id}/approve`, { slot: "founder" })).status).toBe(403);
    const c = await call("proposer", "POST", "/requests", { amount: 900, bankReference: `RC-${u}`, reason: "request to be cancelled later" }, { "idempotency-key": `y-${u}` });
    expect((await call("controller", "POST", `/requests/${c.json.requestId}/cancel`)).status).toBe(403);
    expect((await call("proposer", "POST", `/requests/${c.json.requestId}/cancel`)).json.status).toBe("cancelled");
  }, 60000);
});
