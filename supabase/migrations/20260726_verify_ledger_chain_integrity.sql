-- Ledger integrity verification, mirroring events.ts's verifyChainIntegrity
-- but going further: recomputes entry_hash from stored row content (not just
-- chain linkage), so it can detect actual tampering, not only missing/
-- reordered entries.
--
-- Runs server-side in plpgsql rather than fetching rows to Node and
-- recomputing there, specifically to avoid a real precision trap: entry_hash
-- embeds extract(epoch from created_at)::TEXT at up to microsecond precision.
-- A JS Date round-tripped through JSON only carries millisecond precision, so
-- any client-side recomputation from a fetched timestamp would silently
-- diverge from the original hash on every single row — a false "tampered"
-- verdict on entirely legitimate data. Keeping the recomputation in Postgres,
-- against the live timestamptz value, sidesteps that entirely.
--
-- Entries written before the hash-reproducibility fix (deployed 2026-07-16,
-- see migration 20260725_ledger_hash_reproducibility.sql) cannot be
-- content-verified — their hash input included a clock_timestamp() value
-- that was never persisted anywhere, so no recomputation, in Postgres or
-- otherwise, can reproduce it. Those rows are marked hash_valid = NULL
-- (meaning "not verifiable", never "invalid") rather than being flagged as
-- tampered. Only chain linkage is checked for them. The cutoff below is the
-- real deployment timestamp, not the migration file's date label (this
-- project's migration filenames are sequential labels, not literal
-- wall-clock dates — using one as a runtime comparison value was a mistake
-- caught by testing this function against a deliberately tampered row
-- before shipping it).

CREATE OR REPLACE FUNCTION public.verify_ledger_chain_integrity(p_account_id uuid)
RETURNS TABLE(
  entry_id          uuid,
  entry_created_at  timestamptz,
  chain_link_valid  boolean,
  hash_valid        boolean,
  issue             text
)
LANGUAGE plpgsql
SECURITY DEFINER
AS $function$
DECLARE
  r RECORD;
  v_prev_hash TEXT := 'GENESIS';
  v_expected_hash TEXT;
  v_chain_ok BOOLEAN;
  v_hash_ok BOOLEAN;
  v_hash_checkable BOOLEAN;
  v_issue TEXT;
BEGIN
  FOR r IN
    SELECT id, account_id, transaction_id, entry_type, amount, balance_before,
           balance_after, entry_hash, previous_hash, created_at
    FROM ledger_entries
    WHERE account_id = p_account_id
    ORDER BY created_at ASC, id ASC
  LOOP
    v_chain_ok := (r.previous_hash = v_prev_hash);

    -- Rows written before the 20260725 fix cannot be content-verified —
    -- their hash timestamp was never persisted. Cut over cleanly: any row
    -- whose recomputed hash (using its own created_at) doesn't match AND
    -- predates the fix is "unverifiable", not "tampered".
    v_expected_hash := encode(digest(
      r.account_id::TEXT || ':' || r.transaction_id::TEXT || ':' || r.entry_type::TEXT || ':' ||
      r.amount::TEXT || ':' || r.balance_before::TEXT || ':' || r.balance_after::TEXT || ':' ||
      r.previous_hash || ':' || extract(epoch from r.created_at)::TEXT,
      'sha256'), 'hex');

    IF v_expected_hash = r.entry_hash THEN
      v_hash_ok := TRUE;
      v_hash_checkable := TRUE;
    ELSIF r.created_at < '2026-07-16 20:12:00+00'::timestamptz THEN
      v_hash_ok := NULL; -- not verifiable, not a tamper verdict
      v_hash_checkable := FALSE;
    ELSE
      v_hash_ok := FALSE;
      v_hash_checkable := TRUE;
    END IF;

    v_issue := NULL;
    IF NOT v_chain_ok THEN
      v_issue := 'previous_hash mismatch — chain broken, reordered, or an entry is missing';
    ELSIF v_hash_checkable AND NOT v_hash_ok THEN
      v_issue := 'entry_hash does not match recomputed value — row content was altered after insert';
    ELSIF NOT v_hash_checkable THEN
      v_issue := 'predates the hash-reproducibility fix (2026-07-16) — chain link checked, content not verifiable';
    END IF;

    entry_id         := r.id;
    entry_created_at := r.created_at;
    chain_link_valid := v_chain_ok;
    hash_valid        := v_hash_ok;
    issue             := v_issue;
    RETURN NEXT;

    v_prev_hash := r.entry_hash;
  END LOOP;
  RETURN;
END;
$function$;
