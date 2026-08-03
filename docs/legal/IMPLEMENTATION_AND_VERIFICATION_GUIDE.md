# Legal Documents — Placement, Plain-English Explanations, and Verification Report

This is the companion document to the six Chiuba legal documents drafted
alongside it: `PRIVACY_POLICY.md`, `TERMS_OF_SERVICE.md`,
`GROUP_SAVINGS_TERMS.md`, `CONSUMER_RIGHTS.md`, `COOKIE_POLICY.md`, and
`CONSENT_LANGUAGE.md`. It has three jobs: say exactly where each document and
consent flow belongs in the real app, explain every section of every document
in plain English (what it's for and which feature it maps to), and report,
honestly, everywhere a drafted statement was checked against the actual
codebase and where it didn't already match.

**Read this before publishing any of the six documents.** Several sections
below describe real, concrete gaps between what the documents (correctly)
describe as the intended, compliant behavior and what the code currently does.
None of the documents overstate what exists — but two of the gaps found here
mean the documents, once published, would not yet be fully true until specific
code changes are made. Those are called out explicitly in Section 3.

---

## 1. Where each document and consent flow belongs in the app

### 1.1 Terms of Service and Privacy Policy — mandatory acceptance before account creation

**Where the account is actually created today:** `VerifyIdentityScreen.tsx`
(`src/screens/onboarding/VerifyIdentityScreen.tsx`), which calls
`POST /auth/verify-identity`. This is the real, current account-creation
moment — not the `/auth/register` endpoint, which exists in the backend
(`backend/src/routes/auth.ts`) but is not called anywhere in the current
frontend. This matters: the required-consent screen must sit **before this
specific API call**, not before `/auth/register`, which the app doesn't use.

**Recommended placement:** insert a new required-consent screen (using the
copy in `CONSENT_LANGUAGE.md`, Section 2) between `VerifyNumberScreen` (OTP
entry) and `VerifyIdentityScreen` (BVN/NIN entry) — or as a checkbox section
added directly to the top or bottom of `VerifyIdentityScreen` itself, gating
its "Continue" button. Either works; a dedicated screen is cleaner and easier
to audit as its own consent event.

**Where the documents themselves already have a placeholder home in the app,
right now:** `ProfileScreen.tsx` already has a "Support & Legal" section with
"Terms & Conditions" and "Privacy Policy" menu items — both currently wired to
an `Alert.alert("Not Yet Published", ...)` placeholder. This is exactly where
the real documents should be linked once published; it's an existing,
already-designed slot, not something to build from scratch.

### 1.2 Marketing consent — separate, optional, never bundled

**Recommended placement:** a lightweight screen shown once, after
`CreatePinScreen` completes account setup and before the user lands on
`MainTabs` — or, if a separate screen feels like too much onboarding friction,
presented the first time the user opens `NotificationsScreen.tsx`
(`src/screens/account/NotificationsScreen.tsx`), which already exists as the
real settings surface for notification preferences.

**Where it's controlled afterward:** `NotificationsScreen.tsx`, via the
`promotions` category described in Section 1.4 below.

### 1.3 Group Savings Terms

**Recommended placement:** a required, one-time acknowledgment (link plus a
single "I agree" action, not a full re-read every time) the first time a user
creates a group (`CreateGroupScreen.tsx`) or joins one
(`JoinGroupScreen.tsx`/`AvailableGroupsScreen.tsx`). After the first
acknowledgment, a persistent link to the document from
`GroupSettingsScreen.tsx` and `GroupDashboardScreen.tsx` is enough — it
shouldn't gate every subsequent group action.

### 1.4 Notification preferences and the marketing/essential split

**Where this lives today:** `NotificationsScreen.tsx` on the frontend, and
`backend/src/routes/notifications.ts` (`GET`/`PATCH /notifications/preferences`)
plus `backend/src/lib/notificationTypes.ts` (the real `NotificationCategory`
list) on the backend. This is a real, working system — not something to build
from nothing — but see Section 3.2 for a default-value gap that needs fixing
before this fully matches `CONSENT_LANGUAGE.md`, Section 4.

### 1.5 Consumer Rights and Cookie Policy

**Recommended placement:** additional entries in `ProfileScreen.tsx`'s
existing "Support & Legal" section, alongside Terms of Service and Privacy
Policy — that section is already the natural home for every legal document,
not just the two it currently stubs.

### 1.6 Consent Language document itself

This document is not customer-facing and has no in-app placement of its own —
it's the build spec for Sections 1.1–1.4 above. Whoever implements the actual
screens should build directly from `CONSENT_LANGUAGE.md`, not re-derive the
wording independently.

### 1.7 Community Guidelines

Not drafted in this pass (the user's request listed six documents; Community
Guidelines was scoped and outlined in the earlier `LEGAL_COMPLIANCE_BLUEPRINT.md`
but wasn't one of the six requested here). If it's drafted later, its natural
placement is the same "Support & Legal" section, plus a contextual link from
group screens and from the "report a user" flow in Support.

---

## 2. Plain-English explanation of every section

### 2.1 Privacy Policy

| Section | Why it exists | Feature it relates to |
|---|---|---|
| 1. Who we are | Tells you who's actually responsible for your data, and states plainly that Chiuba isn't a bank — VFD Microfinance Bank is | The VFD partnership underlying every Wallet/Payout feature |
| 2. What personal data we collect | Full inventory, so nothing is collected invisibly | KYC/BVN-NIN, Wallet, Group Savings, Trust/Behaviour/Risk scoring |
| 3. Why we collect it, legal basis | NDPA requires a stated legal reason for every use of data, not just "because we want to" | Underpins KYC, AML, and the Trust Engine |
| 4. Your consent | Explains the required-vs-optional consent split and why marketing is never bundled | The real `consent_records` system in `compliance.ts` |
| 5. How we share your data | Names exactly who sees your data and why — no vague "third parties" language | VFD, the KYC provider, infrastructure hosting, group members, regulators |
| 6. Where your data is stored | Cross-border transfer transparency, and a placeholder for the CBN data-localization question flagged in the Blueprint | Backend hosting (Supabase) |
| 7. Automated decisions | The single most legally important section — discloses that scores make real decisions about you, and that you can ask for a human review | Trust Score, Behaviour Score, Group Health, Risk Engine, Fraud Engine |
| 8. Retention | States how long data is kept, and explains why financial records are kept forever (the immutable ledger) | The ledger's audit-readiness design |
| 9. Data breaches | Commits to notifying you and the regulator if something goes wrong | Security/incident response |
| 10. Your rights | The concrete list of NDPA rights and the real, working account-deletion path | `DELETE /auth/account`, `DeleteAccountScreen.tsx` |
| 11. Children | States the 18+ line plainly | KYC/BVN-NIN eligibility |
| 12. How to complain | Names the real escalation path (NDPC) | — |
| 13. Changes | How updates are communicated | Ties to the re-consent flow in `CONSENT_LANGUAGE.md` Section 5 |
| 14. Contact us | Where the actual email/entity placeholders need filling in | — |

### 2.2 Terms of Service

| Section | Why it exists | Feature it relates to |
|---|---|---|
| 1. Who we are | Same VFD/non-bank clarification as the Privacy Policy, stated as a contractual fact | Wallet custody model |
| 2. Eligibility | States the 18+/Nigeria/BVN-NIN requirements | Onboarding flow |
| 3. Creating and verifying your account | Describes the real onboarding sequence and Tier 1 KYC outcome | `VerifyIdentityScreen`, `POST /auth/verify-identity` |
| 4. Required agreements | Cross-references the consent flow | `CONSENT_LANGUAGE.md` |
| 5. Our services | One-paragraph description per real feature, so nothing is promised that doesn't exist | Wallet, transfers, bills/airtime/data, Group Savings, Referrals |
| 6. Fees | Explains the dynamic, shown-before-you-confirm fee model, and that Chiuba-to-Chiuba transfers are free | `backend/src/lib/fees.ts`'s `calculateFee()` |
| 7. Automated decisions and restrictions | The contractual counterpart to the Privacy Policy's Section 7 | `enforceRules()`, the Risk/Fraud Engine |
| 8. Your obligations | Basic user conduct rules | — |
| 9. Suspending or closing your account | Both directions — your right to leave, and Chiuba's right to act on real risk | `DeleteAccountScreen.tsx` |
| 10. Inactive accounts | States only what's real: a reminder, no fee, no auto-freeze | `runDormantAccountReengagement()` |
| 11. Reporting a problem, fraud, or unauthorized transaction | Deliberately does not promise an automated refund system that doesn't exist | Support ticket-based dispute handling |
| 12. Limitation of liability | A standard commercial protection, scoped so it doesn't override consumer-protection law | — |
| 13. Indemnification | Standard mutual-protection clause | — |
| 14. Intellectual property | Standard clause | — |
| 15. Disputes | States Chiuba Support as the first step, but makes clear you can go straight to FCCPC/CBN CPD | — |
| 16. Force majeure | Standard clause, with a mitigation duty | — |
| 17. Governing law | Nigeria, as the operating jurisdiction | — |
| 18. Changes | How updates are communicated | — |
| 19. Other important terms | Boilerplate (severability, entire agreement) | — |
| 20. Contact us | Placeholder for a real support email | — |

### 2.3 Group Savings Terms

| Section | Why it exists | Feature it relates to |
|---|---|---|
| 1. What Group Savings is | States the ROSCA/Ajo-Esusu framing and, critically, the "not an investment, no yield" line | Group Savings rotation model |
| 2. Chiuba's role | Clarifies Chiuba is the platform operator, not a party to members' own social agreement, and doesn't hold the money itself | VFD-held pool accounts |
| 3. Joining and forming a group | Trust-band gating and cross-group debt gating | `enforceRules()`'s `group_create`/`group_join` checks |
| 4. Your contribution | The recurring-debit authorization, scoped specifically | Automatic Contributions |
| 5. Payout schedule and order | Discloses the Trust/Behaviour-driven automated ranking, and early payout | `rankPayoutOrder()`, early-payout eligibility |
| 6. If you miss a contribution | The real removal rule (2 consecutive misses) and the honest, disclosed leaderless-group limitation | `CONSECUTIVE_MISSES_BEFORE_REMOVAL`, `docs/KNOWN_TECHNICAL_DEBT.md`'s leaderless-group gap |
| 7. Leadership | States leaders never have custody of funds | Leadership transfer mechanism |
| 8. The Emergency Fund | The most carefully worded section in any of the six documents — describes it exactly as you instructed: a member-funded default-recovery mechanism, never a loan/insurance/investment/credit facility | `EMERGENCY_FUND_CONTRIBUTION_RATE` (3%), automatic payout-deduction and voluntary repayment, the differentiated Trust/Behaviour/Group Health treatment, cross-group eligibility, repeated-reliance flag |
| 9. Cross-group effects | Ties Section 8's consequences back to Section 3's gating | Cross-group `enforceRules()` checks |
| 10. Disputes between group members | Draws the line between a real Terms violation (Chiuba acts) and a social disagreement (Chiuba doesn't arbitrate) | Support escalation |
| 11. Risks specific to Group Savings | Honest risk disclosure, including a flagged open question about deposit-insurance treatment of pooled balances | NDIC coverage question from the Blueprint |
| 12. Group dissolution | What happens to contributed money if a group never starts or is dissolved | Group lifecycle |
| 13. Everything else | Cross-references the main Terms of Service | — |

### 2.4 Consumer Rights

A deliberately short, plain-language companion — each of its 8 points restates
something already stated more formally elsewhere (Privacy Policy, Terms of
Service, Group Savings Terms) in the way a non-lawyer would actually want to
read it. Point 8 ("What Chiuba promises never to do") draws directly from
`CLAUDE.md`'s own Section 13 Non-Negotiables — it's not invented language, it's
Chiuba's own already-agreed engineering principles translated into a customer
promise.

### 2.5 Cookie Policy

Exists to answer a question honestly rather than pad out a checklist: the
Chiuba mobile app doesn't use cookies at all, and this document says so
directly, while accurately describing what `expo-secure-store` actually does
(session token, PIN hash, biometric-enabled flag) instead of describing
technology Chiuba doesn't use. The "if Chiuba operates a website" section
exists so this document doesn't need a rewrite the day a web surface is added
— it just gets filled in.

### 2.6 Consent Language

Explained in Section 1 above — this is the build spec, not a customer document.

---

## 3. Verification report — what was checked against the codebase, and what
doesn't match yet

### 3.1 The most important finding: consent recording is not currently wired
to the real signup flow

`backend/src/lib/compliance.ts` already implements a real, well-designed
consent-recording system — 7 consent types (6 required, 1 optional), one row
per type, with `policy_version`, `ip_address`, `device_id`, and a full audit
log. This is genuinely good, NDPA-aligned infrastructure.

**But it is only called from `POST /auth/register`**, an endpoint that exists
in `backend/src/routes/auth.ts` but is **never called by the current
frontend**. The actual account-creation endpoint the app uses —
`POST /auth/verify-identity`, called from `VerifyIdentityScreen.tsx` — does
**not** call `recordConsents()` anywhere in its handler.

**What this means concretely:** today, no real Chiuba user has a
`consent_records` row of any kind. The system that would prove informed
consent — the thing NDPA places the burden of proof for on Chiuba, not the
user — exists in the codebase but isn't switched on for the flow real users
go through.

**What needs to happen before these documents can be published as accurate:**
either wire `recordConsents()` into `/auth/verify-identity`'s success path
(mirroring exactly what `/auth/register` already does), or route account
creation through `/auth/register` instead — and, either way, add the actual
consent-screen UI described in `CONSENT_LANGUAGE.md` Section 2 so that the
`accepted: true` written to the database reflects a real user action, not an
unconditional stamp. Right now, `recordConsents()`'s required-consent rows are
written as `accepted: true` unconditionally, regardless of anything the
frontend actually did — that's fine as an implementation detail *once* a real
consent screen gates the call, but it means the backend alone cannot prove
informed consent; the frontend screen is not optional infrastructure, it's the
actual evidence.

### 3.2 A real, specific default-value gap: marketing notifications default
to "on"

`backend/src/routes/notifications.ts`'s preference logic treats every
category, including `promotions` (the one genuinely marketing category out of
the 11 real categories in `notificationTypes.ts`), as enabled unless the user
has explicitly written a disabling override row. That's a reasonable default
for `security_alerts` or `transaction_alerts` — it's the wrong default for
`promotions` specifically, which under NDPA needs to start **off** until the
user opts in, not on until they opt out.

**What needs to happen:** either seed a disabled `promotions` row at account
creation (mirroring the marketing-consent choice captured in
`CONSENT_LANGUAGE.md` Section 3), or add category-specific default logic so
`promotions` is the one category that reads as disabled with no override row
present. This is a small, scoped, honest gap — not a redesign of the
notification system, which is otherwise real and working.

### 3.3 Things that were checked and already match

- **BVN/NIN handling**: `auth.ts` confirmed to store only a SHA-256 hash
  (`bvn_hash`/`nin_hash`), never the raw number — the Privacy Policy's claim in
  Section 2 is accurate as written.
- **Fee structure**: `backend/src/lib/fees.ts` confirmed dynamic,
  admin-configured fee rules, with Chiuba-to-Chiuba transfers hardcoded free —
  the Terms of Service's Section 6 describes this correctly and deliberately
  avoids stating a specific Naira fee figure that could go stale.
- **Emergency Fund mechanics**: the 3% contribution rate
  (`EMERGENCY_FUND_CONTRIBUTION_RATE` in `groupAccounts.ts`), the 2-consecutive-
  miss removal rule (`CONSECUTIVE_MISSES_BEFORE_REMOVAL`, and independently
  confirmed against real removed-member data during this session's own
  production simulation testing), automatic payout-deduction repayment,
  voluntary early repayment, and the differentiated Trust (permanent)/Group
  Behaviour (window-scoped permanent)/Group Health (reversible on repayment)
  treatment in `groupSavingsConfig.ts`'s `EMERGENCY_FUND_DEBT_CONFIG` — all
  verified accurate against the real, frozen implementation, and described in
  the Group Savings Terms using exactly the "member-funded default recovery
  mechanism" framing you instructed, never "loan," "insurance," "investment,"
  or "credit facility."
- **Account deletion**: `DeleteAccountScreen.tsx` calls a real
  `DELETE /auth/account` endpoint, PIN-gated, with real, already-written
  consequence copy in the app that the Privacy Policy and Consumer Rights
  documents both match rather than contradict.
- **Dormancy**: `runDormantAccountReengagement()` is real and scheduled, and
  does exactly what the Terms of Service says — sends a reminder — and nothing
  the Terms doesn't claim (no fee, no auto-freeze).
- **Refund/chargeback honesty**: the Terms of Service deliberately does not
  promise an automated refund system, matching the real gap already recorded
  in `docs/KNOWN_TECHNICAL_DEBT.md` (chargeback resolution today only updates a
  ticket's status; no money movement is automated).
- **Leaderless-group disclosure**: the Group Savings Terms' Section 6
  disclosure matches, rather than glosses over, the real gap in
  `docs/KNOWN_TECHNICAL_DEBT.md` — a defaulting leader can be removed with no
  automatic successor.
- **Cookie Policy accuracy**: `src/lib/session.ts` confirmed to use
  `expo-secure-store`, not cookies, for session/PIN-hash/biometric-flag
  storage — the Cookie Policy describes this correctly instead of inventing
  cookie language a mobile app doesn't use.

### 3.4 Things that still need a human decision or a real value, not more
research

- **Registered legal entity name and address** — placeholder in the Privacy
  Policy and Terms of Service; needs Chiuba's actual registered company
  details.
- **DPO contact email** — placeholder throughout the Privacy Policy; needs a
  real, monitored address once a Data Protection Officer is appointed (see the
  Blueprint's pre-launch checklist — this appointment itself is still an open
  action item).
- **Infrastructure hosting region** — the Privacy Policy's Section 6
  placeholder needs the actual Supabase project region confirmed.
- **NDIC coverage figure** — both the Group Savings Terms (Section 11) and
  Consumer Rights (Section 6) leave this as an explicit placeholder rather than
  restate a number that may have moved, per the Blueprint's finding that this
  figure has changed before and needs a direct, current check with VFD/NDIC —
  including, specifically, how a *pooled* Group/Emergency Fund balance is
  treated, which is a genuinely open question, not just a number lookup.
- **The ₦50,000 / 3-months-of-fees liability cap** in the Terms of Service,
  Section 12, is a reasonable drafting default, not a figure extracted from
  the codebase or from any existing Chiuba policy decision — it should be
  reviewed and either confirmed or changed by you before publishing, since no
  such number exists anywhere in the system today.
- **The Emergency Fund's characterization against FCCPC's DEON Regulations**
  (flagged in `LEGAL_COMPLIANCE_BLUEPRINT.md`, Section 1.3) is unaffected by
  this drafting pass — the documents now consistently describe the Emergency
  Fund exactly as you instructed, but that's a drafting choice, not a legal
  resolution of whether DEON applies. A lawyer should still confirm this
  framing holds up before this goes live, especially given it directly touches
  the feature frozen under `v1-freeze-emergency-fund-debt`.
- **The ops-dashboard web surface** (`ops-dashboard/`, referenced in
  `package-lock.json`) was not deeply investigated in this pass — it's treated
  in the Cookie Policy as internal/staff-only based on how `CLAUDE.md`
  describes the Admin & Operations Dashboard, but this should be confirmed
  (specifically: is it ever reachable by an end user, even a link sent by
  Support?) before assuming the Cookie Policy's "Chiuba has no customer-facing
  web surface today" framing is complete.
