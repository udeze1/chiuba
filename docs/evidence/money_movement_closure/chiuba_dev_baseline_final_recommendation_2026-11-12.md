# Chiuba-dev financial baseline: final recommendation — 2026-11-12

Builds on `chiuba_dev_baseline_decision_paper_2026-11-12.md`. **Nothing was closed, deleted, refunded, reconciled, altered or reclassified.** This paper only recommends; every action that would change financial history needs the founder's explicit approval. Evidence is read-only: `chiuba_dev_pending_classification_2026-11-12.json` (new, taken independently from the decision paper's queries), `chiuba_dev_verification_2026-11-12_round2.json`.

## 1. The 255 pending transactions, independently re-verified
Every one is older than 30 days (oldest 2026-08-01). **None** has a provider attempt and **none** carries a provider-outcome marker, so no real provider payment is implied by any of them.
| Class | What it is | n | Requested amount | Money moved | Ledger entry | Provider attempt | Provider outcome | Origin | Safe accounting treatment |
|---|---|---|---|---|---|---|---|---|---|
| A | claim row that was never executed | **202** | ₦12,004,731 | none | none | none | none | 201 by `ZZ_TEST` users + **1 orphan** (`ZZPAY-1785960161267`: initiator has no auth user and no profile) | Leave as is. If closure is ever approved: transition to a terminal state through the existing audited status path with the reason "never executed, test-origin"; **no ledger entry**, because nothing moved |
| B | balanced internal legs (debit = credit) but status still pending | **37** (36 payouts, 1 transfer) | ₦37,200 | between test accounts only (internal) | 2 legs each | none | none | `ZZ_TEST` users | Leave. The mismatch is a status/ledger inconsistency in test data. Completing the status is a decision about history; never fail it (the ledger shows the money moved) |
| C | customer **debited, no credit leg** | **16** withdrawals | ₦104,000 debited | out of test wallets | debit only | none | none | `ZZ_TEST` users, created 2026-08-20 to 2026-10-08 | Leave. The only class shaped like "debited, uncertain", but with no attempt and no marker it predates the recovery framework. Any refund would be a new ledger posting of test money (the administrative reversal path draws on the operating account, which would **worsen** its negative balance; an automatic provider-failure reversal is a credit with no counter-leg). Neither should be done on dev. Do not refund |
| D | anything else | 0 | | | | | | | |
Totals: 255 = 202 + 37 + 16; 254 by name prefix and 1 orphan (included in A); money affected in total ₦104,000 (C) plus ₦37,200 of internal legs (B).

## 2. Disposition policy (recommended)
1. **Test-origin records are never edited, deleted or "cleaned".** They are classified, kept as evidence that the controls flag what they should, and excluded from any production-like report.
2. **Classification is by the system marker, not by name, from now on.** The marker (design paper `test_origin_marker_design_2026-11-12.md`) marks new test accounts and their transactions; historical rows keep their name-prefix classification and are **not** back-marked (recommended).
3. **Orphaned records** (no owner, no ledger, no provider attempt) are recorded and kept. They are never a customer-money exposure; their only cost is noise, which the `pending_thresholds` control already reports as critical by design.
4. **A pending record that moved money is never failed or deleted without compensating entries** (CLAUDE.md §14): classes B and C therefore stay untouched unless the founder approves a specific, funded, audited correction.
5. **Production receives none of this.** Production must be built from the tracked baseline with the test-origin policy closed, so none of these classes can occur there.
6. **A clean slate is created by a new project, not by cleaning this one** (option C below).

## 3. Options for the founder (decision D-MF-28)
| Option | Effect | Financial consequence | Risk | Reversible? |
|---|---|---|---|---|
| **A. Leave Chiuba-dev as it is and document (recommended now)** | the 13 integrity measures, 34 findings and 255 pending stay visible | none | the dev baseline stays "attention" | n/a |
| B. Close class A (and the orphan) with an audited status action | 202 statuses change to terminal; ledger untouched | none (nothing moved); permanent audit record per row | removes the proof that the control fires on never-executed claims | not cleanly (a status change is history) |
| C. Create a new disposable developer project from the tracked baseline, with the marker installed, and use it for verification | clean launch rehearsal; also unblocks the two hosted-only tests (OW-35) | project cost and credentials (read the plan first) | an extra project to protect | yes (the project can be dropped; Chiuba-dev stays as the archive) |
| D. Funded correction of class B/C with compensating entries | statuses and balances corrected | new ledger entries drawn on the operating account | making dev look clean by moving test money | entries are permanent |
**Recommendation: A now; C when you approve the project; do not do B or D.** Exact approval wording if C: "Approve creating one new disposable developer Supabase project in the existing organisation, built from the tracked migrations only, for verification; its cost to be confirmed from the billing page first."

## 4. What the registers will say
Work register OW-44 stays **Awaiting founder decision** (recommended A, then C). Nothing is marked closed.
