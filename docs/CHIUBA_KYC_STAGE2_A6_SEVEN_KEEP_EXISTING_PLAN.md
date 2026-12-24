# A-6 — seven keep_existing decisions: independent review and resolution plan (2026-11-30). Founder-selected shape. NOTHING EXECUTED.

## Decision recorded
Founder selected seven `keep_existing` decisions. No disputed identifier is assigned to any account. No identity claim, profile, transaction or balance is changed.

## Revalidation (read-only, today)
7 cases, all `kind = held_legacy_duplicate`, status `open`, none resolved (`resolved_by`, `resolution_reason` empty); 2 identifier groups (2 and 5 accounts); each identifier sits in an unowned `held_for_review` claim; 2 held claims in total; no claimant owns an active claim of the type. All accounts are mock-provider accounts (no real customer). Case ids and claimants are listed in `CHIUBA_KYC_STAGE2_REPAIR_AND_APPROVAL_PLANS.md` (unchanged and re-confirmed).

## Mock-identifier collision (why the identifier is shared)
The mock provider returns the same test identity for any submission, so accounts created during testing all presented the same hash. The legacy back-fill held the identifier rather than guessing an owner. Nothing in the data can prove who "owns" it, so any assignment would be arbitrary. That is the reason for `keep_existing`.

## Exact effect of `keep_existing` (read from the installed function)
Per case: `identity_conflict_cases.status 'open' → 'resolved'`, `outcome 'keep_existing'`, `resolved_at` now, `resolved_by` the reviewer uuid, `resolution_reason` the written reason (≥ 10 characters). The function refuses if the reviewer equals the claimant, if the case is already resolved (replay-safe), if the reviewer or reason is missing. It does NOT touch `identity_claims` (the held claims stay held), `profiles`, `kyc_profiles`, ledgers or transactions. 7 case rows change; nothing else.
Confirmations: preserves existing claims (held claims remain held, unowned); records why no reassignment (reason text below); no claim silently overwritten (the function has no branch that edits a claim under `keep_existing`); financial history untouched.

## Proposed reason text (identical for all 7, written to `resolution_reason`)
"Mock-provider test identifier shared by test accounts; ownership cannot be established from the data; held legacy claim preserved; no reassignment. Reviewed independently; Stage 2 A-6."

## Independence of the reviewer
Established from the database today (read-only):
| Check | Superadmin `98426aee-f47c-426a-a9d2-a94998f005ff` (role created 2026-07-12) | dev_edition_super_admin `742a65c4-7853-4acf-93b9-549b2df2ea48` (created 2026-10-09) |
|---|---|---|
| Is a claimant in any of the 7 cases | no | no |
| Holds an identity claim | no | no |
| Has a customer profile | no | no |
| Any recorded admin action on the 7 cases or their claimants | none | none |
| Opened or resolved a case | none (all 7 unresolved) | none |
| Holds the identity-review permission | yes (wildcard) | yes (wildcard) |
Both pass independence on the data. The dev-edition account belongs to the Developer Edition (internal rehearsal) tooling, so it is not a suitable reviewer on principle. **Nomination: Superadmin `98426aee-f47c-426a-a9d2-a94998f005ff`.** Independence also requires that the person behind the account did not take part in the original claims; I cannot establish that from data. **Founder confirmation required:** that this account is a person who did not create the mock accounts and will personally read the evidence before the calls are made (I prepared the investigation; I cannot be the reviewer).

## Do we need to write at all?
The cases are a review queue. Leaving them `open` is valid and changes nothing, but leaves 7 open items that look unattended and that the monitoring counts. Recording the seven resolutions is the auditable closure of that queue. This is the only database write A-6 would involve.
Exact operation, if approved: for each of the 7 case ids, call `resolve_identity_conflict(p_case_id, 'keep_existing', <reviewer uuid>, <reason>)` (service role, through the reviewer's admin session route `POST /admin/identity-conflicts/:id/resolve` or the function); expected result `{outcome: "resolved"}` each; verify 7 resolved, 2 held claims unchanged, 14 claims in total unchanged. Rollback: none in the data model (a resolved case cannot be reopened); the effect is bookkeeping only.
Approval required: yes (hosted write), after reviewer confirmation. Not requested yet.
