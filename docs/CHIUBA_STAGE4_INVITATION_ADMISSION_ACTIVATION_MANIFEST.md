# Stage 4 — pre-write manifest: leader invitation, redemption, acceptance, activation (NOT EXECUTED; backend stopped; 2026-11-30)

Group: `ZZ_TEST_STAGE4_GROUP` id `440ca847-eab7-46fd-add5-f187be39e1eb` (forming, 1 of 5). No money moves in any step. No Trust rule, score formula, threshold or band is changed (members' own synthetic Trust rows may be recalculated by the existing code, listed below). The by-code join policy (`ENABLE_PUBLIC_GROUP_JOINING=false`) is not touched.

## 0. PRINCIPAL FINDING: the invitation routes are switched off in code
`ENABLE_GROUP_INVITATIONS = false` (`config/groupSavingsConfig.ts`, "left false on purpose" until the admission migrations are applied and tested). Every invitation route (`POST /groups/:groupId/invitation-links`, `POST /groups/invite-links/redeem`, `POST /groups/invites/:memberId/accept`) is behind `blockIfInvitationsDisabled` and answers 404 `GROUP_INVITATIONS_DISABLED`. The flag is a compiled constant, not an environment setting. So **no member-admission route is enabled today** (join by code is also off). Activation is not gated. The database side is ready on Chiuba-dev: table `group_invitation_links` (9 columns, service_role insert/update), function `admit_member_atomic(uuid,uuid,integer,boolean)` (service_role only), status `invited` exists.
Decision needed, one of:
- **A (recommended):** run the leader-invitation flow through the real routes with the switch turned on ONLY in the local integration worktree for the test run: one-line, uncommitted change `ENABLE_GROUP_INVITATIONS = true`, reverted and verified afterwards (git status clean). Production default and the committed branch stay `false`. Needs your explicit approval because it flips a launch policy switch (locally).
- **B:** call the same library functions (`createInvitationLink`, `redeemInvitationLink`, `acceptInvitation`) directly from a test script: same code, same Rule Engine checks, no code change, but not through the HTTP routes or the gate.
- **C:** do nothing and defer the group journeys.
The manifest below is identical for A and B (B has no HTTP/route step).

## 1. Invitation-link creation (LEADER; one write)
`POST /groups/440ca847-.../invitation-links` (leader only; group must be forming with free capacity 4).
| Item | Expected |
|---|---|
| `group_invitation_links` | +1 row: group_id = group, issued_by = LEADER, token_hash (SHA-256 of a random token; the raw token is returned once and never stored), expires_at = now + 24 h, max_uses = min(free capacity 4, 50) = 4, use_count 0, revoked_at NULL. Any earlier open link of the group is first revoked (there is none). |
| Group state | unchanged (still forming, 1 member) |
| Triggers / events / notifications | none expected |
| Rule Engine | the route checks leadership and capacity, no Trust decision |
| Money / Trust | none |

## 2. Redemption by MEMBER_A, B, C, D (4 requests, one each)
`POST /groups/invite-links/redeem {token}` as each member (refresh token first).
| Item | Expected per member |
|---|---|
| Rule Engine | `group_join` is evaluated and recorded (`enforceRulesRecorded`, decision snapshot). It can REFUSE (Trust evidence, membership limit, Emergency Fund debt). A refusal stops the run and is reported. |
| `group_members` | +1 row: role member, status `invited`, joined_at = now (the invitation time), payout_position NULL |
| `group_member_status_history` | +1 row (installed trigger `trg_record_group_member_status`) |
| Trigger checks | `trg_enforce_group_limit_membership` (per-person membership limit) must pass |
| Decision snapshot rows | whatever `enforceRulesRecorded` stores for the `group_join` decision (listed from the diff) |
| `events` | +1 `member_invited` (aggregate = the member) and its notification, per the existing mapping |
| Group state | `groups.current_member_count` unchanged (an invited member is not yet counted) |
| Link | `use_count` unchanged (a use is consumed at acceptance, not at redemption) |
| Money / Trust | none; no signal is emitted at this step |

## 3. Acceptance by MEMBER_A, B, C, D (4 requests)
`POST /groups/invites/:memberId/accept` as each member.
| Item | Expected per member |
|---|---|
| Link claim | `group_invitation_links.use_count` +1 (atomic claim, released if admission fails): 1, 2, 3, 4 |
| Admission | `admit_member_atomic`: the member row flips `invited` to `active` and `groups.current_member_count` +1 in ONE transaction, with capacity, group status, Emergency Fund debt and membership-limit gates: group members 2, 3, 4, 5 |
| `group_member_status_history` | +1 per member |
| `events` | `group_joined` (aggregate = group) +1; `group_member_joined` fan-out to each already-active member (1 + 2 + 3 + 4 = for the 4 acceptances: 1, 2, 3, 4 = 10 events) and their notifications |
| Recalculations | `triggerGroupHealth(group)` (group health rows/history) and `triggerGroupBehavior(member)` (the member's own behaviour/Trust history rows). These write only that synthetic member's rows; they do not alter scoring rules or any other user. |
| Money / Trust rules | none moved; no rule changed |
Expected after step 3: group `forming`, current_member_count 5 of 5, four more `group_members` rows active, link use_count 4 of 4 (link now exhausted).

## 4. Leader activation (LEADER; one request)
`POST /groups/440ca847-.../activate`. Preconditions the route enforces: leader; at least 5 active members; member count equals target 5 and planned cycles 5; exactly one leader; `group_activate` Rule Engine decision (can refuse).
| Item | Expected (derived from the code; exact counts from the live diff) |
|---|---|
| Decision snapshot | the payout order is decided and recorded BEFORE any write (if the snapshot cannot be recorded the route writes nothing and returns 503 `DECISION_SNAPSHOT_UNAVAILABLE`) |
| `groups` | status `active`, cycle_started_at = now, current_cycle = start cycle (1) |
| `group_members` | payout_position 1 to 5 assigned (position_assigned_at set), one member per position, determined by the existing ranking (not chosen by me) |
| `group_cycles` | +5 rows (one per planned cycle, weekly from the start date), via the schedule backbone; triggers `trg_gse_cycle_*` write their event rows |
| `group_cycle_contributions` | one row per member per cycle, status pending (expected 25 = 5 x 5; to be confirmed); triggers `trg_goe_insert` write their rows; **no row is paid, no transaction_id** |
| Rotation record | the active rotation marker (`markRotationActive`) |
| `events` | `group_activated` +1 and a notification to each of the 5 members; group health recomputed |
| Failure behaviour | any failure rolls the activation back and returns an error; nothing is left half-activated (the route restores status) |
| Money | none: no ledger entry, no transaction, no pool/EF balance change (both stay 0), balances of all five accounts unchanged |
| Trust | none changed; the ranking only reads existing Trust data |

## 5. Verification and evidence for each step
Before/after all-table row-count diff (195 tables) and per-step detail queries, saved in `docs/evidence/money_movement_closure/stage4_session_a/`; treasury snapshot (counter -563,579, derived -548,079, difference -15,500, events 1,316, ledger 19,069, transactions 16,238) unchanged; user balances 5,000/5,000/5,000/0/0; pool 0, EF 0; `test_origin_policy` unchanged; backend on 127.0.0.1 only; the local switch (option A) reverted and `git status` clean.
## 6. Stop conditions
Any Rule Engine refusal, any 404/403 other than expected, any unexpected table change, any money or treasury movement, any provider call. Nothing is repaired or retried with a changed rule.

## 7. Approval statements (not given)
Option A: "I approve running the leader-invitation flow in docs/CHIUBA_STAGE4_INVITATION_ADMISSION_ACTIVATION_MANIFEST.md on Chiuba-dev for ZZ_TEST_STAGE4_GROUP: invitation-link creation by the leader, redemption and acceptance by MEMBER_A, B, C, D, and activation by the leader, through the real routes, with ENABLE_GROUP_INVITATIONS set to true ONLY in the local integration worktree for the run (uncommitted, reverted afterwards). Mock providers only; stop on any refusal. No money moves and no Trust rule or score is changed."
Option B: same text, replacing the local switch with "calling the same library functions directly from a test script, with no code change".
