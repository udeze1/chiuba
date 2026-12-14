import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

// ISOLATED: no database, no network. TEXT ANALYSIS of the proposed migration and its rollback (what they STATE and what rules the SQL encodes). It does NOT show how a database behaves once the migration is applied:
// that is tests/security/operating-funding-governance.live.test.ts, which needs the migration applied to a disposable local database and has not been run.
//
// Founder decision (2026-11-13): one founder and one 100% owner. Until a second officer is formally appointed, the founder alone may propose, approve and post operating funding (SOLE-FOUNDER mode). Enabling
// DUAL-APPROVAL mode is a one-way ratchet; afterwards the founder can never bypass the two-person rule.

const ROOT = path.join(__dirname, "..", "..", "..");
const SQL = fs.readFileSync(path.join(ROOT, "supabase", "proposed", "20261113120000_operating_account_controls.sql"), "utf8");
const DOWN = fs.readFileSync(path.join(ROOT, "supabase", "proposed", "20261113120000_operating_account_controls.down.sql"), "utf8");
const ROUTE = fs.readFileSync(path.join(ROOT, "backend", "src", "routes", "adminOperatingFunds.ts"), "utf8");
const strip = (s: string) => s.split("\n").map((l) => l.replace(/--.*$/, "")).join("\n");
const CODE = strip(SQL).replace(/[ \t]+/g, " ");
/** The body of one function, from its CREATE to its closing `$fn$;` */
const fn = (name: string) => {
  const i = CODE.indexOf(`FUNCTION public.${name}(`); expect(i, name).toBeGreaterThan(-1);
  // a plpgsql body ends at "END $fn$;", a SQL-language body at a line that is just "$fn$;": take whichever comes first
  const ends = [CODE.indexOf("END $fn$;", i) + 9, CODE.indexOf("\n$fn$;", i) + 6].filter((e) => e > i + 8);
  return CODE.slice(i, Math.min(...ends));
};
const flat = (s: string) => s.replace(/\s+/g, " ");

describe("the governance mode: a single, closed, default sole-founder switch", () => {
  it("operating_governance has exactly the two modes, defaults to sole_founder, is seeded as sole_founder, and is closed to every API role with row-level security", () => {
    expect(CODE).toMatch(/CREATE TABLE IF NOT EXISTS public\.operating_governance \(/);
    expect(flat(CODE)).toMatch(/mode text NOT NULL DEFAULT 'sole_founder' CHECK \(mode IN \('sole_founder', 'dual_approval'\)\)/);
    expect(flat(CODE)).toMatch(/INSERT INTO public\.operating_governance \(id, mode, note\) VALUES \(true, 'sole_founder'/);
    expect(CODE).toMatch(/REVOKE ALL ON public\.operating_governance FROM PUBLIC, anon, authenticated, service_role;/);
    expect(CODE).toMatch(/ALTER TABLE public\.operating_governance ENABLE ROW LEVEL SECURITY;/);
  });
  it("a missing or unreadable governance row fails CLOSED to the stricter dual_approval mode", () => {
    expect(flat(fn("operating_governance_mode"))).toMatch(/COALESCE\(\(SELECT g\.mode FROM public\.operating_governance g WHERE g\.id\), 'dual_approval'\)/);
  });
  it("the SOLE founder is an account holding the explicit founder permission when that permission is held by EXACTLY ONE active account (a wildcard does not count)", () => {
    expect(flat(fn("operating_is_sole_founder"))).toMatch(/operating_funds_holds_key\(p_user, 'operating_funds_founder'\) AND public\.operating_active_key_holders\('operating_funds_founder'\) = 1/);
    expect(flat(fn("operating_active_key_holders"))).toMatch(/au\.is_active AND \(r\.permissions ->> p_key\) = 'true'/);
    expect(fn("operating_active_key_holders")).toMatch(/count\(DISTINCT au\.user_id\)/);
  });
});

describe("the one-way ratchet to dual approval (the founder cannot bypass it afterwards)", () => {
  const g = flat(fn("guard_operating_governance"));
  it("the row cannot be deleted or truncated, and the only permitted change is enabling dual approval", () => {
    expect(g).toMatch(/IF TG_OP IN \('DELETE', 'TRUNCATE'\) THEN RAISE EXCEPTION 'the operating governance row cannot be removed'/);
    expect(g).toMatch(/IF NEW\.mode IS NOT DISTINCT FROM OLD\.mode THEN RAISE EXCEPTION 'the only permitted change to the operating governance is enabling dual approval'/);
    expect(g).toMatch(/NEW\.mode <> 'dual_approval' THEN RAISE EXCEPTION 'unknown governance mode'/);
    expect(CODE).toMatch(/CREATE TRIGGER trg_operating_governance_update BEFORE UPDATE ON public\.operating_governance FOR EACH ROW/);
    expect(CODE).toMatch(/CREATE TRIGGER trg_operating_governance_no_delete BEFORE DELETE ON public\.operating_governance FOR EACH ROW/);
    expect(CODE).toMatch(/CREATE TRIGGER trg_operating_governance_no_truncate BEFORE TRUNCATE ON public\.operating_governance FOR EACH STATEMENT/);
  });
  it("dual approval, once in force, can NEVER be switched off by an update", () => {
    expect(g).toMatch(/IF OLD\.mode = 'dual_approval' THEN RAISE EXCEPTION 'dual approval, once in force, cannot be switched off; leaving it needs a reviewed migration'/);
    // the refusal comes before any other check, so no combination of facts can reach a downgrade
    expect(g.indexOf("OLD.mode = 'dual_approval'")).toBeLessThan(g.indexOf("second officer"));
  });
  it("enabling needs a written reason, a formally appointed SECOND officer who is not the founder, and no open request", () => {
    expect(g).toMatch(/length\(btrim\(COALESCE\(NEW\.note, ''\)\)\) < 10 THEN RAISE EXCEPTION 'a written reason \(at least 10 characters\) is required to enable dual approval'/);
    expect(g).toMatch(/\(r\.permissions ->> 'operating_funds_controller'\) = 'true'/);
    expect(g).toMatch(/AND NOT EXISTS \(SELECT 1 FROM public\.admin_users au2 JOIN public\.admin_roles r2 ON r2\.id = au2\.role_id WHERE au2\.user_id = au\.user_id AND au2\.is_active AND \(r2\.permissions ->> 'operating_funds_founder'\) = 'true'\)/);
    expect(g).toMatch(/IF v_second < 1 THEN RAISE EXCEPTION 'dual approval needs a formally appointed second officer/);
    expect(g).toMatch(/SELECT count\(\*\) INTO v_open FROM public\.operating_funding_requests WHERE status IN \('pending', 'approved'\)/);
    expect(g).toMatch(/IF v_open > 0 THEN RAISE EXCEPTION 'dual approval cannot be enabled while % funding request\(s\) are still open/);
  });
  it("the change is audited with its reason and the number of second officers", () => {
    expect(g).toMatch(/'operating_governance_changed'/);
    expect(g).toMatch(/jsonb_build_object\('mode', NEW\.mode, 'second_officers', v_second, 'database_login', session_user\)/);
  });
  it("the guard function is closed to every API role", () => {
    expect(CODE).toMatch(/REVOKE ALL ON FUNCTION public\.guard_operating_governance\(\) FROM PUBLIC, anon, authenticated, service_role;/);
    for (const h of ["operating_governance_mode()", "operating_active_key_holders(text)", "operating_is_sole_founder(uuid)"]) expect(CODE).toContain(`REVOKE ALL ON FUNCTION public.${h} FROM PUBLIC, anon, authenticated, service_role;`);
  });
});

describe("SOLE-FOUNDER mode: the single founder proposes, approves (with a written reason) and posts; nobody else can", () => {
  it("propose: needs the sole founder; records the mode the request was proposed under", () => {
    const p = flat(fn("propose_operating_funding"));
    expect(p).toMatch(/IF v_mode = 'sole_founder' THEN IF NOT public\.operating_is_sole_founder\(v_actor\) THEN RAISE EXCEPTION 'in sole-founder mode only the single authorised founder/);
    expect(p).toMatch(/INSERT INTO public\.operating_funding_requests \(amount, bank_reference, reason, initiated_by, idempotency_key, governance_mode\) VALUES \(.*, v_mode\)/);
    expect(p).toMatch(/'governance_mode', v_mode/);
  });
  it("approve (sole): founder slot only, the sole founder only, a written reason of at least 10 characters, and ONE approval makes the request approved", () => {
    const a = flat(fn("approve_operating_funding"));
    expect(a).toMatch(/IF v_mode = 'sole_founder' THEN .*IF p_slot <> 'founder' THEN RAISE EXCEPTION 'the controller approval is not used while sole-founder mode is in force'/);
    expect(a).toMatch(/IF NOT public\.operating_is_sole_founder\(v_approver\) THEN RAISE EXCEPTION 'in sole-founder mode only the single authorised founder/);
    expect(a).toMatch(/IF length\(v_reason\) < 10 THEN RAISE EXCEPTION 'a written reason \(at least 10 characters\) is required to approve funding in sole-founder mode'/);
    expect(a).toMatch(/UPDATE public\.operating_funding_requests SET founder_approved_by = v_approver, founder_approved_at = now\(\), status = 'approved' WHERE id = p_request_id/);
  });
  it("approve records WHO, WHEN and WHY immutably: the actor and time on the row, and an audit row with the reason, mode and proposer", () => {
    const a = flat(fn("approve_operating_funding"));
    expect(a).toMatch(/PERFORM public\.operating_funding_audit\('operating_funding_approved', p_request_id, v_approver, 'succeeded', COALESCE\(NULLIF\(v_reason, ''\), 'approved as ' \|\| p_slot\), jsonb_build_object\('slot', p_slot, 'status', r\.status, 'governance_mode', v_mode, 'proposer', r\.initiated_by\)\)/);
    expect(flat(fn("operating_funding_audit"))).toMatch(/INSERT INTO public\.audit_logs \(action, user_id, entity_type, entity_id, actor_type, actor_id, outcome, source, reason, after_state\)/);
  });
  it("post (sole): the sole founder only; needs status approved, the founder approval and NO controller approval; the approver must STILL be the sole founder", () => {
    const p = flat(fn("post_operating_funding"));
    expect(p).toMatch(/IF v_mode = 'sole_founder' THEN IF NOT public\.operating_is_sole_founder\(v_actor\) THEN RAISE EXCEPTION 'in sole-founder mode only the single authorised founder .* may post funding'/);
    expect(p).toMatch(/IF r\.status <> 'approved' OR r\.founder_approved_by IS NULL OR r\.controller_approved_by IS NOT NULL THEN RAISE EXCEPTION 'funding can be posted only after the founder approval/);
    expect(p).toMatch(/IF NOT public\.operating_is_sole_founder\(r\.founder_approved_by\) THEN RAISE EXCEPTION 'the approver is no longer the single authorised founder; the funding is not posted'/);
  });
  it("post stays idempotent and atomic in both modes: a posted request returns the same transaction; one transaction, one ledger credit, one audit row; metadata records the mode, approvers and poster", () => {
    const p = flat(fn("post_operating_funding"));
    expect(p).toMatch(/IF r\.status = 'posted' THEN RETURN jsonb_build_object\('transactionId', r\.posted_transaction_id, 'alreadyPosted', true\)/);
    expect(p).toMatch(/'operating-funding-' \|\| r\.id::text/);
    expect(p).toMatch(/SELECT \* INTO v_credit FROM public\.process_ledger_credit\(v_op, v_tx, r\.amount/);
    expect(p).toMatch(/'governanceMode', r\.governance_mode, 'founderApprovedBy', r\.founder_approved_by, 'controllerApprovedBy', r\.controller_approved_by, 'postedBy', v_actor/);
    expect(p).toMatch(/PERFORM public\.operating_funding_audit\('operating_funding_posted', r\.id, v_actor, 'succeeded', COALESCE\(NULLIF\(v_reason, ''\), 'posted to the operating account'\)/);
    expect(p).toMatch(/exactly one active operating account is required/);
    expect(p).toMatch(/FOR UPDATE/);
  });
});

describe("DUAL-APPROVAL mode: unchanged two-person rules, which the founder cannot bypass", () => {
  it("approve (dual): each slot needs its explicit key; the same person cannot give both; the proposer cannot be the controller; replays are refused", () => {
    const a = flat(fn("approve_operating_funding"));
    expect(a).toMatch(/ELSIF NOT public\.operating_funds_holds_key\(v_approver, v_key\) THEN RAISE EXCEPTION 'the approver does not hold the explicit % permission'/);
    expect(a).toMatch(/the same person cannot give both approvals/);
    expect(a).toMatch(/the person who proposed the funding cannot be the controller/);
    expect(a).toMatch(/the founder approval is already recorded/);
    expect(a).toMatch(/the controller approval is already recorded/);
  });
  it("post (dual): needs two DIFFERENT explicit approvals and both approvers must still hold their keys; the founder alone can never post", () => {
    const p = flat(fn("post_operating_funding"));
    expect(p).toMatch(/ELSE IF r\.status <> 'approved' OR r\.founder_approved_by IS NULL OR r\.controller_approved_by IS NULL OR r\.founder_approved_by = r\.controller_approved_by THEN RAISE EXCEPTION 'funding can be posted only after two different explicit approvals/);
    expect(p).toMatch(/NOT public\.operating_funds_holds_key\(r\.founder_approved_by, 'operating_funds_founder'\) OR NOT public\.operating_funds_holds_key\(r\.controller_approved_by, 'operating_funds_controller'\)/);
  });
  it("the request row enforces it independently of the functions: a dual-approval request cannot be approved or posted without BOTH approvals; a sole-founder request cannot carry a controller approval", () => {
    const g = flat(fn("guard_operating_funding_request"));
    expect(g).toMatch(/NEW\.status IN \('approved', 'posted'\) AND \(NEW\.founder_approved_by IS NULL OR \(NEW\.governance_mode = 'dual_approval' AND NEW\.controller_approved_by IS NULL\)\)/);
    expect(g).toMatch(/NEW\.governance_mode = 'sole_founder' AND NEW\.controller_approved_by IS NOT NULL THEN RAISE EXCEPTION 'a controller approval is not used by a sole-founder request'/);
    expect(CODE).toMatch(/CONSTRAINT operating_funding_two_different_approvers CHECK/);
    expect(CODE).toMatch(/CONSTRAINT operating_funding_controller_not_initiator CHECK/);
  });
  it("a request is judged by the mode it was proposed under: the mode is recorded, immutable, and a mismatch with the mode in force is refused", () => {
    expect(flat(CODE)).toMatch(/governance_mode text NOT NULL,/);
    expect(flat(CODE)).toMatch(/ALTER COLUMN governance_mode DROP DEFAULT/);
    expect(flat(CODE)).toMatch(/CHECK \(governance_mode IN \('sole_founder', 'dual_approval'\)\)/);
    expect(flat(fn("guard_operating_funding_request"))).toMatch(/NEW\.governance_mode IS DISTINCT FROM OLD\.governance_mode THEN RAISE EXCEPTION 'the facts of a funding request cannot be changed'/);
    expect(flat(fn("approve_operating_funding"))).toMatch(/IF r\.governance_mode <> v_mode THEN RAISE EXCEPTION 'the governance mode changed after this request was proposed; propose it again'/);
    expect(flat(fn("post_operating_funding"))).toMatch(/IF r\.governance_mode <> v_mode THEN RAISE EXCEPTION 'the governance mode changed after this request was proposed; it cannot be posted'/);
  });
  it("rows from the superseded design (which required two approvals) are labelled dual_approval when the column is added", () => {
    expect(flat(CODE)).toMatch(/ADD COLUMN IF NOT EXISTS governance_mode text NOT NULL DEFAULT 'dual_approval'/);
  });
});

describe("preserved: the controller role, protected-grant controls, identity rules and financial safeguards", () => {
  it("the controller permission, the Finance & Operations Controller designation and the protected-grant guard are all still present", () => {
    expect(CODE).toMatch(/CREATE OR REPLACE FUNCTION public\.guard_protected_funding_grants\(\)/);
    expect(CODE).toMatch(/CREATE TRIGGER trg_guard_funding_grants_roles BEFORE INSERT OR UPDATE ON public\.admin_roles/);
    expect(CODE).toMatch(/CREATE TRIGGER trg_guard_funding_grants_users BEFORE INSERT OR UPDATE ON public\.admin_users/);
    expect(CODE).toMatch(/'operating_funds_controller'/);
    const rbac = fs.readFileSync(path.join(ROOT, "backend", "src", "lib", "operatingFundsRbac.ts"), "utf8");
    expect(rbac).toMatch(/Finance & Operations Controller/);
    expect(rbac).toMatch(/FUNDING_CONTROLLER_KEY/);
  });
  it("identity still comes from the verified session (role authenticated, aal2); no funding function takes a person as an argument", () => {
    const actor = flat(fn("operating_actor"));
    expect(actor).toMatch(/request\.jwt\.claims/); expect(actor).toMatch(/<> 'authenticated'/); expect(actor).toMatch(/<> 'aal2'/);
    for (const f of ["propose_operating_funding", "approve_operating_funding", "post_operating_funding", "reject_operating_funding", "cancel_operating_funding"]) {
      const sig = CODE.match(new RegExp(`CREATE OR REPLACE FUNCTION public\\.${f}\\(([^)]*)\\)`))![1];
      expect(sig, f).not.toMatch(/p_actor|p_approver|p_initiator|p_user/);
      expect(fn(f), f).toMatch(/:= public\.operating_actor\(\)/);
    }
  });
  it("posting still goes through the immutable double-entry ledger function and never edits a balance directly", () => {
    const p = fn("post_operating_funding");
    expect(p).toMatch(/process_ledger_credit\(/);
    expect(p).not.toMatch(/UPDATE public\.accounts/i);
    expect(p).not.toMatch(/UPDATE\s+accounts/i);
  });
  it("the new objects are rolled back with the rest, in an order that works (triggers, then functions, then tables)", () => {
    const d = flat(DOWN);
    for (const x of ["DROP TRIGGER IF EXISTS trg_operating_governance_update ON public.operating_governance", "DROP FUNCTION IF EXISTS public.guard_operating_governance()", "DROP FUNCTION IF EXISTS public.operating_is_sole_founder(uuid)",
                     "DROP FUNCTION IF EXISTS public.operating_active_key_holders(text)", "DROP FUNCTION IF EXISTS public.operating_governance_mode()", "DROP TABLE IF EXISTS public.operating_governance",
                     "DROP FUNCTION IF EXISTS public.approve_operating_funding(uuid, text, text)", "DROP FUNCTION IF EXISTS public.post_operating_funding(uuid, text)"]) expect(d, x).toContain(x);
    expect(d.indexOf("DROP TRIGGER IF EXISTS trg_operating_governance_update")).toBeLessThan(d.indexOf("DROP FUNCTION IF EXISTS public.guard_operating_governance()"));
    expect(d.indexOf("DROP FUNCTION IF EXISTS public.guard_operating_governance()")).toBeLessThan(d.indexOf("DROP TABLE IF EXISTS public.operating_governance"));
    expect(d.indexOf("DROP TABLE IF EXISTS public.operating_funding_requests")).toBeLessThan(d.indexOf("DROP FUNCTION IF EXISTS public.guard_operating_governance()"));
  });
});

describe("the switch and a funding action are strictly ordered by a row lock on the governance row (text analysis: it does NOT show PostgreSQL behaviour)", () => {
  it("operating_governance_mode_locked reads the mode with FOR SHARE, is VOLATILE, fails closed on a missing row, and is closed to every API role", () => {
    const l = flat(fn("operating_governance_mode_locked"));
    expect(l).toMatch(/SELECT g\.mode INTO v_mode FROM public\.operating_governance g WHERE g\.id FOR SHARE/);
    expect(l).toMatch(/RETURN COALESCE\(v_mode, 'dual_approval'\)/);
    expect(flat(CODE)).toMatch(/operating_governance_mode_locked\(\) RETURNS text LANGUAGE plpgsql VOLATILE SECURITY DEFINER/);
    expect(CODE).toContain("REVOKE ALL ON FUNCTION public.operating_governance_mode_locked() FROM PUBLIC, anon, authenticated, service_role;");
    expect(CODE).not.toMatch(/GRANT\s+EXECUTE\s+ON\s+FUNCTION\s+public\.operating_governance_mode_locked/i);
  });
  it("propose, approve and post read the mode ONLY through the locking reader, and as their first database access (before any request, account or ledger row is touched)", () => {
    for (const f of ["propose_operating_funding", "approve_operating_funding", "post_operating_funding"]) {
      const b = flat(fn(f));
      expect(b, f).toMatch(/v_mode text := public\.operating_governance_mode_locked\(\)/);
      expect(b, f).not.toMatch(/operating_governance_mode\(\)/);                                                 // the unlocked reader is not used on the funding path
      const lockAt = b.indexOf("operating_governance_mode_locked");
      for (const later of ["FROM public.operating_funding_requests", "INSERT INTO", "FOR UPDATE", "process_ledger_credit"]) { const i = b.indexOf(later); if (i > -1) expect(lockAt, `${f}: lock before ${later}`).toBeLessThan(i); }
    }
  });
  it("the switch takes the exclusive lock on the governance row before it reads the open-request count or the second-officer count, and after its refusals of a downgrade", () => {
    const g = flat(fn("guard_operating_governance"));
    const lock = g.indexOf("PERFORM 1 FROM public.operating_governance WHERE id FOR UPDATE");
    expect(lock).toBeGreaterThan(-1);
    expect(lock).toBeGreaterThan(g.indexOf("OLD.mode = 'dual_approval'"));
    expect(lock).toBeLessThan(g.indexOf("INTO v_second"));
    expect(lock).toBeLessThan(g.indexOf("INTO v_open"));
  });
  it("the lock order is governance row first, then the request row, then account rows; the switch reads other tables without locking them (no lock cycle)", () => {
    const g = flat(fn("guard_operating_governance"));
    expect(g.match(/FOR UPDATE|FOR SHARE/g)?.length).toBe(1);                                                    // the only lock the switch takes is on the governance row
    const p = flat(fn("post_operating_funding"));
    expect(p.indexOf("operating_governance_mode_locked")).toBeLessThan(p.indexOf("FROM public.operating_funding_requests WHERE id = p_request_id FOR UPDATE"));
    expect(p.indexOf("FROM public.operating_funding_requests WHERE id = p_request_id FOR UPDATE")).toBeLessThan(p.indexOf("process_ledger_credit"));
    expect(fn("operating_actor")).not.toMatch(/FOR UPDATE|FOR SHARE/);                                            // resolving the actor takes no lock that could precede the governance row
  });
  it("the switch audit records the DATABASE LOGIN (session_user), and the file states that this identifies a login, not necessarily one human", () => {
    expect(flat(fn("guard_operating_governance"))).toMatch(/jsonb_build_object\('mode', NEW\.mode, 'second_officers', v_second, 'database_login', session_user\)/);
    expect(flat(SQL)).toMatch(/identifies a login, not necessarily one human/);
    expect(flat(SQL)).toMatch(/not a signed-in staff identity/);
  });
  it("NO funding cap was introduced: amount limits remain an unresolved risk pending founder review (the only amount rule is amount > 0)", () => {
    expect(flat(CODE)).toMatch(/amount bigint NOT NULL CHECK \(amount > 0\)/);
    for (const f of ["propose_operating_funding", "approve_operating_funding", "post_operating_funding"]) expect(fn(f), f).not.toMatch(/\b(daily|per_request|max_amount|amount_cap|funding_cap)\b/i);
    expect(CODE).not.toMatch(/\b(daily_funding|max_funding|funding_cap|per_request_limit)\b/i);
  });
  it("the rollback drops the locking reader after the functions that use it and before the governance table", () => {
    const d = flat(DOWN);
    const at = d.indexOf("DROP FUNCTION IF EXISTS public.operating_governance_mode_locked()");
    expect(at).toBeGreaterThan(-1);
    expect(at).toBeGreaterThan(d.indexOf("DROP FUNCTION IF EXISTS public.post_operating_funding(uuid, text)"));
    expect(at).toBeGreaterThan(d.indexOf("DROP FUNCTION IF EXISTS public.approve_operating_funding(uuid, text, text)"));
    expect(at).toBeGreaterThan(d.indexOf("DROP FUNCTION IF EXISTS public.propose_operating_funding(bigint, text, text, text)"));
    expect(at).toBeLessThan(d.indexOf("DROP TABLE IF EXISTS public.operating_governance"));
  });
});

describe("the admin route forwards the written reason and does not out-restrict the database", () => {
  it("approve and post pass an optional reason (null when absent) and still pass no identity", () => {
    expect(ROUTE).toMatch(/rpcAsCaller\(req, "approve_operating_funding", \{ p_request_id: req\.params\.id, p_slot: slot, p_reason: /);
    expect(ROUTE).toMatch(/rpcAsCaller\(req, "post_operating_funding", \{ p_request_id: req\.params\.id, p_reason: /);
    expect(ROUTE).not.toMatch(/p_actor|p_approver|p_initiator|req\.userId/);
  });
  it("propose, post and cancel accept the founder permission OR manage_operating_funds at the route (the database applies the mode)", () => {
    expect(ROUTE).toMatch(/const canOperate = \(role: Role\) => holdsExplicit\(role, FUNDING_MANAGE_KEY\) \|\| holdsExplicit\(role, FUNDING_FOUNDER_KEY\)/);
    expect((ROUTE.match(/!canOperate\(req\.adminRole\)/g) ?? []).length).toBe(3);
  });
});
