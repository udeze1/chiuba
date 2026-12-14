import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { RESPONSIBILITIES, activeHolders, controlOperability, canApprove, accountableOwner, type AssignmentEntry, type ResponsibilityKey } from "../../src/lib/responsibilityRoles";

// W39 (founder instruction, 14 December 2026): ownership and independent approval as an ABSTRACTION. The founder is the current accountable owner; later people are added by assignment; separation of duty is never weakened for a solo team.
// PURE module, tested with placeholder ids only (no real person is named anywhere). Evidence class: simulated test. Not yet wired into any route: the existing permissions still decide access.
const e = (responsibility: ResponsibilityKey, personId: string, action: "assigned" | "revoked", at: string, recordedBy = "founder-id"): AssignmentEntry => ({ responsibility, personId, action, at, recordedBy, reason: "recorded for the test" });
const T = (n: number) => new Date(Date.UTC(2026, 11, n)).toISOString();

describe("derived holders from an append-only history", () => {
  it("assigned persons hold; a revoke removes them immediately; a later assign restores them", () => {
    const h = [e("alert_owner", "p1", "assigned", T(1)), e("alert_owner", "p2", "assigned", T(2)), e("alert_owner", "p1", "revoked", T(3))];
    expect(activeHolders(h, "alert_owner", T(2))).toEqual(["p1", "p2"]); expect(activeHolders(h, "alert_owner", T(3))).toEqual(["p2"]);
    expect(activeHolders([...h, e("alert_owner", "p1", "assigned", T(4))], "alert_owner", T(5))).toEqual(["p1", "p2"]);
  });
  it("history is read as of the moment asked, other responsibilities are separate, and future entries do not count yet", () => {
    const h = [e("alert_owner", "p1", "assigned", T(10)), e("aml_compliance_owner", "p2", "assigned", T(1))];
    expect(activeHolders(h, "alert_owner", T(9))).toEqual([]); expect(activeHolders(h, "aml_compliance_owner", T(9))).toEqual(["p2"]);
  });
  it("malformed entries are ignored, never trusted (unparseable time, empty person, unknown responsibility)", () => {
    const h = [e("alert_owner", "", "assigned", T(1)), e("alert_owner", "p1", "assigned", "not a date"), { ...e("alert_owner", "p2", "assigned", T(1)), responsibility: "nope" as ResponsibilityKey }];
    expect(activeHolders(h, "alert_owner", T(5))).toEqual([]); expect(activeHolders(h, "alert_owner", "bad")).toEqual([]);
  });
  it("same-instant entries apply in recorded order (assign then revoke leaves nobody)", () => {
    expect(activeHolders([e("alert_owner", "p1", "assigned", T(1)), e("alert_owner", "p1", "revoked", T(1))], "alert_owner", T(2))).toEqual([]);
  });
});

describe("the interim solo founder: owner responsibilities may be solo, independent controls may not", () => {
  const solo = (r: ResponsibilityKey) => [e(r, "founder-id", "assigned", T(1))];
  it("the founder may be the interim accountable owner of the owner responsibilities", () => {
    for (const r of ["aml_compliance_owner", "alert_owner", "data_protection_officer"] as const) expect(accountableOwner(solo(r), r, T(2))).toEqual({ holders: ["founder-id"], soloInterim: true });
  });
  it("no owner is invented: with nobody assigned there is no holder, and non-owner responsibilities have no accountable-owner answer", () => {
    expect(accountableOwner([], "alert_owner", T(2))).toEqual({ holders: [], soloInterim: false }); expect(accountableOwner(solo("sanctions_release"), "sanctions_release", T(2))).toBeNull();
  });
  it.each(["recovery_reviewer", "confirmed_outflow_return", "sanctions_release", "frozen_debit_approval", "erasure_approval"] as const)("%s cannot operate with the founder alone: it stays INACTIVE", (r) => {
    expect(controlOperability(solo(r), r, T(2))).toMatchObject({ operable: false, reason: "INSUFFICIENT_DISTINCT_HOLDERS", needed: 2 });
    expect(canApprove({ responsibility: r, requesterId: "founder-id", approverId: "founder-id", history: solo(r), at: T(2) }).allowed).toBe(false);
  });
  it("a solo holder is never both requester and approver, even when the control would otherwise be listed as satisfied by a duplicate assignment", () => {
    const dup = [e("sanctions_release", "founder-id", "assigned", T(1)), e("sanctions_release", "founder-id", "assigned", T(2))];
    expect(controlOperability(dup, "sanctions_release", T(3)).operable).toBe(false); expect(canApprove({ responsibility: "sanctions_release", requesterId: "founder-id", approverId: "founder-id", history: dup, at: T(3) }).allowed).toBe(false);
  });
  it("nobody assigned at all is reported as NO_HOLDER", () => { expect(controlOperability([], "sanctions_release", T(2))).toMatchObject({ operable: false, reason: "NO_HOLDER" }); });
});

describe("adding a second person later needs only an assignment, and separation of duty then holds", () => {
  const two = (r: ResponsibilityKey) => [e(r, "p-a", "assigned", T(1)), e(r, "p-b", "assigned", T(2))];
  it("with two distinct holders the control operates; a different approver is allowed, the requester is not", () => {
    const r = "confirmed_outflow_return"; expect(controlOperability(two(r), r, T(3))).toMatchObject({ operable: true, reason: "OK" });
    expect(canApprove({ responsibility: r, requesterId: "p-a", approverId: "p-b", history: two(r), at: T(3) })).toEqual({ allowed: true, reason: "OK" });
    expect(canApprove({ responsibility: r, requesterId: "p-a", approverId: "p-a", history: two(r), at: T(3) })).toEqual({ allowed: false, reason: "SELF_APPROVAL" });
  });
  it("an approver who is not assigned is refused, and a revoked approver stops counting at once (the control goes inactive again)", () => {
    const r = "sanctions_release"; expect(canApprove({ responsibility: r, requesterId: "p-a", approverId: "stranger", history: two(r), at: T(3) }).reason).toBe("APPROVER_NOT_ASSIGNED");
    const revoked = [...two(r), e(r, "p-b", "revoked", T(4))]; expect(controlOperability(revoked, r, T(5)).operable).toBe(false);
    expect(canApprove({ responsibility: r, requesterId: "p-a", approverId: "p-b", history: revoked, at: T(5) }).allowed).toBe(false);
  });
  it("recovery review needs the requester to be an assigned reviewer too, and an owner role is not an approval role", () => {
    const r = "recovery_reviewer"; expect(canApprove({ responsibility: r, requesterId: "outsider", approverId: "p-b", history: two(r), at: T(3) }).reason).toBe("REQUESTER_NOT_ASSIGNED");
    expect(canApprove({ responsibility: "alert_owner", requesterId: "a", approverId: "b", history: [], at: T(3) }).reason).toBe("NOT_AN_APPROVAL_RESPONSIBILITY");
    expect(canApprove({ responsibility: "sanctions_release", requesterId: "", approverId: "b", history: two("sanctions_release"), at: T(3) }).reason).toBe("MISSING_PERSON");
  });
});

describe("catalog hygiene", () => {
  it("names no person, every independent control needs at least two holders and independence, and the return permission matches the existing key", () => {
    for (const [k, d] of Object.entries(RESPONSIBILITIES)) { expect(JSON.stringify(d), k).not.toMatch(/@|\+234|founder-id/); if (d.approverIndependentOfRequester) expect(d.minimumDistinctHolders, k).toBeGreaterThanOrEqual(2); if (d.kind === "owner") expect(d.soloInterimAllowed, k).toBe(true); else expect(d.soloInterimAllowed, k).toBe(false); }
    expect((RESPONSIBILITIES.confirmed_outflow_return as { permission?: string }).permission).toBe("reconcile_confirmed_outflow");
    expect(fs.readFileSync(path.resolve(__dirname, "../../src/lib/confirmedOutflowReturn.ts"), "utf8")).toContain('reconcile: "reconcile_confirmed_outflow"');
  });
  it("is not wired into any route yet (it grants nothing by itself)", () => {
    const routes = path.resolve(__dirname, "../../src/routes"); for (const f of fs.readdirSync(routes)) expect(fs.readFileSync(path.join(routes, f), "utf8"), f).not.toContain("responsibilityRoles");
  });
});

// W52 (D-W45-1): the STR filing-approval role is DEFINED and INACTIVE. Placeholder ids only; no person exists or is named.
describe("STR filing approval: defined, inactive, never satisfied by the founder alone", () => {
  const FOUNDER = "founder-placeholder"; const SECOND = "second-person-placeholder"; const REVIEWER = "reviewer-placeholder";
  it("is an independent approval role needing two distinct holders, with no solo interim and no new permission key", () => {
    const d = RESPONSIBILITIES.str_filing_approval as { kind: string; soloInterimAllowed: boolean; minimumDistinctHolders: number; approverIndependentOfRequester: boolean; permission?: string };
    expect(d).toMatchObject({ kind: "approver", soloInterimAllowed: false, minimumDistinctHolders: 2, approverIndependentOfRequester: true }); expect(d.permission).toBeUndefined();
  });
  it("with nobody, or with only the founder, it is INACTIVE and nothing can be approved", () => {
    expect(controlOperability([], "str_filing_approval", T(5))).toMatchObject({ operable: false, reason: "NO_HOLDER" });
    const solo = [e("str_filing_approval", FOUNDER, "assigned", T(1))]; expect(controlOperability(solo, "str_filing_approval", T(5))).toMatchObject({ operable: false, reason: "INSUFFICIENT_DISTINCT_HOLDERS" });
    expect(canApprove({ responsibility: "str_filing_approval", requesterId: FOUNDER, approverId: FOUNDER, history: solo, at: T(5) })).toMatchObject({ allowed: false });
    expect(canApprove({ responsibility: "str_filing_approval", requesterId: REVIEWER, approverId: FOUNDER, history: solo, at: T(5) })).toMatchObject({ allowed: false, reason: "CONTROL_NOT_OPERABLE" });
  });
  it("duplicate assignment of the founder does not count as a second person", () => {
    const dup = [e("str_filing_approval", FOUNDER, "assigned", T(1)), e("str_filing_approval", FOUNDER, "assigned", T(2))]; expect(controlOperability(dup, "str_filing_approval", T(5)).operable).toBe(false);
  });
  it("only a genuinely separate second holder activates it, the reviewer is never the approver, and a revoke deactivates it again", () => {
    const two = [e("str_filing_approval", FOUNDER, "assigned", T(1)), e("str_filing_approval", SECOND, "assigned", T(2))];
    expect(canApprove({ responsibility: "str_filing_approval", requesterId: REVIEWER, approverId: SECOND, history: two, at: T(5) })).toMatchObject({ allowed: true });
    expect(canApprove({ responsibility: "str_filing_approval", requesterId: SECOND, approverId: SECOND, history: two, at: T(5) })).toMatchObject({ allowed: false, reason: "SELF_APPROVAL" });
    expect(controlOperability([...two, e("str_filing_approval", SECOND, "revoked", T(3))], "str_filing_approval", T(5)).operable).toBe(false);
  });
  it("review and filing stay separate: the existing mark-submitted route still needs review_str only and does not reference the new role", () => {
    const admin = fs.readFileSync(path.resolve(__dirname, "../../src/routes/admin.ts"), "utf8"); expect(admin).not.toContain("str_filing_approval"); expect(admin).not.toContain("approve_str_filing");
    const i = admin.indexOf('router.post("/str-reports/:reportId/mark-submitted"'); expect(admin.slice(i, i + 400)).toContain('hasPermission(req.adminRole, "review_str")');
  });
});
