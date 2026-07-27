# Invitation Network & Emergency Loans — Post-Launch

Status: **deferred**. Not built. No production code depends on any of this
during MVP. (Renamed from `group-invitation-network.md` to also cover
Emergency Loan planning — both are post-launch features gated behind
Trust Engine capability fields that already exist in the schema but are
deliberately unenforced today.)

---

## Part 1 — Invitation Network

### What's flagged off right now, and why

The targeted "leader invites a specific phone number, they accept or
decline" subsystem — `POST /:groupId/invite`, `GET /invites/mine`,
`POST /invites/:memberId/accept`, `POST /invites/:memberId/decline` — is
feature-flagged off via `ENABLE_GROUP_INVITATIONS` in
`backend/src/config/groupSavingsConfig.ts`. Flip that one constant to `true`
to bring it back — the routes, the `group_members.status = 'invited'` state,
and the accept/decline flow are all still there, untouched, guarded by
`backend/src/middleware/groupInvitationGate.ts`. The implementation is kept,
not deleted, specifically so this is a config flip, not a rebuild.

This flag does **not** touch the plain shareable invite-code + `POST
/groups/join` self-serve path, or `GET /invite/:code/preview`, or
`/invite-link/regenerate` — those back "everyone may join," the MVP's actual
join mechanism, and stay live regardless of this flag.

Related, not duplicated: `docs/PHASE_TWO_IMPLEMENTATION.md` already covers
the mechanical expansion of *who can invite* (leader-only → any active
member) and the public-group join-request/approval flow. This document is
about a different, later layer on top of invitations generally — turning an
invite from a one-time action into a standing relationship with its own
reputation and consequences.

### Future ideas to design when this comes back

- **Invite Codes** (elaboration, not the basic mechanism): attributing a
  join back to the specific code/link/person that produced it, beyond
  today's plain "which group does this code unlock."
- **Referral Network**: a durable graph of who brought whom onto the
  platform, not just into a single group.
- **Invitation Reputation**: a score on the *inviter*, separate from their
  personal Trust score — do the people they invite tend to succeed or
  default?
- **Trust Network**: propagating a signal between connected users (inviter
  ↔ invitee) rather than treating every account as an isolated node.
- **Sponsor Liability**: whether/how an inviter shares some accountability
  for a defaulting invitee — and what that accountability actually is
  (soft reputation hit only, vs. something with real financial teeth).
- **Guarantor Model**: an explicit, opt-in stronger version of sponsorship —
  a named guarantor for a specific member's participation in a specific
  group.
- **Invitation Audit Trail**: who invited whom, when, accepted/declined,
  and outcome — likely a read model over the existing `events` table
  (`member_invited`, `group_joined`) rather than a new log, since that
  data already exists there today.
- **Behaviour Propagation**: how one member's default/success should (or
  shouldn't) affect the trust signal of the people who vouched for them.
- **Positive Reputation**: rewarding an inviter whose invitees perform well.
- **Negative Reputation**: the mirror case — repeated bad invitees
  degrading an inviter's own standing, and where that stops being fair to
  the inviter (one bad invitee isn't the same signal as five).

None of the above should be started before there's a real decision on the
sponsor-liability/guarantor question specifically — it changes whether this
is a purely informational reputation layer or something that actually
gates money movement, and that's a product decision, not an engineering one.

---

## Part 2 — Emergency Loan

### What's already in place, deliberately unenforced

`trust_engine.emergency_loan_limit` (₦0/5,000/20,000/50,000/100,000 by band)
and `trust_engine.emergency_access` (bool, Respected+ only) are computed and
stored every night by `triggerTrust()` (`backend/src/lib/trust.ts`) — kept,
not removed, per the "don't drop existing DB fields" instruction. No route,
job, or screen reads either field today; there is no Emergency Loan product
to gate. Nothing in `enforceRules()` (`backend/src/lib/rules.ts`) checks
them, and nothing should until the items below are actually decided.

### Future topics to design before building this

- **Emergency Loan**: the product shape itself — is this a loan against the
  user's own trust standing (unsecured, platform-carried risk), or against
  something concrete (e.g. their own group's Emergency Fund contributions
  to date)? This decides everything else below.
- **Loan Limits**: whether `emergency_loan_limit`'s existing per-band
  numbers are still the right ones once the product shape above is decided,
  or whether they need to be re-derived from real credit-risk modeling
  instead of the same Trust-band buckets used for other features.
- **FCCPC Licensing**: Nigeria's Federal Competition and Consumer Protection
  Commission license (or an equivalent regulatory sign-off) is very likely
  required before *any* lending product goes live — this is a legal/
  compliance gate, not an engineering one, and should block the whole
  feature until resolved, independent of how ready the code is.
- **Credit Bureau Integration**: ties directly into the BVN-based capacity
  enrichment roadmap already decided elsewhere (Phase 2: CRC/FirstCentral
  bureau pull using the BVN already collected at onboarding; Phase 3: open
  banking via Mono/Okra with explicit consent) — Emergency Loan eligibility
  should likely wait for at least the Phase 2 bureau data to exist, rather
  than lending on CHiUBA's own Trust score alone.
- **Loan Eligibility**: how `emergency_access`/`emergency_loan_limit`
  combine with bureau data (once it exists), KYC tier, and real repayment
  capacity (`capacity_metrics`) into an actual go/no-go decision.
- **Loan Risk Engine**: whether this is a new dedicated scoring layer or an
  extension of the existing Rule Engine (`enforceRules()`) — given
  `enforceRules()` is already "the only place Trust/Risk/Capacity/KYC-tier
  data becomes an allow/block decision" (CLAUDE.md), a new parallel risk
  engine for loans specifically should be a deliberate exception, not a
  default.
- **Repayment Behaviour**: how a loan's repayment (or default) should feed
  back into `trust_engine`/`capacity_metrics` — almost certainly should
  reuse the existing behavioral-signal pipeline (`signals.ts`) rather than
  inventing a second feedback mechanism.

None of the above should be started before the FCCPC licensing question is
answered — building the lending mechanics ahead of the legal authorization
to lend is backwards, regardless of how ready the Trust Engine's existing
fields look.
