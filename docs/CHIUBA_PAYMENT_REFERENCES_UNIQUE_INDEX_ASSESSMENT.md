# payment_references unique index: assessment (read-only, 2026-11-29)

Nothing was created or changed. Evidence is from SELECT queries on Chiuba-dev and a read of the application source in the Treasury lineage (c221379).

## 1. The proposal
From the stale 2026-10-25 ledger-integrity proposal (`supabase/proposed/20261026000000_ledger_integrity_guards.sql`, step 4b, marked "OPTIONAL (delete if unwanted)"; deliberately not carried into the promoted `20261111110000`):

\`\`\`sql
CREATE UNIQUE INDEX IF NOT EXISTS payment_references_provider_reference_key
  ON public.payment_references (provider, provider_reference)
  WHERE provider_reference IS NOT NULL;
\`\`\`
- **Columns:** provider and provider_reference. **Scope:** unique per provider (not global across providers), and partial: rows with a NULL reference are excluded. PostgreSQL already treats NULLs as distinct in a unique index, so the predicate only documents intent. The file's own comment says every insert ignores its error, so a violation can only drop a duplicate reference record, never fail a payment.

## 2. What exists today
| Fact | Evidence |
|---|---|
| Table has only its primary key and a foreign key to transactions; **no uniqueness on the provider reference, and none on transaction_id** | indexes: `payment_references_pkey`; constraints: pkey, `transaction_id_fkey` |
| 200 rows, all provider `vfd` (the mock provider), 200 distinct references, 0 NULL or blank, 0 duplicate (provider, reference) pairs, 0 duplicate references globally, exactly one row per transaction (200 transactions) | duplicate analysis |
| All 200 are status `success` | status counts |
| Reference shapes: VFD-MO (114), VFD-AI (45), VFD-DE (27), SUSP-T (6, suspense), VFD-DA (4) | prefix counts |
| Equivalent uniqueness elsewhere: `transactions.idempotency_key` is unique (guards duplicate requests, not duplicate provider references); `provider_webhook_events` has non-unique indexes on (provider, provider_reference, received_at) and (provider, body_sha256) | index catalog |

## 3. What the application assumes
- **Webhook matching** reads `payment_references` with `.eq("provider_reference", ...).maybeSingle()` (`routes/webhooks.ts`). `maybeSingle` returns an ERROR when more than one row matches, so the code silently assumes uniqueness that the database does not enforce.
- **Creation sites** (`outwardPayments.ts`, `wallet.ts`, `utilities.ts`, `withdrawalRelease.ts`, `webhooks.ts`) mostly check "is there already a row for this transaction?" and then insert. That is a check-then-insert with no database backstop: two concurrent deliveries for the same transaction could each insert a row with the same provider reference.
- **Retries by design** reuse the row for the same transaction (they update it) rather than inserting a second one, so legitimate retries do not create duplicates.
- Inserts ignore their errors, so a rejected duplicate would be dropped silently (the original row remains), which is the desired outcome for a true duplicate.

## 4. Could the index block a legitimate flow?
- With the data and flows above: no. No duplicates exist, and the flows reuse the row for a transaction.
- **Unknown, and it is the real risk:** how the REAL provider assigns references. If VFD reuses one reference for related events (for example a transfer and its reversal), a second insert under the same (provider, reference) would be rejected and its evidence silently lost. All 200 existing rows come from the mock provider, so the data says nothing about this. The real VFD webhook field semantics are still blocked on sandbox access.
- A less provider-dependent alternative is uniqueness on `transaction_id` (one reference row per transaction), which matches what the code already does; it would not protect against two different transactions sharing a reference, which is what webhook matching needs.

## 5. Necessity for initial launch
Valuable once a real provider is live (it makes the webhook-matching assumption true by construction and closes a check-then-insert race), but it cannot be sized safely before the provider's reference semantics are known. It is **not needed for any of the six installation candidates** and nothing depends on it.

## 6. Recommendation
**DEFER** (not "not required"): decide it at the payment-verification review (Pillar 2), after VFD answers the reference-uniqueness question. It never blocks other installation. No decision is requested from the founder now. When the VFD answer arrives the choice will be: (a) unique on (provider, provider_reference) if references are unique per event, or (b) unique on transaction_id plus a non-unique lookup with explicit multi-row handling if not.
