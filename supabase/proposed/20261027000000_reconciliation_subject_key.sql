-- Reconciliation findings: a real subject key column                         PROPOSED, NOT APPLIED
--
-- Today the subject of a finding that is not tied to a transaction (an account, a group, a debt, a reserve, a Suspense
-- item) is stored as a trailing " [subject=...]" marker in reconciliation_mismatches.description, because the table has no
-- column for it. This adds the column and a partial unique index, so de-duplication of OPEN findings is enforced by the
-- database, not only by the application. Nothing is deleted or rewritten.
--
-- Before applying: the 4,363 open findings predate the marker, so the unique index would fail on duplicates. Either
-- resolve / triage them first (docs/RECONCILIATION_TRIAGE_AND_OPERATIONS.md), or create the index only over rows created
-- after the application started writing subject_key (the WHERE clause below does this).

ALTER TABLE public.reconciliation_mismatches ADD COLUMN IF NOT EXISTS subject_key text;

-- Backfill from the marker the application writes today (only rows that carry one).
UPDATE public.reconciliation_mismatches
   SET subject_key = substring(description from '\[subject=([^\]]+)\]')
 WHERE subject_key IS NULL AND description LIKE '%[subject=%';

-- One OPEN finding per (type, subject). Rows without a subject key (older rows) are exempt.
CREATE UNIQUE INDEX IF NOT EXISTS reconciliation_mismatches_one_open_per_subject
  ON public.reconciliation_mismatches (issue_type, subject_key)
  WHERE resolved = false AND subject_key IS NOT NULL;
