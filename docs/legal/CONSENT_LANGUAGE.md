# Chiuba Consent Language

**Effective Date:** [insert launch date] · **Version:** 1.0.0

This document is not a customer-facing legal document — it's the exact wording
and structure for every consent checkbox, toggle, and confirmation screen in
the Chiuba app. It exists so that legal text, product copy, and code all say
the same thing, and so nothing is invented at build time that wasn't reasoned
through here.

It maps directly onto the seven real consent types Chiuba's backend already
records (`backend/src/lib/compliance.ts`): six **required** consents and one
**optional** consent. See the accompanying Implementation & Verification Guide
for exactly where in the current codebase this needs to be wired up, since the
consent-recording system exists today but is not currently connected to the
screen that actually creates an account.

---

## 1. Design principle

Under the Nigeria Data Protection Act 2023, consent must be **specific,
informed, and given by a clear affirmative action** — never a pre-ticked box,
never something the user has to opt *out* of, and never something bundled so
tightly with an unrelated purpose that the user can't tell what they're
actually agreeing to.

Chiuba's required consents all describe things that are inseparable from
providing the service itself — you cannot have a working Chiuba wallet without
identity verification, financial data processing, and receiving essential
communications. Because of that, they are presented **together, as one clearly
itemized agreement**, with a single affirmative action to accept — not as six
separate checkboxes, which would add friction without adding real informed
choice, since none of the six is actually optional if you want a working
account.

**Marketing consent is different in kind, not just in degree** — it is not
required to provide the service, so it is never bundled with the required
group, is off by default, and requires its own separate, affirmative action.

---

## 2. Required consent screen — before account creation

**Where this belongs:** immediately before the account is actually created —
in the current onboarding flow, this is the identity verification step
(`VerifyIdentityScreen`, which calls `POST /auth/verify-identity`), since that
is the real moment the account gets created today. See the Implementation &
Verification Guide for the exact insertion point.

**Screen title:** Before you continue

**Body copy:**

> To create your Chiuba account, please read and agree to the following. This
> covers everything Chiuba needs to open and run your account safely.

**Itemized list (each line visible, not hidden behind a link the user must tap
to even see what they're agreeing to):**

- I agree to the **[Terms of Service]** and **[Privacy Policy]** (tappable links
  to the full documents).
- I understand Chiuba will verify my identity using my BVN or NIN, as required
  by Nigerian banking regulation.
- I understand Chiuba will process my financial data — including my
  transactions, group activity, and behavior on the platform — to run my
  account, detect fraud, and meet legal requirements, including the
  automated systems described in the Privacy Policy.
- I agree to receive service-related messages from Chiuba — including one-time
  passcodes, transaction confirmations, and security alerts — by SMS, push
  notification, and email where provided. These are required to use the
  service and are separate from marketing messages.

**Single checkbox, unticked by default:**

> ☐ I have read and agree to all of the above

**Primary button (disabled until the checkbox above is ticked):**

> Continue

---

## 3. Optional marketing consent — presented separately, never on the same
screen or bundled with the same action as Section 2

**Where this belongs:** a separate step or screen, shown after the required
agreement above is accepted, or later in Settings — never combined with the
required checkbox so that ticking one does not also tick the other.

**Screen title / section title:** Stay in the loop (optional)

**Body copy:**

> Want to hear about new features, savings tips, and occasional offers from
> Chiuba? This is entirely optional and has no effect on your account, your
> transactions, or anything else Chiuba does for you.

**Toggle, off by default:**

> ⬜ Send me promotional messages and offers

**Button:**

> Continue (works whether the toggle is on or off)

---

## 4. Notification preference wording (Settings → Notifications)

This maps to the real, existing `notification_preferences` categories in
`backend/src/lib/notificationTypes.ts`. Every category except `promotions` is
essential/transactional in nature and tied to using the product itself; only
`promotions` is a marketing category in the NDPA sense.

**Section heading:** Notifications

**Body copy:**

> These control what Chiuba sends you. Notifications about your money, your
> groups, and your account's security are on by default because they're part
> of using Chiuba safely — but you're always in control.

Per-category toggle (all real categories: `group_contributions`, `payouts`,
`group_activity`, `low_balance`, `transaction_alerts`, `security_alerts`,
`monthly_statements`, `receipts`, `promotions`, `account_verification`,
`support_updates`) — presented with the same toggle UI, but grouped visually
so `promotions` sits under its own "Marketing" heading, distinct from the rest
under an "Account & Activity" heading, so the marketing/essential distinction
is visible in the UI, not just in this document.

**A concrete, verified mismatch to fix before launch:** today, every category
including `promotions` defaults to **on** unless a user explicitly turns it
off. For `promotions` specifically, this is backwards from what NDPA requires
for marketing consent — it should default to **off** until the user explicitly
turns it on, matching Section 3 above. See the Implementation & Verification
Guide.

---

## 5. Re-consent on policy changes

**Where this belongs:** a one-time interstitial shown the next time a user
opens the app after a material Terms of Service or Privacy Policy update,
before they can continue using the app.

**Screen title:** We've updated our terms

**Body copy:**

> We've made changes to our [Terms of Service / Privacy Policy — whichever
> changed]. Please review what's changed before continuing.

**Link:** What's changed (links to a plain-language summary of the update, not
just the full document)

**Single checkbox, unticked by default:**

> ☐ I have read and agree to the updated [Terms of Service / Privacy Policy]

**Primary button (disabled until ticked):**

> Continue
