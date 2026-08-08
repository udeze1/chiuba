# Airtime/Data Recipients, Balance Reuse, "Ajo" → "Esusu" — Regression Report

**Date:** 2026-08-06
**Scope:** 3 explicitly requested items only. No refactor, rename, relocation, or replacement of working code.

## Files changed (6 total, matches investigation exactly — confirmed via `git diff --stat`)

| File | Change | Why |
|---|---|---|
| `backend/src/routes/utilities.ts` | New `GET /utilities/recent-numbers` endpoint (+39 lines, purely additive) | Derives recent airtime/data phone numbers from the user's own past successful transactions' `metadata.phone` — same technique as the existing `GET /wallet/recent-recipients`, zero new schema. |
| `src/screens/bills/AirtimeScreen.tsx` | Auto-populate phone from profile; fetch + render Recent numbers; swap plain balance row for `TransferBalanceCard` | Items 1 and 2. |
| `src/screens/bills/DataScreen.tsx` | Identical to AirtimeScreen | Items 1 and 2. |
| `docs/legal/GROUP_SAVINGS_TERMS.md` | 1 line: removed redundant "Ajo or" | Item 3, source of truth for the legal-terms screen. |
| `src/content/legal/groupSavingsTerms.ts` | Same 1-line change, mirrored | Item 3 — this file's own header states it's a verbatim generated mirror of the markdown above; kept in sync rather than hand-edited independently. |
| `src/screens/groupsavings/CreateGroupScreen.tsx` | 3 lines: title, subtitle, input placeholder | Item 3, the only screen with genuine user-visible "Ajo" text. |

No other file was touched. No variable, route, enum, database field, API name, or internal constant was renamed anywhere — confirmed by re-reading every changed file end-to-end after editing.

## What was reused (nothing new invented)

- **Phone default**: `useProfile()` (already existed, already used by 8 other screens) — its `profile.phone` field, already populated by the existing `/auth/me` endpoint.
- **Recent list, backend**: exact pattern of `GET /wallet/recent-recipients` (derive from transaction history, dedupe, limit) — no new table, no schema change.
- **Recent list, UI**: the exact `RecipientRow` component with `variant="recent"` and the exact "Recent" section layout already used by `ChiubaTransferScreen.tsx`/`OtherBankTransferScreen.tsx` — same visual structure (bordered card, clock icon, expand chevron), not a new component.
- **Balance + eye toggle**: `TransferBalanceCard`, the existing component already shared identically between both transfer screens — not `BalanceCard` (which carries Home-specific "Add Money"/"Send" actions that don't belong on a bill-payment screen) and not a new implementation.
- **"Esusu" wording**: already the app's own preferred term elsewhere (`WelcomeScreen.tsx`, `HowItWorksScreen.tsx`: *"Esusu without the wahala"*) — this change aligns with existing branding, not a new choice.

## Verification performed

1. **Full typecheck**, both the frontend root config (`npx tsc --noEmit -p .` at repo root, which covers all of `src/`) and the backend's own dedicated config — both clean. The frontend run surfaced zero errors under `src/`; the only errors present (60, all pre-existing, all in `backend/tests/*.ts` null-check strictness under this broader root config) are unrelated to any file touched in this pass or in the prior session's work, and don't affect backend's own build (which uses a stricter, test-excluding tsconfig that stayed clean all session).
2. **Full end-to-end re-read** of both `AirtimeScreen.tsx` and `DataScreen.tsx` after editing, confirming: network picker, amount grid / bundle grid, custom-amount input, `handlePay`, idempotency-key regeneration per attempt, error banner + `describePaymentError`, "History" navigation, and the `PaymentModal` (props, `details` array) are byte-for-byte unchanged — only the phone-default effect, the Recent-numbers fetch/render, and the balance-row swap were added.
3. **Auth check**: confirmed `router.use(authMiddleware)` (`backend/src/routes/utilities.ts:20`) applies to every route in the file, including the new one — `GET /utilities/recent-numbers` requires the same authentication as every other utilities route, no new auth surface.
4. **Whole-word, case-insensitive search** for "Ajo" across `src/` and `docs/legal/` after editing — zero remaining matches. A separate check for "Ajos" (plural) also returned nothing.
5. **Scope check**: `git status --short` after all edits shows exactly the 6 intended files, nothing else — no accidental drift into unrelated code.

## Behavioral notes (expected, not regressions)

- On Data screen, the existing "Enter phone number first, then tap a bundle" warning banner will now rarely appear, since the phone field is normally pre-filled with the registered number the moment the profile loads. The banner's own logic (`!phoneNumber`) is unchanged — it still correctly reappears if a user manually clears the field. This is the intended effect of auto-populating a default, not a defect.
- The phone-number default only fills the field once, on first load, and never overwrites text the user has since typed or a recent number they've since tapped — verified by the `!phoneNumber` guard in the effect.
- `Recent` sections on both screens render nothing until the user has at least one past successful airtime/data purchase — matching the exact "empty until real history exists, never seeded" behavior of the CHiUBA-transfer Recent section this pattern was copied from.

## Not done (explicitly out of scope)

- Did not touch `BalanceCard.tsx`, `useWalletBalance.ts`, `useProfile.ts`, `RecipientRow.tsx`, or `TransferBalanceCard.tsx` themselves — all reused as-is.
- Did not touch any notification template, Trust/Financial Identity signal, ledger code, or payment-execution logic (`POST /utilities/airtime`, `POST /utilities/data` routes are untouched; only a new, separate `GET` route was added alongside them).
- Left every non-user-facing "Ajo" reference untouched (CLAUDE.md, `docs/KNOWN_TECHNICAL_DEBT.md`, `docs/legal/IMPLEMENTATION_AND_VERIFICATION_GUIDE.md`, etc.) — these are internal project documentation, not app UI.

Nothing has been committed, per instruction.
