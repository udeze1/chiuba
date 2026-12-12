# CHiUBA: Fraud and AML Security Verification and Release Integration Review

3 December 2026. **Review and planning only.** No code, test, migration or configuration was changed; temporary probe files were removed and the integration worktree hash was identical before and after. Nothing was integrated, committed, applied or deployed. **Phase 3 remains OPEN; no finding is closed.** Baseline reviewed: `chiuba-integration` (ebb2a78 plus uncommitted work).

## 1. Executive summary

| Item | Verdict on available evidence |
|---|---|
| FG-34 | The direct paths (enrolment, onboarding set-PIN, reset without proof) are closed. **The recovery review that replaces them is not safe to operate as built** (new FG-38) |
| FG-36 | Closed for an attacker using **their own** phone. **Not prevented for someone holding a phone on which the customer's PIN was proven before, who can receive the code** (new FG-37) |
| FG-33 | Guards hold. One inconsistency: password sign-in can claim a late first binding without a fresh code |
| FAD-02 | Application protection is not enough; my migration proposal had four gaps, now reproduced, with tested amendments |
| Tests | All 262 isolated test files run: 8 tests fail in 5 files; each traced to causes that predate the priority fixes |
| Release | The main app cannot run against the new server; more than the two screens differ |

**Correction:** the last summary called one failing test's cause "a group-savings role seed file". It is the **frozen-debit administrator role seed**. It also reported two failures; running the rest of the suite found six more tests failing in three further files.

New findings: **FG-37** and **FG-38**. All earlier findings remain on the matrix in the priority and readiness report.

## 2. FG-34: legacy Login PIN protection

| Question | Result | Evidence |
|---|---|---|
| Qualifying state | `profiles.pin_set` true with no `account_pins` row. Current onboarding writes the PIN record first, so it cannot create this state. No code or migration deletes PIN records | VERIFIED (code) |
| Every writer of a Login PIN | set-PIN, enrol, change (needs current), upgrade (needs current), reset. No other | VERIFIED (code search) |
| Enrol without proof | Refused; opens recovery case | VERIFIED (isolated, real device guards) |
| Onboarding bypass | set-PIN refuses when `pin_set` and no record | VERIFIED (isolated) |
| Phone control alone | Not sufficient on these routes | VERIFIED (isolated) |
| Safe recovery for genuine customers | **No, see FG-38** | VERIFIED (probe and code) |
| Number of affected accounts | **NOT VERIFIED** (hosted read not authorised) | |

### FG-38: the recovery review can be captured and cannot be honestly completed
- **First come holds the case (reproduced).** One open case per account and kind. When someone else opened it first, the genuine customer was told "pending"; after approval the customer's phone got `RECOVERY_NOT_USABLE` and the first requester's phone succeeded. The database function confirms the rule (`open_account_recovery_case`).
- **The reviewer cannot tell requests apart.** The list shows opening time, a masked number and flags, **no device information**.
- **Required attestations may be impossible.** Approval requires "I compared the caller (photo / video) with the photo on file". Whether any photo is available was not found; liveness is a mock. NOT VERIFIED.
- **Interim operator rule (recommended, no code):** approve no recovery case unless the identity comparison can really be done and the customer confirms the time of their own request through an independent contact; otherwise leave it pending.
- **Narrow correction (not built):** show the requesting device and its activation time; flag requests from more than one device; let a newer request supersede (needs a database function change, so a separate migration proposal).
Severity **Critical** wherever approvals are given.

## 3. FG-33: first-device binding

| Question | Result |
|---|---|
| Onboarding binds | set-PIN refuses an unbound phone; app binds first. VERIFIED (isolated). Device: NOT VERIFIED |
| Failed binding leaves financial access? | No: both guards refuse. VERIFIED |
| Never-bound and removed devices | Refused. VERIFIED |
| Replacement device | Contributions allowed; external and internal transfers capped. VERIFIED (isolated; live trigger not re-run) |
| Recovery for legitimate customers | Code sign-in binds; PIN problems go to recovery (FG-38) |
| Late first binding at `/auth/device/bind` | Needs a code accepted on this session. VERIFIED |
| Late first binding through `/auth/login` (password) | **Binds without a fresh code** (`bindDeviceOnSessionIssue`, never-bound becomes `first`). Needs the legacy password, which is a knowledge factor; inconsistent with the stated rule. VERIFIED by reading; not probed. Correction: apply the same refusal there |
| Real SMS | Late binding and new phones depend on it. NOT VERIFIED |

| Action | Bound device needed | Also |
|---|---|---|
| Withdraw, transfer, airtime, data, bill, scheduled airtime creation | yes | per-payment approval |
| Contribute, Emergency Fund repay, mock deposit | yes | Login PIN, signature |
| PIN verify, enrol, change, reset, Transaction PIN, phone change | yes | |
| Group create, join, accept, approve, activate, leave, dissolve, renew, transfer leadership, migration confirm | **no** (FG-35) | business rules |
| Scheduled airtime execution, automatic payouts | system | rules |

Device binding does not prove ownership.

## 4. FG-36: code-only reset after a second sign-in

Probes against the real guards, signatures, PIN routes (database simulated):

| Sequence | Result |
|---|---|
| Attacker's own phone: three code sign-ins, 18 attempts across reset, enrol, change, upgrade, Transaction PIN create and reset | **None succeeded**; Login PIN unchanged; no Transaction PIN created |
| Other writers of "PIN proven on this device" | Only successful PIN verify, set, change, upgrade, reset or enrol write it; binding only attaches a device to the caller's own session and does not mark a PIN proven |
| **Same phone as the customer** (held by someone who can receive the code, for example a stolen phone with its SIM) | **Login PIN reset succeeded, then Transaction PIN reset succeeded.** No first-day cap, because the phone is not new |
| **Old phone of the customer, bound again** by someone else: first code goes to review, a second code | **Reset succeeded**: past proof never expires |

So the exact sequence in your instruction, on the same phone, is **not prevented**. That follows from the earlier approved behaviour that a customer's own phone may self-reset; the rule cannot tell the owner from a person holding the phone.

### FG-37: possession of a proven phone plus the code replaces both PINs
Severity **High to Critical** (phone theft with the SIM inside). Options:

| Option | Effect | Cost | Needs |
|---|---|---|---|
| a. Count only proofs made **after the device's current activation** | closes the old-phone case | none for normal users | narrow change; your approval |
| b. After any code-only PIN reset, apply the existing 24-hour outflow limit and notify | limits and delays theft loss; owner has time to react | legitimate resetters limited for a day | new use of the cap: your approval |
| c. Send every reset to review | closes both | heavy queue; review itself is weak (FG-38) | not recommended now |
| d. Require another proof (live face match) | strongest | provider not live | blocked |

Recommended: **a and b**.

## 5. Trusted-phone rule: analysis and decision requested

1. **Implemented as described?** Almost. The code allows a code-only reset only if (i) the bound device was not activated by this same sign-in (2-minute tolerance) **and** (ii) some session of this customer has ever proven the Login PIN on that device. "Ever" includes earlier ownership periods.
2. **Addresses FG-36 fully?** No: see FG-37.
3. **Legitimate lockouts:** a phone on which the PIN was never proven on the server (older bindings; after a lost-number change, which clears proofs) goes to review. A new or replacement phone goes to review, as before.
4. **Lost original phone:** sign in on the new phone with a code, enter the **existing PIN** (works normally). Only a customer who has also forgotten the PIN needs review.
5. **Review necessary?** Yes for forgotten-PIN on a new phone; it must be repaired (FG-38) before it is relied on.
6. **Consistent enforcement?** Both PIN resets use one function. Onboarding writes a device-tied proof. Password sign-in is the inconsistency (section 3).

**Policy proposed for your decision (NOT recorded as approved):**
> A phone code alone may reset a PIN only on a phone where this customer's Login PIN has been successfully proven since that phone was last activated, and which was not activated by that same sign-in. After such a reset, the 24-hour outward-money limit applies and the customer is told. Every other forgotten-PIN case goes to a reviewed recovery that names the requesting device.

Consequences: someone holding your unlocked phone and SIM can still reset, but money leaving is limited for 24 hours; genuine customers who reset are limited for a day; more cases reach review.

## 6. The failing tests

| Test file (failures) | Error | Cause | Predates the priority fixes? | Kind | Narrowest safe correction (not made) |
|---|---|---|---|---|---|
| `security/r01-release-exclusions` (1) | the A5 frozen-debit role-seed file exists | The test arrived with the R-01 candidate (`c0fc518`, 24 Nov), where the file is absent. Integration commit `6c575f0` (30 Nov) added the file as a fixture; `frozen-debit-authority` isolated and live tests read it. Also noted as a baseline failure in KYC Stage 1 | **Yes** (committed) | release-composition conflict, not a runtime defect: the seed is in `proposed/`, unapplied, and assigns nobody | decide whether the release excludes A5. If yes, move the seed to a test fixture folder and repoint the two tests; keep the guard |
| `launch/trigger-register` (1) | `CONSENT_WITHDRAWAL_ENABLED` missing from `ACTIVATION_SWITCHES` | uncommitted KYC route `routes/consentRights.ts`, byte-identical to the 2 December archive | **Yes** | **genuine defect**: the production boot gate would not refuse an unapproved activation of this counsel-blocked route | add the switch to the list in `productionReadinessGate.ts` and to the launch trigger register |
| `reliability/floating-check` (1) | floating promise at `src/index.ts:1479` | KYC live-history start-up check; file identical to 2 December | **Yes** | **genuine code defect** (a rejected import or probe is unhandled) | add a `.catch` that logs and stops start-up |
| `devEdition/boot-isolation` (3) | server exits with "requires KYC_PROVIDER_HISTORY=durable" before reaching the refusal under test | newer KYC check in `lib/env.ts` (identical to 2 December); test fixture committed earlier | **Yes** | **stale test fixture** | add `KYC_PROVIDER_HISTORY: "durable"` to the fixture |
| `audit/audit-unit` (2) | best-effort audit failure record not found as expected | older test against the restricted audit wrapper; recorded as two baseline failures in KYC Stage 8 | **Yes** | **stale test**; correction already approved (RL-10), not made | make the RL-10 reviewed correction |

Indirect regression from the security changes: none found. None of the files involved was edited today; the source files named are identical to their 2 December copies or unmodified; the changes add no environment variable and no un-awaited call.

## 7. Test coverage and limitations

| Batch (isolated) | Files | Passed | Failed | Other |
|---|---|---|---|---|
| auth (re-run today) | 28 | 687 | 0 | |
| security and guard | 56 (1 skipped) | 1,053 | 1 | 17 to-do |
| group savings | 30 | 537 | 0 | |
| all other folders | 148 | 2,355 | 7 | 6 expected failures |
| **Total** | **262** | **4,632** | **8** | |

The batches ran at different points on 3 December, after the source changes; no source file changed between them.
- **Simulated:** every test above (in-memory database or PGlite; mock providers).
- **Temporary probes** (removed): 4 PIN sequences, 4 database-proposal limits, 2 amendment tests.
- **Live-database tests:** 141 files, **none run**; 22 reference affected routes and may now need to bind a device first.
- **Physical device:** **none**.
- **Gaps:** the new report review and submit conditions have no dedicated test; password-sign-in binding not probed; the app screens have only a type check.

## 8. FAD-02: database protection assessment

| Question | Result |
|---|---|
| Objects | new `aml_case_events`; new functions and triggers; triggers on `aml_cases`. `str_reports`, `fraud_flags`, `risk_signals` **not** covered |
| Is application protection enough? | **No.** The schema baseline grants the service role update, delete and truncate on `aml_cases`; any other server code or console access bypasses the routes. (Development was found in Phase 1 to block delete and truncate.) |
| Gaps in my proposal (reproduced) | P-E new cases get no history entry; P-F status and assignee can be changed directly with no history; P-G a case with empty status passes the guard; P-H added metadata is not recorded |
| Atomic status and history | only through the function, which routes do not call yet |
| View audit | recorded: AML case list, report list and detail. **Not** recorded: customer overview that includes cases (`routes/adminOps.ts` about line 298), fraud-flag views, AI evidence reads |
| Permissions | `manage_aml_cases`, `review_str`; one wildcard holder in practice |
| Existing data | no transformation; one starting marker per existing case |
| Other workflows | case creation unaffected; current resolve route stays valid; anything that deletes or rewrites cases would fail (no live test found doing so) |
| Limit | the database owner can still disable triggers; this is protection against application and service access, not against the owner |

## 9. Proposed migration and rollback (not applied)

**M1** = the existing `20261204100000_aml_case_evidence.sql` **plus these amendments folded in before first use** (tested in PGlite: 2 of 2):

```sql
BEGIN;
ALTER TABLE public.aml_case_events DROP CONSTRAINT aml_case_events_event_type_check;
ALTER TABLE public.aml_case_events ADD CONSTRAINT aml_case_events_event_type_check CHECK (event_type IN ('history_started','opened','assigned','resolution','note','evidence_added'));
CREATE FUNCTION public.aml_cases_record_changes() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO public.aml_case_events (case_id, event_type, to_status, reason, payload) VALUES (NEW.id, 'opened', NEW.case_status, 'Case opened', jsonb_build_object('metadata', NEW.metadata, 'reason', NEW.reason));
  ELSIF NEW.metadata IS DISTINCT FROM OLD.metadata THEN
    INSERT INTO public.aml_case_events (case_id, event_type, from_status, to_status, reason, payload) VALUES (NEW.id, 'evidence_added', OLD.case_status, NEW.case_status, 'Case metadata added to', jsonb_build_object('before', OLD.metadata, 'after', NEW.metadata));
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER trg_aml_cases_record_changes AFTER INSERT OR UPDATE ON public.aml_cases FOR EACH ROW EXECUTE FUNCTION public.aml_cases_record_changes();
CREATE OR REPLACE FUNCTION public.aml_case_transition(p_case_id uuid, p_expected_status text, p_new_status text, p_actor uuid, p_reason text, p_assign_to uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE c public.aml_cases%ROWTYPE; v_type text; v_event uuid;
BEGIN
  IF p_actor IS NULL OR p_reason IS NULL OR length(btrim(p_reason)) = 0 THEN RETURN jsonb_build_object('outcome', 'actor_and_reason_required'); END IF;
  SELECT * INTO c FROM public.aml_cases WHERE id = p_case_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome', 'not_found'); END IF;
  IF c.case_status IS NULL OR p_expected_status IS NULL OR c.case_status <> p_expected_status THEN RETURN jsonb_build_object('outcome', 'stale', 'status', c.case_status); END IF;
  IF c.case_status NOT IN ('open', 'investigating', 'escalated') THEN RETURN jsonb_build_object('outcome', 'already_decided', 'status', c.case_status); END IF;
  IF p_new_status IS NULL OR p_new_status NOT IN ('investigating', 'escalated', 'cleared', 'closed') THEN RETURN jsonb_build_object('outcome', 'invalid_status'); END IF;
  v_type := CASE WHEN p_assign_to IS NOT NULL THEN 'assigned' ELSE 'resolution' END;
  IF v_type = 'resolution' AND p_new_status = c.case_status THEN RETURN jsonb_build_object('outcome', 'no_change'); END IF;
  UPDATE public.aml_cases SET case_status = p_new_status, assigned_to = COALESCE(p_assign_to, assigned_to), updated_at = now() WHERE id = c.id;
  INSERT INTO public.aml_case_events (case_id, event_type, actor_id, from_status, to_status, reason, payload)
  VALUES (c.id, v_type, p_actor, c.case_status, p_new_status, p_reason, CASE WHEN p_assign_to IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('assigned_to', p_assign_to) END) RETURNING id INTO v_event;
  RETURN jsonb_build_object('outcome', 'recorded', 'event_id', v_event, 'status', p_new_status);
END $$;
REVOKE ALL ON FUNCTION public.aml_cases_record_changes() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.aml_case_transition(uuid, text, text, uuid, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.aml_case_transition(uuid, text, text, uuid, text, uuid) TO service_role;
COMMIT;
```

**M2**, only after the routes call `aml_case_transition()`:
```sql
BEGIN;
-- install only AFTER the application calls aml_case_transition()
REVOKE UPDATE, DELETE, TRUNCATE ON public.aml_cases FROM service_role;
GRANT UPDATE (metadata, priority, linked_risk_score, updated_at) ON public.aml_cases TO service_role;
COMMIT;
```

**Rollback.** M2: grant the privileges back (no data effect). M1: the existing down file, extended to drop `trg_aml_cases_record_changes` and its function; it keeps refusing once decisions are recorded (and, with the amendment, once cases are opened): after that, correct forward. The down file's condition should treat `history_started` as the only discardable marker.

**Test plan:** existing 17 database tests; the 2 amendment tests made permanent; each probe P-E to P-H turned into a refusal or record; route tests calling the function, including injected failure and concurrent decision; view-audit tests for the unrecorded views; the same checks on a disposable restore before any hosted apply; read-only catalog verification after.

**Backup and restoration evidence required before authorisation:** a new single encrypted `pg_dump -Fc` of Chiuba-dev with checksum, per the runbook gate; decrypt-to-hash match; table inventory; schema restore into a disposable local database with the migration applied and rolled back there; counts of cases and existing triggers recorded read-only; register entry. The retention rule keeps three local backups, so a new one needs your decision on which older one to remove.

## 10. Main app versus integration: file-level manifest

Method: line-ending-neutral comparison of both trees against their common base `396f25e`. App `src`: 158 same, 20 differ. Backend `src`: 258 same, 61 differ.

### 10.1 Needed for FG-33, FG-34, FG-36

| File | Main | Integration | Difference | Depends on | Flows | Tests after integration | Conflicts |
|---|---|---|---|---|---|---|---|
| `src/screens/onboarding/CreatePinScreen.tsx` | old | changed today | binds before set-PIN; failure message | `lib/deviceKey.ts`, `lib/session.ts` (same in both); server set-PIN guard | onboarding, reset | type check; onboarding device run | none: main equals the pre-change file |
| `src/screens/onboarding/EnterPinScreen.tsx` | old | changed today | handles late binding by code sign-in | same | sign-in | device run | none |
| `backend/src/routes/authPin.ts` | = base | changed today | enrolment through recovery | recovery functions (installed migrations, same in both) | PIN | pin routes, takeover chain | none: whole file |
| `backend/src/lib/accountRecovery.ts` | = base | changed today | proven-device rule | `auth_session_proofs` | PIN reset | same | none: whole file |
| `backend/src/middleware/requireBoundDevice.ts`, `requireDeviceSignature.ts` | = base | changed today | no pass-through | app binding | every guarded route, contributions | chain, group contribute | none: whole files |
| `backend/src/routes/auth.ts` | differs | differs before today (KYC) plus today's changes | set-PIN guard; older-account refusal; late binding | `pinService`, `deviceBinding` | onboarding, sign-in | auth folder | **hunks only**; keep integration's version as base |
| `backend/src/routes/admin.ts` (FAD-02) | differs | KYC changes plus today's | case protection | audit reliability | staff | AML route tests | hunks only |
| tests: three new files, `pin-routes`, `onboarding-state`, manifest | | changed | | | | full isolated | regenerate manifest under RL-11 |

### 10.2 App files that differ for other reasons

| Files | Changed where | Why it matters | Release decision |
|---|---|---|---|
| `LivenessCheckScreen`, `EditProfileScreen`, `BalanceCard`, `useWalletBalance` | main, uncommitted | KYC behaviour the integration server already has; the integration app lacks it | RL-9 ("the 4 KYC app files"): carry |
| `HomeGroupCard`, `groupLabels`, `homeGroupCard`, `QuickActions`, `navigation/types`, `HomeScreen`, `GroupDashboardScreen` | main commits | the home card calls `GET /groups/:groupId/my-cycle-status` | RL-2: later reviewed merge |
| five legal content files | main commits | published terms | RL-2 |
| `AddMoneyGroupScreen` | **both** | real merge conflict | RL-2 review |
| `lib/contributionOutcome.ts` | integration only | keep | RL-1 |
| `backend/src/lib/memberCycleStatus.ts`, `routes/groupCycleStatus.ts`, mount in `index.ts` | main commit | without them the home card fails against the integration server | RL-2 |

### 10.3 Integration contains other unreviewed work
Backend `src`: 46 files changed only in integration (money-integrity commits and **uncommitted KYC Stage 3-8 work**), 13 changed in both, 2 only in main. `ops-dashboard`: 3 changed in integration. `supabase/proposed`: 47 only in main (including the Stage 3-6 migrations, RL-7), 10 only in integration, 1 different. These are **not** part of the priority fixes, but the fixes sit on top of them in `auth.ts` and `admin.ts`.

**Consistency answer:** the integration app with the integration server is consistent for these fixes (type check only), but lacks the main-only screens above. The main app with the integration server cannot finish onboarding and calls one missing route. RL-1 and RL-8 make integration the intended release line, so files move **into integration**; porting the server changes into main's backend is not recommended (RL-3).

## 11. Ordered integration plan (not executed)

| Step | Content | Needs | Acceptance |
|---|---|---|---|
| 0 | Preserve both trees off this laptop | your destinations | copy and one restore proven |
| 1 | Narrow corrections: FG-37 (a, b), password binding, FG-38 interim rule, the five test causes | your approval of each | 262 isolated files green; probes turned into tests |
| 2 | Authorise the release step; staged commits on integration (RL-8), KYC work and security fixes in separate, reviewable commits | release authority; Git approval | each commit builds and tests |
| 3 | Carry RL-9 app files | file review | type check; auth and onboarding tests |
| 4 | Merge main's commits (RL-2), resolve `AddMoneyGroupScreen`, add the cycle-status route | review | group tests; home card path tested |
| 5 | Move Stage 3-6 migration files (RL-7); regenerate manifest (RL-11); RL-10 correction | | guard tests |
| 6 | Full isolated run, type checks, a build from the single tree | | zero failures or each accepted by you |
| 7 | Separately authorised: device tests; live tests; evidence migration | backup gate | recorded results |

## 12. FG-12 and FG-19

| | FG-12 rescreening coverage | FG-19 core logic untested |
|---|---|---|
| Still valid? | **Yes**: first 50 eligible rows, no order or paging; the candidate query's error is ignored, so a failed read reports success; customers without a name are skipped silently | **Yes, partly reduced**: no test for the detection rules (velocity, structuring, round trip, spike) or for rejecting a held withdrawal; AML routes now tested; report routes' new conditions are not |
| Smallest correction | fail the job on any read error; page through all due customers, never-screened and oldest first, up to a run limit; report eligible, due, screened, skipped, remaining | characterisation tests for the rules, risk policy, held-withdrawal release and reject, report review and submit |
| Depends on | nothing external; current provider is a mock. Matches can restrict accounts without a case (FG-24): handle that before running widely on stored data | nothing |
| Accept when | every eligible customer is covered over successive runs; injected read failure fails the job; counts reported | each listed behaviour has a test, including the known round-trip defect recorded as current behaviour |
| Independent of VFD or counsel? | Yes (the real list is FG-18) | Yes |

## 13. Infrastructure dependencies

| Area | Depends on | Internal now? |
|---|---|---|
| Release line | steps in section 11 | yes, with your authority |
| Backup and restore | off-device custody; hosted backup and restoration (open blocker); evidence migration gate | partly |
| Transaction protection | existing open Stage 1 blocker | provider-dependent |
| Authentication and device | FG-37, FG-38, password binding; real SMS | mostly yes |
| Payment verification | VFD | external |
| Fraud and AML integrity | M1, routes, M2; FG-12, FG-19 | yes |
| Monitoring and alerts | queue and real delivery proof | yes; cover no |
| Recovery and support | FG-38; reviewer capability; identity evidence | design yes; capability external or operational |
| Group management | FG-35 | yes, with decision |

External questions do not block any "yes" row.

## 14. Founder decisions outstanding

| Decision | Recommendation |
|---|---|
| D-1 Trusted-phone policy (section 5) | adopt as worded, including the 24-hour limit after reset |
| D-2 Interim rule: approve no recovery case without a real identity comparison | adopt now |
| D-3 Approve the narrow corrections in step 1 | approve |
| D-4 Does the release exclude the frozen-debit seed (A5)? | exclude; move to test fixtures |
| D-5 Release step authority for integration | authorise as a controlled programme |
| D-6 Evidence migration M1 then M2 | approve after backup evidence |
| D-7 Which old local backup may be removed to take a new one | your choice |
| Also pending | C1 to C3, FAD-03, 05 to 07, 13, 15, P3-D9; read-only account counts. FAD-01 approved, not implemented |

## 15. External dependencies
Real SMS delivery; identity and liveness provider (needed for honest recovery review); VFD allocation; counsel classification; sanctions list provider; data location. Nothing was sent.

## 16. Next actions, in order
1. Adopt D-2 now (it costs nothing and closes the capture risk in practice).
2. Decide D-1 and D-3; implement and test those narrow corrections.
3. Fix the five test causes in the same authorised package.
4. Authorise the release step (D-5) and follow section 11.
5. Fold amendments into the evidence migration; take the backup evidence; decide D-6.
6. In parallel: FG-12, FG-19, FG-35 design decision, off-device backup, FAD-13.

## 17. Limitations
Static reading and isolated tests only. Probes simulate the database; they show what the application code and the stated database rules allow, not behaviour observed on a server or phone. Affected-account numbers unknown. The comparison classifies files by content; it does not review the correctness of the unrelated integration work.
