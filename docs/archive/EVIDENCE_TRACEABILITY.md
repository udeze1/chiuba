# Financial Identity — Evidence Traceability (Phase 3, built 2026-08-12)

## Convention

`financial_identity_evidence.evidence_reference` is a **uuid column** (confirmed live via `information_schema.columns` before implementation — the generated `schema.ts` types map both `text` and `uuid` Postgres columns to TypeScript `string`, so this had to be verified directly against the database, not inferred from generated types). It holds the bare id of the live source row that produced the evidence's `evidence_score`. Which table that id belongs to is recovered from the evidence row's own pre-existing `source_layer` column:

| `source_layer` | Table |
|---|---|
| `trust_engine` | `trust_engine` |
| `financial_capacity` | `capacity_metrics` |
| `behavioral_signals` | `behavioral_metrics` (for `streak_record`) or `behavioral_signals` (for `default_event`/`utility_usage`) |
| `time_based_memory` | `behavioral_metrics` (for `recovery_event`) |
| `group_behavior` | `group_behavior_metrics` |

`group_completion` evidence is left `evidence_reference = null` — it's a genuine aggregate across many groups, and no single row honestly represents it.

## Row-accuracy correction (`latestValueWithSource`)

`default_event`/`utility_usage` evidence must reference the specific `behavioral_signals` row that supplied the value used in scoring — not simply the most recent signal of any kind. The existing `latestValue()` helper scans up to 100 recency-ordered rows and returns the first *non-null value for a given field*, which is frequently **not** `signals[0]` (the most recent row may have that specific field null). A new, additive `latestValueWithSource()` helper (same scan, also returns the row's `id`) is used only for these two evidence-reference lookups — `latestValue()` itself and its other ~7 call sites are unchanged.

## Point-in-time reconstruction

Never points at a `_history` row directly. Reconstruction is a downstream join against the *referenced table's own* `_history` table (the real, working `BEFORE UPDATE` triggers from `20260916_intelligence_history_trigger_repair.sql`/`20260917_intelligence_history_trigger_hardening.sql`):

```sql
SELECT * FROM {table}_history
WHERE id = {evidence_reference}
  AND valid_from <= {evidence.recorded_at}
  AND valid_to   >  {evidence.recorded_at}
```

Live-verified end-to-end (`backend/tests/financialIdentity/evidence-history-reconstruction.test.ts`): an evidence row referencing a `capacity_metrics` id, followed by a real update to that row (changing `capacity_score` from 0.5 to 0.9, firing the real history trigger), correctly reconstructs the original 0.5 value via the history join — even though the live row now shows 0.9.

## Why a bare uuid, not a typed FK-per-source-table

A single column referencing five different tables can't carry a real Postgres FK constraint. This is acceptable here because `evidence_reference` is diagnostic/audit tooling only — never joined in a scoring hot path — so the existing `source_layer` enum column (already required, already populated) doing double duty as the "which table" indicator is the smallest correct structure, not a design gap.
