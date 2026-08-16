# CHiUBA Migration — Failure, Retry & Recovery Model

**Status: draft, pending approval.** Every failure point named in the
implementation brief, mapped to a concrete handling strategy consistent
with existing patterns (`idempotency.ts`, `POST /groups/:groupId/activate`'s
own `status!=='forming'` guard).

| Failure point | Retryable | Idempotent | Reversible | Handling |
|---|---|---|---|---|
| Admin closes wizard mid-draft | Yes | N/A | Yes | Checkpoint stays `DRAFT`; no side effects until first real submit (which itself carries an idempotency key) |
| Duplicate migration request (double-click, retry) | Yes | **Yes** | N/A | `idempotency_key` on checkpoint creation — same mechanism as every money-movement route |
| Duplicate member (same phone/user twice) | Blocked at insert | N/A | N/A | Natural uniqueness on `(checkpoint_id, phone)` before linking, `(checkpoint_id, user_id)` after |
| Duplicate payout position | Blocked at insert | N/A | N/A | `UNIQUE(checkpoint_id, assigned_payout_position)` — **DB-enforced**, not just app-validated; the UI's client-side check is a convenience, not the real guard |
| Failed KYC | Retryable by the member | N/A | N/A | Entirely the existing, unmodified KYC provider flow — migration has no visibility into it beyond "not yet verified" |
| Disputed history | N/A | N/A | Compensating-action only | Admin corrects-and-re-asks (clears the dispute, resets that member to unconfirmed) or excludes the member (audited, terminal for that person only) — never silently overridden |
| Partial registration (some members registered, some not) | Retryable indefinitely, up to `expires_at` | N/A | Reversible (re-invite) | No partial-activation path exists — the `CONFIRMED` guard requires every non-excluded member confirmed |
| Activation failure mid-way | Retryable | Should be — via the same idempotent-replay posture as `create_group_with_pool` (single atomic RPC) plus app-layer schedule generation | **No** — once activation succeeds, it's one-way | This mirrors normal group activation's existing two-phase risk shape (`groups.ts:1016-1118`: RPC, then `generateCycleSchedule()`/`openCycle()` as separate app-layer calls) — not a new risk class introduced by migration |
| Retry after a network timeout | Retryable | **Must be** — check `groups.migration_checkpoint_id`/checkpoint `status` before re-attempting, same posture as `describeIdempotentReplay()` (`idempotency.ts:128-147`) | N/A | The client should never assume a timed-out request didn't succeed |
| Duplicate invite | Idempotent | Re-issuing doesn't create a second `group_migration_members` row for the same phone | N/A | |
| Duplicate activation | **Blocked** | Second call sees `status≠'confirmed'` (already `'activated'`), rejects cleanly | N/A | Same guard shape as `POST /groups/:groupId/activate`'s existing `if (group.status!=='forming')` check (`groups.ts:1030-1033`) |
| Migration expiry | Automatic, scheduled | N/A | Reversible — admin can restart with a fresh checkpoint | `expires_at` on the checkpoint; **never** a silent auto-activation on timeout — silence is never treated as consent |

## Principles this table encodes

1. **No operation ever silently succeeds partway and calls it done.** Every
   multi-step operation (activation especially) either completes fully or
   leaves state that's safe to retry/inspect.
2. **No timeout is ever interpreted as failure without checking real
   state first** — the same principle every existing money-movement route
   in this codebase already follows via `idempotency.ts`.
3. **Nothing about migration failure handling is reversible after
   activation** — consistent with the ledger-immutability spirit (CLAUDE.md
   §14) even though the ledger itself is untouched by migration. A mistake
   discovered post-activation is corrected via new, separate compensating
   admin actions (standard member removal, standard EF debt correction),
   never by mutating the checkpoint or the activated group's history.
4. **Every DB-level uniqueness guard (payout position, member identity) is
   enforced at the database, not only in application code** — the same
   "let the database be the referee" principle already used elsewhere in
   this codebase for contribution duplicate-protection.
