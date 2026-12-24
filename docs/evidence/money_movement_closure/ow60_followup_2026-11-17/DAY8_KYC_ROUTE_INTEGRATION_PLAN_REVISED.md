# Day 8: revised KYC route integration plan (D-MF-37, LR-018 to LR-021)

**Status: REVISED PLAN, NOT APPROVED, NOT IMPLEMENTED.** Supersedes the shape-only `OW69_ROUTE_CHANGE_SPEC.md`. It is not "ready" until you approve it; it is now complete enough to approve or reject. No code, migration or data change was made. The routes touched are frozen areas (Auth, Admin) and need your explicit authorisation per area.

## 1. The defect, with the Day 7 and Day 8 additions
1. `auth.ts` (self-serve verification, around lines 339-349) and `admin.ts` (approve around 528-545, reject around 623-640) write `kyc_profiles` and the denormalised `profiles` copy as independent statements in `Promise.all` and never read the returned error. Admin approve and reject also insert the `kyc_actions` audit row in the same unchecked batch.
2. **After that unchecked write, `auth.ts` unconditionally emits `identity_verification_completed` and starts `creditReferralRewardIfEligible(userId, "kyc_verified")`.** So a failed write is silent AND the event and the reward still happen.
3. **Day 8:** `emitEvent` (`lib/events.ts`) is idempotent **only when a `transactionId` is passed**. The identity event passes none, so the existing retry path (which re-enters whenever `kyc_profiles.kyc_tier` is still below 1) can emit the event repeatedly. The reward path is separately protected by a deterministic claim (code reading; to be proven by test).
4. The database function `apply_kyc_decision` already returns `replayed`, `changed`, `outcome` (`applied`, `already_verified`, `diverged_needs_sync`, `already_in_sync`), `tier_after`, `status_after`. A replay of the same key returns the stored outcome with `replayed: true` and **no `changed` flag**.

## 2. Required behaviour (all four sites)
| # | Site | Action and key | On error | On `diverged_needs_sync` | Event and reward |
|---|---|---|---|---|---|
| S1 | `auth.ts` verification cleared | `verify_cleared`, tier 1, key `kyc-verify:<userId>:<verificationType>` | return an error to the client and log an alertable error; do **not** continue the onboarding step as verified | ops alert; do not report success | only per section 3 |
| S2 | `auth.ts` sanctions hold | `sanctions_hold`, key `kyc-hold:<userId>:<verificationAttemptId>` | same | same | **none** (a held user is not verified) |
| S3 | `admin.ts` approve | `approve`, tier from the request, actor = authenticated staff id, notes, key from a **client request id** supplied for the admin action | return the error; the existing `review_kyc` permission check and `logAdminAction` stay | alert | notification as today, only per section 3 |
| S4 | `admin.ts` reject | `reject`, actor, mandatory notes, key from the request id | as S3 | as S3 | none |
Every site must **check the returned error and the outcome** and must pass a UUID organisation id (LR-037: `CHIUBA_ORG_ID` validated at boot), because the function takes `uuid`.

## 3. Side effects: when the event and the reward may fire
Rule: they fire **only when the decision actually changed state and exactly once**.
- **First apply** (`replayed` false, `changed` true, `outcome` `applied`): emit the event and start the reward.
- **Replay or no change** (`replayed` true, or `changed` false): do **not** emit and do **not** reward **by default**.
- **The crash gap (new, must be designed):** if the database commit succeeded but the route died before emitting, a retry returns `replayed: true`, so a naive rule would lose the event and the reward. Resolve with a **derived, repair-safe emit**: the `kyc_actions` row is the source of truth; after any non-error result (`applied` or `replayed`) the route calls an emit helper that first looks for an existing `identity_verification_completed` event for that user and decision key, and emits only if none exists. The reward path already deduplicates by its deterministic claim. This helper touches the (frozen) events layer and needs its own approval; until then the conservative behaviour is "replay never emits" and the lost-event case is a documented residual risk.
- **Sanctions hold, reject, error, diverged:** never emit the verification event and never reward.

## 4. Required tests (a plan is not ready without them)
| ID | Test | Expected |
|---|---|---|
| K1 | successful verification | both tables updated, one `kyc_actions` row, one event, reward claim created once |
| K2 | **either underlying write fails** (inject failure of the `kyc_profiles` write, then of the `profiles` write) | the route returns an error, **no event, no reward**, tables unchanged (atomic rollback), error surfaced |
| K3 | **replay of the same key** (client retry after a lost response) | no second write, no duplicate event, no duplicate reward; the crash-gap helper emits at most once |
| K4 | **crash between commit and emit** | retry converges: exactly one event and one reward, never zero, never two |
| K5 | **admin double click** (two concurrent approves with the same request id, and with different ids) | same id: one transition; different ids on an already-approved user: `already_verified` or no downgrade; at most one reward |
| K6 | sanctions hold | status only, tier untouched, no event, no reward |
| K7 | `diverged_needs_sync` | error or alert surfaced, no success claimed, no event or reward |
| K8 | admin tier 2 then self-serve verification | no downgrade |
| K9 | non-UUID organisation id | refused loudly, nothing written |
| K10 | unauthorised caller | refused |
| K11 | `F17` after live use | 0 divergent users |
All run on a disposable database at the combined state with the function applied, through the real routes.

## 5. Rollout and approvals (each separate)
1. Approve this plan (wording in the decision entries). 2. File 10 (`20261118100000`), additive and inert. 3. Route change at four sites with the tests above, deployed. 4. Verify K1-K11 and monitor F17. 5. **Lock** (`20261118100500`) **last**, only when F17 is 0 and the routes are live. 6. Audited `sync_profile` for the 3 stuck test profiles (D-MF-37 (c)) after the lock. **Rollback:** lock down-file first, then function down-file; the audit columns remain.

## 6. Open questions that need your input
(a) Approve the derived repair-safe emit (touches the frozen events layer) or accept the documented residual risk? (b) Which alert path reaches a human for `diverged_needs_sync` (LR-016 shares it)? (c) Client request id for admin actions: is the dashboard able to send one (it must generate it once per intended action)?

## 7. Launch register
LR-018 (function), LR-019 (this route plan), LR-020 (lock), LR-021 (repair) stay open and are updated by this plan; none is complete.
