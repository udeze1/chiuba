import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { supabase } from "../../src/lib/supabase";
import { localPsql, localPsqlAsync, actorSqlText, trySqlAs, operatingBalanceLocal, ensureFundingStaffLocal, FOUNDER_ID, CONTROLLER_ID, PROPOSER_ID } from "../helpers/operatingPolicyLocal";

// LIVE, DISPOSABLE LOCAL DATABASE ONLY. NOT RUN: it needs the revised migration (supabase/proposed/20261113120000_operating_account_controls.sql, with the governance mode) applied to a FRESH disposable database,
// which has not been authorised. It skips itself unless OPCTL_IDENTITY_APPLIED=1.
//
// FOUNDER DECISION (2026-11-13): Chiuba has one founder and one 100% owner. Until a second officer is formally appointed the founder alone may propose, approve and post operating funding (sole_founder mode). Enabling
// dual_approval is a ONE-WAY ratchet; afterwards the founder cannot bypass the two-person rule.
//
// THE ORDER MATTERS AND CANNOT BE REPEATED on one database: the lifecycle describe starts in sole_founder mode, performs the one-way transition, then tests dual_approval. Run it on a database freshly restored from a
// pre-migration backup with the migration applied. A database that is ALREADY in dual_approval runs only the dual-approval describe.
//
// WHAT THIS DOES NOT PROVE: identities are SIMULATED (session claims set by the helper), as in the other live tests. Real Supabase tokens, aal2 and MFA, and whether two accounts are two humans, are unverified.

const LOCAL = /^http:\/\/127\.0\.0\.1/.test(process.env.SUPABASE_URL ?? "") && process.env.TWOPIN_LIVE === "1" && process.env.OPCTL_IDENTITY_APPLIED === "1";
const initialMode = LOCAL ? localPsql("select public.operating_governance_mode()") : "";
const sole = describe.skipIf(!LOCAL || initialMode !== "sole_founder");
const dualOnly = describe.skipIf(!LOCAL || initialMode !== "dual_approval");
const uniq = () => `${Date.now()}${Math.random().toString(36).slice(2, 7)}`;

const dbaTry = (sqlText: string): { out: string; err: string } => { try { return { out: localPsql(sqlText), err: "" }; } catch (e) { const x = e as { stderr?: string; message: string }; return { out: "", err: String(x.stderr ?? x.message).replace(/\r/g, "") }; } };
const propose = (who: string, amount: number, ref: string, key: string, reason = "governance live test: operating funding request") => trySqlAs(who, `select public.propose_operating_funding(${amount}, '${ref}', '${reason}', '${key}');`);
const approve = (who: string, id: string, slot: string, reason?: string) => trySqlAs(who, `select public.approve_operating_funding('${id}', '${slot}'${reason === undefined ? "" : `, '${reason}'`});`);
const post = (who: string, id: string, reason?: string) => trySqlAs(who, `select public.post_operating_funding('${id}'${reason === undefined ? "" : `, '${reason}'`});`);
const reject = (who: string, id: string, reason: string) => trySqlAs(who, `select public.reject_operating_funding('${id}', '${reason}');`);
const cancel = (who: string, id: string) => trySqlAs(who, `select public.cancel_operating_funding('${id}');`);
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const lastLine = (o: string) => o.split("\n").map((l) => l.trim()).filter((l) => l && l !== "COMMIT" && l !== "BEGIN" && l !== "SET").pop() ?? "";
const status = (id: string) => localPsql(`select status from public.operating_funding_requests where id='${id}'`);
const mode = () => localPsql("select public.operating_governance_mode()");
const customerFingerprint = () => localPsql("select count(*) || ':' || md5(string_agg(id::text || ':' || balance::text, '|' order by id)) from public.accounts where account_type <> 'chiuba_operating'");
const ledgerCount = (tx: string) => Number(localPsql(`select count(*) from public.ledger_entries where transaction_id='${tx}'`));
const auditRows = (id: string) => localPsql(`select action || '|' || actor_id || '|' || outcome || '|' || coalesce(reason, '') || '|' || (created_at is not null)::text from public.audit_logs where entity_id='${id}' and action like 'operating_funding_%' order by created_at, action`).split("\n").filter(Boolean);
const makeAccount = (label: string, permissions: Record<string, boolean>) => {
  const uid = randomUUID(); const u = uniq();
  localPsql(`do $$ declare org uuid; rid uuid; begin select org_id into org from public.admin_roles limit 1; insert into public.admin_roles (org_id, name, permissions) values (org, 'ZZ_TEST GOV ${label} ${u}', '${JSON.stringify(permissions)}') returning id into rid; insert into public.admin_users (org_id, user_id, role_id, is_active) values (org, '${uid}', rid, true); end $$;`.replace(/\n/g, " "));
  return uid;
};
const removeAccount = (uid: string) => { try { localPsql(`delete from public.admin_users where user_id='${uid}'; delete from public.admin_roles where name like 'ZZ_TEST GOV %' and id not in (select role_id from public.admin_users where role_id is not null)`); } catch { /* best effort */ } };

/** Dual-approval behaviour: used after the transition in the lifecycle, and on its own for a database that is already dual. */
function dualApprovalTests() {
  it("DUAL: the founder can still propose and give the founder approval, but can NEVER complete a funding alone: no controller approval, no posting", () => {
    const u = uniq();
    const id = propose(FOUNDER_ID, 4100, `DUAL-REF-${u}`, `dual-${u}`).out;
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    expect(localPsql(`select governance_mode from public.operating_funding_requests where id='${id}'`)).toBe("dual_approval");
    expect(approve(FOUNDER_ID, id, "founder").err).toBe("");
    expect(status(id)).toBe("pending");                                                                        // one approval is not enough in dual mode
    expect(approve(FOUNDER_ID, id, "controller").err).toMatch(/does not hold the explicit operating_funds_controller/);   // the founder has no controller permission
    expect(post(FOUNDER_ID, id).err).toMatch(/two different explicit approvals/);                             // cannot post
    expect(post(PROPOSER_ID, id).err).toMatch(/two different explicit approvals/);
    expect(localPsql(`select (posted_transaction_id is null)::text from public.operating_funding_requests where id='${id}'`)).toBe("true");
    // the database row itself refuses to be marked approved or posted without both approvals, even to the owner of the table
    expect(dbaTry(`update public.operating_funding_requests set status='approved' where id='${id}'`).err).toMatch(/approvals this request requires are not all recorded|cannot move from/);
    expect(cancel(FOUNDER_ID, id).err).toBe("");                                                               // tidy: the proposer cancels
  }, 90000);

  it("DUAL: founder approval + a DIFFERENT controller approval complete it; the controller cannot be the proposer; one account holding both permissions cannot give both approvals; posting is idempotent and credits once", () => {
    const u = uniq(); const before = operatingBalanceLocal(); const custBefore = customerFingerprint();
    const id = propose(PROPOSER_ID, 4200, `DUAL2-REF-${u}`, `dual2-${u}`).out;                                // a manage-only proposer may propose in dual mode
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    expect(approve(CONTROLLER_ID, id, "controller").err).toBe("");
    expect(status(id)).toBe("pending");
    expect(approve(FOUNDER_ID, id, "founder").err).toBe("");
    expect(status(id)).toBe("approved");
    const first = post(FOUNDER_ID, id, "funding confirmed against the bank statement"); const second = post(FOUNDER_ID, id);
    expect(first.err).toBe(""); expect(JSON.parse(first.out).alreadyPosted).toBe(false);
    expect(JSON.parse(second.out).alreadyPosted).toBe(true);
    expect(JSON.parse(second.out).transactionId).toBe(JSON.parse(first.out).transactionId);
    expect(operatingBalanceLocal()).toBe(before + 4200);
    expect(ledgerCount(JSON.parse(first.out).transactionId)).toBe(1);
    expect(customerFingerprint()).toBe(custBefore);                                                            // no customer account moved

    const ctrlPropose = propose(CONTROLLER_ID, 4300, `DUAL3-REF-${u}`, `dual3-${u}`).out;
    expect(approve(CONTROLLER_ID, ctrlPropose, "controller").err).toMatch(/proposed the funding cannot be the controller/);
    const both = makeAccount("both", { operating_funds_founder: true, operating_funds_controller: true, manage_operating_funds: true });
    try {
      const id2 = propose(PROPOSER_ID, 4400, `DUAL4-REF-${u}`, `dual4-${u}`).out;
      expect(approve(both, id2, "founder").err).toBe("");
      expect(approve(both, id2, "controller").err).toMatch(/same person cannot give both approvals/);
      expect(status(id2)).toBe("pending");
    } finally { removeAccount(both); }
  }, 120000);

  it("DUAL: sole-founder shortcuts are gone: the founder approving in the founder slot alone does not approve; a sole-founder style one-step approval cannot be made", () => {
    const u = uniq(); const id = propose(FOUNDER_ID, 4500, `DUAL5-REF-${u}`, `dual5-${u}`).out;
    expect(approve(FOUNDER_ID, id, "founder", "a reason is accepted but does not change the rule").err).toBe("");
    expect(status(id)).toBe("pending");
    cancel(FOUNDER_ID, id);
  }, 60000);
}

sole("GOVERNANCE LIFECYCLE on a fresh disposable database: sole-founder mode, the guarded one-way transition, then dual-approval mode", () => {
  const stray: string[] = [];
  beforeAll(() => {
    ensureFundingStaffLocal();
    expect(mode()).toBe("sole_founder");
    expect(Number(localPsql("select public.operating_active_key_holders('operating_funds_founder')"))).toBe(1);   // "sole" means exactly one active founder-permission holder: this database must have exactly one
  }, 60000);
  afterAll(() => { for (const u of stray) removeAccount(u); });

  it("the default is sole_founder; the governance table is unreadable and unwritable by every API role (service role included)", async () => {
    expect(mode()).toBe("sole_founder");
    const sel = await (supabase as unknown as { from: (t: string) => { select: (c: string) => Promise<{ error: { message: string } | null }> } }).from("operating_governance").select("mode");
    expect(sel.error).not.toBeNull();
    const upd = await (supabase as unknown as { from: (t: string) => { update: (v: unknown) => { eq: (a: string, b: unknown) => Promise<{ error: { message: string } | null }> } } }).from("operating_governance").update({ mode: "dual_approval", note: "an API caller tries to switch the mode" }).eq("id", true);
    expect(upd.error).not.toBeNull();
    expect(mode()).toBe("sole_founder");
  }, 60000);

  it("SOLE: only the single founder can propose; a manage-only proposer, the controller and the owner-style wildcard account cannot", () => {
    const u = uniq();
    expect(propose(PROPOSER_ID, 1000, `S-REF-A-${u}`, `s-a-${u}`).err).toMatch(/only the single authorised founder/);
    expect(propose(CONTROLLER_ID, 1000, `S-REF-B-${u}`, `s-b-${u}`).err).toMatch(/only the single authorised founder/);
    const wild = makeAccount("wild", { "*": true, manage_operating_funds: true }); stray.push(wild);
    expect(propose(wild, 1000, `S-REF-C-${u}`, `s-c-${u}`).err).toMatch(/only the single authorised founder/);
    expect(propose(randomUUID(), 1000, `S-REF-D-${u}`, `s-d-${u}`).err).toMatch(/only the single authorised founder/);
    expect(Number(localPsql(`select count(*) from public.operating_funding_requests where bank_reference like 'S-REF-%-${u}'`))).toBe(0);
  }, 60000);

  it("SOLE: the founder proposes, approves with a written reason and posts ALONE; one transaction, one ledger credit, customer money untouched, and a retry changes nothing", () => {
    const u = uniq(); const before = operatingBalanceLocal(); const custBefore = customerFingerprint();
    const id = propose(FOUNDER_ID, 5000, `S-FUND-${u}`, `s-fund-${u}`, "sole founder tops up the operating account from the company bank account").out;
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    expect(propose(FOUNDER_ID, 5000, `S-FUND-${u}`, `s-fund-${u}`, "sole founder tops up the operating account from the company bank account").out).toBe(id);   // idempotent
    expect(localPsql(`select governance_mode from public.operating_funding_requests where id='${id}'`)).toBe("sole_founder");
    expect(post(FOUNDER_ID, id).err).toMatch(/only after the founder approval/);                                // not approved yet
    expect(approve(FOUNDER_ID, id, "founder").err).toMatch(/written reason/);                                  // a reason is REQUIRED for the founder's own approval
    expect(approve(FOUNDER_ID, id, "founder", "too short").err).toMatch(/written reason/);
    expect(approve(FOUNDER_ID, id, "controller", "founder tries the controller slot").err).toMatch(/controller approval is not used/);
    expect(approve(CONTROLLER_ID, id, "founder", "controller tries the founder slot in sole mode").err).toMatch(/only the single authorised founder/);
    expect(approve(PROPOSER_ID, id, "founder", "a manage-only account tries to approve").err).toMatch(/only the single authorised founder/);
    expect(approve(FOUNDER_ID, id, "founder", "bank statement line 42 confirms the transfer in").err).toBe("");
    expect(status(id)).toBe("approved");                                                                       // ONE approval is enough in sole-founder mode
    expect(approve(FOUNDER_ID, id, "founder", "approving the same request a second time").err).toMatch(/can no longer be approved/);   // replay refused
    expect(post(PROPOSER_ID, id).err).toMatch(/only the single authorised founder/);
    expect(post(CONTROLLER_ID, id).err).toMatch(/only the single authorised founder/);
    const first = post(FOUNDER_ID, id, "posted after checking the bank statement"); const second = post(FOUNDER_ID, id);
    expect(first.err).toBe(""); expect(JSON.parse(first.out).alreadyPosted).toBe(false);
    expect(JSON.parse(second.out).alreadyPosted).toBe(true);
    expect(JSON.parse(second.out).transactionId).toBe(JSON.parse(first.out).transactionId);
    const tx = JSON.parse(first.out).transactionId as string;
    expect(operatingBalanceLocal()).toBe(before + 5000);                                                       // credited exactly once
    expect(ledgerCount(tx)).toBe(1);
    expect(localPsql(`select transaction_type || '|' || status from public.transactions where id='${tx}'`)).toBe("operating_funding|success");
    expect(localPsql(`select metadata->>'governanceMode' || '|' || (metadata->>'postedBy') from public.transactions where id='${tx}'`)).toBe(`sole_founder|${FOUNDER_ID}`);
    expect(customerFingerprint()).toBe(custBefore);                                                            // not one customer, group, EF or suspense account moved
  }, 120000);

  it("SOLE: concurrent posting of one approved request (four simultaneous sessions) credits exactly once: one real post, three replays, one transaction, one ledger credit, customer money untouched", async () => {
    const u = uniq(); const before = operatingBalanceLocal(); const custBefore = customerFingerprint();
    const id = propose(FOUNDER_ID, 3000, `S-CONC-${u}`, `s-conc-${u}`, "concurrent posting check by the sole founder").out;
    expect(approve(FOUNDER_ID, id, "founder", "approved so that four sessions can race to post it").err).toBe("");
    const r = await Promise.all([1, 2, 3, 4].map(() => localPsqlAsync(actorSqlText(FOUNDER_ID, `select public.post_operating_funding('${id}');`))));
    expect(r.map((x) => x.err)).toEqual(["", "", "", ""]);                                                    // none failed (the others wait on the request row, then see it posted)
    const parsed = r.map((x) => JSON.parse(lastLine(x.out)) as { transactionId: string; alreadyPosted: boolean });
    expect(parsed.filter((p) => !p.alreadyPosted)).toHaveLength(1);                                           // exactly one real post
    expect(new Set(parsed.map((p) => p.transactionId)).size).toBe(1);                                         // all four report the same transaction
    expect(operatingBalanceLocal()).toBe(before + 3000);                                                       // credited once, not four times
    expect(ledgerCount(parsed[0].transactionId)).toBe(1);
    expect(Number(localPsql(`select count(*) from public.transactions where idempotency_key='operating-funding-${id}'`))).toBe(1);
    expect(status(id)).toBe("posted");
    expect(customerFingerprint()).toBe(custBefore);
  }, 120000);

  it("API roles cannot read or modify the governance table or its trigger: refused by privilege for a simulated signed-in session ('authenticated', aal2, even the founder), the service role and anon", () => {
    const attempts = [
      `update public.operating_governance set mode='dual_approval', note='an API session tries to switch the mode' where id;`,
      `update public.operating_governance set note='an API session edits the note' where id;`,
      `insert into public.operating_governance (id, mode) values (false, 'dual_approval');`,
      `delete from public.operating_governance;`,
      `truncate public.operating_governance;`,
      `select mode from public.operating_governance;`,
    ];
    for (const claims of [{}, { role: "service_role" }, { role: "anon" }, { aal: null }]) {
      for (const stmt of attempts) expect(trySqlAs(FOUNDER_ID, stmt, claims).err, `${JSON.stringify(claims)}: ${stmt}`).toMatch(/permission denied/);
      expect(trySqlAs(FOUNDER_ID, `alter table public.operating_governance disable trigger trg_operating_governance_update;`, claims).err, JSON.stringify(claims)).toMatch(/must be owner|permission denied/);
    }
    expect(mode()).toBe("sole_founder");                                                                        // not one of them changed anything
    expect(localPsql("select tgenabled from pg_trigger where tgname='trg_operating_governance_update'")).toBe("O");   // the one-way trigger is still enabled
  }, 120000);

  it("SOLE: every step has immutable actor, time and reason: the audit rows carry the founder as actor and the written reasons, and the evidence cannot be edited", () => {
    const u = uniq();
    const id = propose(FOUNDER_ID, 5100, `S-AUDIT-${u}`, `s-audit-${u}`, "audit trail check for a sole founder funding").out;
    approve(FOUNDER_ID, id, "founder", "approval reason that must appear in the audit trail"); post(FOUNDER_ID, id, "posting reason that must appear in the audit trail");
    const rows = auditRows(id);
    expect(rows).toHaveLength(3);
    for (const r of rows) { const [action, actor, outcome, reason, hasTime] = r.split("|"); expect(actor, action).toBe(FOUNDER_ID); expect(outcome, action).toBe("succeeded"); expect(reason.length, action).toBeGreaterThanOrEqual(10); expect(hasTime, action).toBe("true"); }
    expect(rows.join("\n")).toContain("approval reason that must appear in the audit trail");
    expect(rows.join("\n")).toContain("posting reason that must appear in the audit trail");
    expect(localPsql(`select (founder_approved_by = '${FOUNDER_ID}' and founder_approved_at is not null and posted_at is not null and initiated_by = '${FOUNDER_ID}')::text from public.operating_funding_requests where id='${id}'`)).toBe("true");
    // evidence is immutable, even to the table owner
    expect(dbaTry(`update public.audit_logs set reason='rewritten' where entity_id='${id}' and action='operating_funding_posted'`).err).toMatch(/append[-_]only|immutable|not permitted|cannot be (updated|modified|deleted)|not allowed|refus/i);
    expect(dbaTry(`update public.operating_funding_requests set founder_approved_by='${randomUUID()}' where id='${id}'`).err).toMatch(/approval or posting, once recorded, cannot be changed|facts of a funding request cannot be changed/);
    expect(dbaTry(`update public.operating_funding_requests set amount=1 where id='${id}'`).err).toMatch(/facts of a funding request cannot be changed/);
    expect(dbaTry(`update public.operating_funding_requests set governance_mode='dual_approval' where id='${id}'`).err).toMatch(/facts of a funding request cannot be changed/);
    expect(dbaTry(`delete from public.operating_funding_requests where id='${id}'`).err).toMatch(/cannot be deleted/);
    const tx = localPsql(`select posted_transaction_id from public.operating_funding_requests where id='${id}'`);
    expect(dbaTry(`update public.ledger_entries set amount = amount + 1 where transaction_id='${tx}'`).err).toMatch(/immutable|append[-_]only|not permitted|cannot be|not allowed|refus/i);
    expect(dbaTry(`delete from public.ledger_entries where transaction_id='${tx}'`).err).toMatch(/immutable|append[-_]only|not permitted|cannot be|not allowed|refus/i);
  }, 120000);

  it("SOLE: a request records the mode it was made under; bank-reference, idempotency, rejection and cancellation rules still hold", () => {
    const u = uniq();
    const a = propose(FOUNDER_ID, 600, `S-RULE-${u}`, `s-rule-a-${u}`).out;
    expect(propose(FOUNDER_ID, 600, `S-RULE-${u}`, `s-rule-b-${u}`).err).toMatch(/bank_reference_once|duplicate key/);          // one bank reference, once
    expect(propose(FOUNDER_ID, 601, `S-RULE-${u}`, `s-rule-a-${u}`).err).toMatch(/already used for a different funding request/);
    expect(propose(FOUNDER_ID, 600, "x", `s-rule-c-${u}`).err).toMatch(/bank_reference_check|violates check constraint/);
    expect(reject(PROPOSER_ID, a, "no permission to reject").err).toMatch(/only an approver can reject/);
    expect(reject(FOUNDER_ID, a, "").err).toMatch(/reason is required/);
    expect(reject(FOUNDER_ID, a, "amount does not match the bank statement").err).toBe("");
    expect(status(a)).toBe("rejected");
    expect(approve(FOUNDER_ID, a, "founder", "approving a rejected request is refused").err).toMatch(/rejected and can no longer be approved/);
    const b = propose(FOUNDER_ID, 700, `S-RULE2-${u}`, `s-rule-d-${u}`).out;
    expect(cancel(CONTROLLER_ID, b).err).toMatch(/only the person who proposed/);
    expect(cancel(FOUNDER_ID, b).err).toBe("");
    expect(status(b)).toBe("cancelled");
    expect(post(FOUNDER_ID, b).err).toMatch(/only after the founder approval/);
  }, 90000);

  it("SOLE fails CLOSED when 'sole' stops being true: a second account holding the founder permission blocks propose, approve and post until a person resolves it", () => {
    const u = uniq();
    const idBefore = propose(FOUNDER_ID, 800, `S-TWO-${u}`, `s-two-a-${u}`).out;
    approve(FOUNDER_ID, idBefore, "founder", "approved while the founder was still the sole founder");
    const second = makeAccount("second-founder", { operating_funds_founder: true, manage_operating_funds: true });
    try {
      expect(Number(localPsql("select public.operating_active_key_holders('operating_funds_founder')"))).toBe(2);
      expect(propose(FOUNDER_ID, 800, `S-TWO2-${u}`, `s-two-b-${u}`).err).toMatch(/only the single authorised founder/);
      expect(post(FOUNDER_ID, idBefore).err).toMatch(/only the single authorised founder/);                    // an already approved request cannot be posted either
      expect(approve(second, idBefore, "founder", "the second founder tries to approve").err).toMatch(/only the single authorised founder|can no longer be approved/);
    } finally { removeAccount(second); }
    expect(post(FOUNDER_ID, idBefore).err).toBe("");                                                           // sole again: it posts
  }, 90000);

  it("SOLE: a PENDING request cannot receive founder approval while more than one active account holds the founder permission (neither founder can approve it); it can once the second holder is gone", () => {
    const u = uniq();
    const id = propose(FOUNDER_ID, 810, `S-PEND-${u}`, `s-pend-${u}`, "pending request used to test second-founder detection").out;
    expect(status(id)).toBe("pending");
    const second = makeAccount("second-founder-pending", { operating_funds_founder: true, manage_operating_funds: true });
    try {
      expect(Number(localPsql("select public.operating_active_key_holders('operating_funds_founder')"))).toBe(2);
      expect(approve(FOUNDER_ID, id, "founder", "the original founder tries to approve with two holders").err).toMatch(/only the single authorised founder/);
      expect(approve(second, id, "founder", "the second founder tries to approve the pending request").err).toMatch(/only the single authorised founder/);
      expect(status(id)).toBe("pending");
      expect(localPsql(`select (founder_approved_by is null)::text from public.operating_funding_requests where id='${id}'`)).toBe("true");   // no approval was recorded by either
      expect(Number(localPsql(`select count(*) from public.audit_logs where entity_id='${id}' and action='operating_funding_approved'`))).toBe(0);
    } finally { removeAccount(second); }
    expect(Number(localPsql("select public.operating_active_key_holders('operating_funds_founder')"))).toBe(1);
    expect(approve(FOUNDER_ID, id, "founder", "approved once the founder is the sole holder again").err).toBe("");   // sole again: the same request proceeds
    expect(status(id)).toBe("approved");
    expect(post(FOUNDER_ID, id).err).toBe("");
  }, 120000);

  it("ORDERING: a funding action still in flight blocks the switch until it commits; the switch then sees the request as OPEN and refuses (nothing is left under a replaced mode)", async () => {
    const u = uniq();
    // session A proposes and keeps its transaction open for 4s (it holds the shared lock on the governance row); session B tries the switch 1.5s later
    const a = localPsqlAsync(actorSqlText(FOUNDER_ID, `select public.propose_operating_funding(910, 'ORD-A-${u}', 'proposal held open while the switch is attempted', 'ord-a-${u}'); select pg_sleep(4);`));
    await sleep(1500);
    const t0 = Date.now();
    const b = await localPsqlAsync(`update public.operating_governance set mode='dual_approval', note='enabling while a proposal is in flight' where id;`);
    const waited = Date.now() - t0;
    const ar = await a;
    expect(ar.err).toBe("");
    expect(b.err).toMatch(/still open/);                                                                          // refused on the request A created, not allowed through
    expect(waited).toBeGreaterThan(1500);                                                                         // B WAITED for A's transaction (it did not fail instantly on a stale read)
    expect(mode()).toBe("sole_founder");
    const proposed = localPsql(`select id from public.operating_funding_requests where bank_reference='ORD-A-${u}'`);
    expect(proposed).toMatch(/^[0-9a-f-]{36}$/);
    expect(cancel(FOUNDER_ID, proposed).err).toBe("");                                                            // tidy: nothing open remains
  }, 120000);

  it("TRANSITION is refused without a written reason, without a second officer who is NOT the founder, and while any request is open; an API caller cannot attempt it at all", () => {
    expect(dbaTry(`update public.operating_governance set mode='dual_approval', note='short' where id`).err).toMatch(/written reason/);
    expect(dbaTry(`update public.operating_governance set note='only the note changes, not the mode' where id`).err).toMatch(/only permitted change/);
    // no appointed second officer: the controller is deactivated, and an account holding BOTH permissions does not count as a second officer
    localPsql(`update public.admin_users set is_active=false where user_id='${CONTROLLER_ID}'`);
    const both = makeAccount("both-keys", { operating_funds_founder: true, operating_funds_controller: true, manage_operating_funds: true }); stray.push(both);
    try { expect(dbaTry(`update public.operating_governance set mode='dual_approval', note='enabling with no genuine second officer' where id`).err).toMatch(/formally appointed second officer/); }
    finally { removeAccount(both); localPsql(`update public.admin_users set is_active=true where user_id='${CONTROLLER_ID}'`); }
    // an open request blocks it, both pending and approved-but-unposted
    const u = uniq(); const id = propose(FOUNDER_ID, 900, `T-OPEN-${u}`, `t-open-${u}`).out;
    expect(dbaTry(`update public.operating_governance set mode='dual_approval', note='enabling while a request is pending' where id`).err).toMatch(/still open/);
    approve(FOUNDER_ID, id, "founder", "approved but deliberately not posted yet");
    expect(dbaTry(`update public.operating_governance set mode='dual_approval', note='enabling while a request is approved' where id`).err).toMatch(/still open/);
    expect(post(FOUNDER_ID, id).err).toBe("");
    expect(mode()).toBe("sole_founder");                                                                         // none of the refused attempts changed anything
  }, 120000);

  it("TRANSITION: with a formally appointed controller, a reason and nothing open, a database administrator enables dual approval WHILE a propose is racing it; the propose waits and is made under the NEW mode; the switch is audited with its database login; and it can NEVER be undone", async () => {
    expect(Number(localPsql("select count(*) from public.operating_funding_requests where status in ('pending','approved')"))).toBe(0);
    // the administrator's transaction holds the exclusive lock for 3s; the founder's propose starts 1s in and must WAIT for it, then read dual_approval (never the replaced sole_founder)
    const u = uniq();
    const sw = localPsqlAsync(`begin; update public.operating_governance set mode='dual_approval', note='second officer appointed as Finance and Operations Controller; dual approval enabled' where id; select pg_sleep(3); commit;`);
    await sleep(1000);
    const t0 = Date.now();
    const racing = await localPsqlAsync(actorSqlText(FOUNDER_ID, `select public.propose_operating_funding(920, 'ORD-B-${u}', 'proposal racing the switch to dual approval', 'ord-b-${u}');`));
    const waited = Date.now() - t0;
    const ok = await sw;
    expect(ok.err).toBe("");
    expect(racing.err).toBe("");
    expect(waited).toBeGreaterThan(1000);                                                                         // the propose WAITED for the switch to commit
    const racedId = lastLine(racing.out);
    expect(racedId).toMatch(/^[0-9a-f-]{36}$/);
    expect(localPsql(`select governance_mode from public.operating_funding_requests where id='${racedId}'`)).toBe("dual_approval");   // never labelled with the replaced mode
    expect(cancel(FOUNDER_ID, racedId).err).toBe("");
    expect(mode()).toBe("dual_approval");
    const audit = localPsql(`select reason || '|' || (after_state->>'mode') || '|' || (after_state->>'second_officers') || '|' || (after_state->>'database_login') from public.audit_logs where action='operating_governance_changed' order by created_at desc limit 1`);
    expect(audit).toMatch(/second officer appointed.*\|dual_approval\|[1-9]\|.+/);
    expect(audit.split("|").pop()).toBe(localPsql("select session_user"));                                        // the database LOGIN used (a login, not necessarily one human)
    // one-way: no update, delete or truncate can put it back, whoever runs it
    expect(dbaTry(`update public.operating_governance set mode='sole_founder', note='the founder tries to go back to sole mode' where id`).err).toMatch(/cannot be switched off/);
    expect(dbaTry(`update public.operating_governance set mode='sole_founder' where id`).err).toMatch(/cannot be switched off/);
    expect(dbaTry(`delete from public.operating_governance`).err).toMatch(/cannot be removed/);
    expect(dbaTry(`truncate public.operating_governance`).err).toMatch(/cannot be removed/);
    expect(mode()).toBe("dual_approval");
  }, 60000);

  dualApprovalTests();
});

dualOnly("GOVERNANCE (database already in dual-approval mode)", () => {
  beforeAll(() => { ensureFundingStaffLocal(); expect(mode()).toBe("dual_approval"); }, 60000);
  it("the mode cannot be switched back, whoever tries", () => {
    expect(dbaTry(`update public.operating_governance set mode='sole_founder', note='attempt to return to sole mode' where id`).err).toMatch(/cannot be switched off/);
    expect(mode()).toBe("dual_approval");
  });
  dualApprovalTests();
});
