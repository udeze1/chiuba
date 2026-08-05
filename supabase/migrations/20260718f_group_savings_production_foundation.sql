-- Group Savings Production-Ready pass — schema + ledger foundation.
--
-- Nothing here redesigns existing tables' meaning. It adds what's needed for
-- the one thing that didn't exist anywhere before this migration: knowing
-- when a payment is due and whose turn it is to be paid. current_cycle was
-- set to 1 at activation and never advanced; payout_position existed on
-- group_members but nothing ever assigned it; /contribute always hardcoded
-- "on time". Everything downstream (reminders, calendar, automated removal,
-- free-rider consequences) was blocked on this.
--
-- Also adds the Emergency Fund's real ledger account. account_type already
-- had a provisioned-but-unused 'group_emergency_fund' value and transactions
-- already had a provisioned-but-unused 'emergency_fund_disbursement' type —
-- both predate this migration and are reused here, not invented.

-- ── 1. group_members: per-member cycle tracking ──────────────────────────────
-- consecutive_on_time already existed but was a bug: only ever incremented,
-- never reset on a miss, so it never actually measured a streak. Fixed in
-- application code (groups.ts), not here — no data migration needed since
-- the column's meaning is unchanged, just finally enforced correctly.
ALTER TABLE group_members
  ADD COLUMN consecutive_missed_cycles integer DEFAULT 0,
  ADD COLUMN emergency_fund_contributed bigint DEFAULT 0;

-- ── 2. group_cycles: the schedule/calendar backbone ──────────────────────────
-- One row per planned cycle (1..total_cycles_planned), generated in full at
-- activation once payout order is ranked (see rankPayoutOrder in rules.ts).
-- due_date/grace_ends_at are computed once at generation time from
-- cycle_started_at + contribution_frequency, not recomputed on every read.
CREATE TABLE group_cycles (
  id                       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id                 uuid NOT NULL REFERENCES groups(id),
  cycle_number             integer NOT NULL,
  due_date                 timestamptz NOT NULL,
  grace_ends_at            timestamptz NOT NULL,
  payout_recipient_user_id uuid REFERENCES auth.users(id),
  payout_position          integer,
  status                   text NOT NULL DEFAULT 'pending'
                             CHECK (status IN ('pending', 'collecting', 'ready', 'completed')),
  created_at               timestamptz DEFAULT now(),
  updated_at               timestamptz DEFAULT now(),
  UNIQUE (group_id, cycle_number)
);
CREATE INDEX idx_group_cycles_group_status ON group_cycles(group_id, status);

-- ── 3. group_cycle_contributions: per-member per-cycle ledger ────────────────
-- Rows are created 'pending' when a cycle opens (activation for cycle 1,
-- payout-completion for the next one) for every active member, then updated
-- by /contribute (paid_early/on_time/late) or by the missed-contribution
-- scheduler job (missed/recovered). This is what makes reminders, the
-- calendar, and automated removal simple queries instead of scans over
-- transactions.metadata.
CREATE TABLE group_cycle_contributions (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id       uuid NOT NULL REFERENCES groups(id),
  cycle_number   integer NOT NULL,
  member_id      uuid NOT NULL REFERENCES group_members(id),
  user_id        uuid NOT NULL REFERENCES auth.users(id),
  status         text NOT NULL DEFAULT 'pending'
                   CHECK (status IN ('pending', 'paid_early', 'paid_on_time', 'paid_late', 'missed', 'recovered')),
  paid_at        timestamptz,
  transaction_id uuid REFERENCES transactions(id),
  created_at     timestamptz DEFAULT now(),
  updated_at     timestamptz DEFAULT now(),
  UNIQUE (group_id, cycle_number, member_id)
);
CREATE INDEX idx_group_cycle_contributions_lookup ON group_cycle_contributions(group_id, cycle_number, status);
CREATE INDEX idx_group_cycle_contributions_user ON group_cycle_contributions(user_id);

-- ── 4. group_milestones: durable non-monetary reward records ────────────────
-- No new scoring system — populated from Trust/Group Behavioral Intelligence
-- outputs that already exist (group_behavior_metrics, metrics.ts's streak
-- logic). A durable record of what already unlocked a privilege via the
-- existing Trust gates, not a new privilege system of its own.
CREATE TABLE group_milestones (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        uuid NOT NULL REFERENCES auth.users(id),
  group_id       uuid REFERENCES groups(id),
  milestone_type text NOT NULL,
  earned_at      timestamptz DEFAULT now(),
  metadata       jsonb DEFAULT '{}'::jsonb
);
CREATE INDEX idx_group_milestones_user ON group_milestones(user_id);

-- ── 5. New event_type enum values ────────────────────────────────────────────
-- Same pattern as 20260712_add_group_and_streak_event_types.sql and
-- 20260713_add_admin_trust_support_event_types.sql.
ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'group_cycle_completed';
ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'group_fully_funded';
ALTER TYPE event_type ADD VALUE IF NOT EXISTS 'group_milestone_earned';

-- ── 6. process_group_contribution_split — new atomic RPC ────────────────────
-- Same pattern as process_wallet_transfer (ordered locking to prevent
-- deadlock, single transaction, hash-chained ledger entries) extended from
-- 2 accounts to 3: one debit (member), two credits (pool + emergency fund).
-- p_ef_amount is passed explicitly (computed in application code as
-- round(amount * 0.03)) rather than recomputed here, so p_pool_amount +
-- p_ef_amount always equals p_total_amount exactly — no rounding drift
-- between what's debited and what's credited.
CREATE OR REPLACE FUNCTION process_group_contribution_split(
  p_sender_account_id uuid,
  p_pool_account_id uuid,
  p_ef_account_id uuid,
  p_transaction_id uuid,
  p_total_amount numeric,
  p_pool_amount numeric,
  p_ef_amount numeric,
  p_description text DEFAULT 'Group contribution'
)
RETURNS TABLE(
  sender_balance_before numeric, sender_balance_after numeric,
  pool_balance_before numeric, pool_balance_after numeric,
  ef_balance_before numeric, ef_balance_after numeric
)
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_sender_balance NUMERIC; v_pool_balance NUMERIC; v_ef_balance NUMERIC;
  v_sender_after NUMERIC;   v_pool_after NUMERIC;    v_ef_after NUMERIC;
  v_sender_prev_hash TEXT;  v_pool_prev_hash TEXT;   v_ef_prev_hash TEXT;
  v_sender_hash TEXT;       v_pool_hash TEXT;        v_ef_hash TEXT;
  v_now TIMESTAMPTZ;
  v_now_epoch TEXT;
  v_ids uuid[];
BEGIN
  IF p_pool_amount + p_ef_amount != p_total_amount THEN
    RAISE EXCEPTION 'Split amounts must sum to total: % + % != %', p_pool_amount, p_ef_amount, p_total_amount;
  END IF;

  -- Deadlock-safe ordered locking across all 3 accounts (same principle as
  -- process_wallet_transfer's 2-account ordering, extended to 3).
  v_ids := ARRAY(SELECT unnest(ARRAY[p_sender_account_id, p_pool_account_id, p_ef_account_id]) ORDER BY 1);
  PERFORM 1 FROM accounts WHERE id = v_ids[1] FOR UPDATE;
  PERFORM 1 FROM accounts WHERE id = v_ids[2] FOR UPDATE;
  PERFORM 1 FROM accounts WHERE id = v_ids[3] FOR UPDATE;

  SELECT balance INTO v_sender_balance FROM accounts WHERE id = p_sender_account_id;
  SELECT balance INTO v_pool_balance   FROM accounts WHERE id = p_pool_account_id;
  SELECT balance INTO v_ef_balance     FROM accounts WHERE id = p_ef_account_id;

  IF v_sender_balance IS NULL THEN RAISE EXCEPTION 'Sender account not found'; END IF;
  IF v_pool_balance   IS NULL THEN RAISE EXCEPTION 'Pool account not found'; END IF;
  IF v_ef_balance     IS NULL THEN RAISE EXCEPTION 'Emergency fund account not found'; END IF;
  IF v_sender_balance < p_total_amount THEN RAISE EXCEPTION 'Insufficient funds'; END IF;

  v_sender_after := v_sender_balance - p_total_amount;
  v_pool_after   := v_pool_balance   + p_pool_amount;
  v_ef_after     := v_ef_balance     + p_ef_amount;
  v_now          := clock_timestamp();
  v_now_epoch    := extract(epoch from v_now)::TEXT;

  SELECT entry_hash INTO v_sender_prev_hash FROM ledger_entries WHERE account_id = p_sender_account_id ORDER BY created_at DESC LIMIT 1;
  SELECT entry_hash INTO v_pool_prev_hash   FROM ledger_entries WHERE account_id = p_pool_account_id   ORDER BY created_at DESC LIMIT 1;
  SELECT entry_hash INTO v_ef_prev_hash     FROM ledger_entries WHERE account_id = p_ef_account_id     ORDER BY created_at DESC LIMIT 1;
  IF v_sender_prev_hash IS NULL THEN v_sender_prev_hash := 'GENESIS'; END IF;
  IF v_pool_prev_hash   IS NULL THEN v_pool_prev_hash   := 'GENESIS'; END IF;
  IF v_ef_prev_hash     IS NULL THEN v_ef_prev_hash     := 'GENESIS'; END IF;

  v_sender_hash := encode(digest(p_sender_account_id::TEXT || ':' || p_transaction_id::TEXT || ':debit:'  || p_total_amount::TEXT || ':' || v_sender_balance::TEXT || ':' || v_sender_after::TEXT || ':' || v_sender_prev_hash || ':' || v_now_epoch, 'sha256'), 'hex');
  v_pool_hash   := encode(digest(p_pool_account_id::TEXT   || ':' || p_transaction_id::TEXT || ':credit:' || p_pool_amount::TEXT   || ':' || v_pool_balance::TEXT   || ':' || v_pool_after::TEXT   || ':' || v_pool_prev_hash   || ':' || v_now_epoch, 'sha256'), 'hex');
  v_ef_hash     := encode(digest(p_ef_account_id::TEXT     || ':' || p_transaction_id::TEXT || ':credit:' || p_ef_amount::TEXT     || ':' || v_ef_balance::TEXT     || ':' || v_ef_after::TEXT     || ':' || v_ef_prev_hash     || ':' || v_now_epoch, 'sha256'), 'hex');

  INSERT INTO ledger_entries (account_id, transaction_id, entry_type, amount, balance_before, balance_after, currency, description, entry_hash, previous_hash, created_at)
  VALUES (p_sender_account_id, p_transaction_id, 'debit', p_total_amount, v_sender_balance, v_sender_after, 'NGN', p_description, v_sender_hash, v_sender_prev_hash, v_now);
  INSERT INTO ledger_entries (account_id, transaction_id, entry_type, amount, balance_before, balance_after, currency, description, entry_hash, previous_hash, created_at)
  VALUES (p_pool_account_id, p_transaction_id, 'credit', p_pool_amount, v_pool_balance, v_pool_after, 'NGN', p_description, v_pool_hash, v_pool_prev_hash, v_now);
  INSERT INTO ledger_entries (account_id, transaction_id, entry_type, amount, balance_before, balance_after, currency, description, entry_hash, previous_hash, created_at)
  VALUES (p_ef_account_id, p_transaction_id, 'credit', p_ef_amount, v_ef_balance, v_ef_after, 'NGN', 'Emergency fund contribution (3%)', v_ef_hash, v_ef_prev_hash, v_now);

  UPDATE accounts SET balance = v_sender_after, updated_at = now() WHERE id = p_sender_account_id;
  UPDATE accounts SET balance = v_pool_after,   updated_at = now() WHERE id = p_pool_account_id;
  UPDATE accounts SET balance = v_ef_after,     updated_at = now() WHERE id = p_ef_account_id;

  RETURN QUERY SELECT v_sender_balance, v_sender_after, v_pool_balance, v_pool_after, v_ef_balance, v_ef_after;
END;
$$;

-- ── 7. create_group_with_pool — extended to also create the emergency fund
--       account and set total_cycles_planned atomically ────────────────────
-- Same signature (backward compatible) — just more work inside the same
-- transaction, so group creation still either fully succeeds or fully fails,
-- no orphaned partial state. total_cycles_planned = p_max_members is the
-- standard ROSCA assumption (one full rotation = one payout per member) —
-- the same assumption payoutAmount = contribution_amount x member_count
-- already makes in groups.ts.
CREATE OR REPLACE FUNCTION create_group_with_pool(
  p_group_id uuid, p_name text, p_created_by uuid, p_contribution_amount numeric,
  p_frequency text, p_max_members integer, p_start_date text,
  p_pool_account_number text, p_invite_code text, p_visibility text DEFAULT 'private'::text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
  INSERT INTO public.groups (
    id, name, created_by, contribution_amount, contribution_frequency,
    max_members, start_date, invite_code, visibility, status, current_member_count,
    total_cycles_planned
  ) VALUES (
    p_group_id, p_name, p_created_by,
    p_contribution_amount, p_frequency::public.contribution_frequency,
    p_max_members, p_start_date::date, p_invite_code,
    p_visibility::public.group_visibility, 'forming', 1,
    p_max_members
  );

  INSERT INTO public.accounts (
    account_number, account_type, owner_type, owner_id,
    balance, currency, account_status, label
  ) VALUES (
    p_pool_account_number, 'group_pool', 'group', p_group_id,
    0, 'NGN', 'active', p_name || ' — Pool'
  );

  INSERT INTO public.accounts (
    account_number, account_type, owner_type, owner_id,
    balance, currency, account_status, label
  ) VALUES (
    'EF' || p_pool_account_number, 'group_emergency_fund', 'group', p_group_id,
    0, 'NGN', 'active', p_name || ' — Emergency Fund'
  );

  INSERT INTO public.group_members (
    group_id, user_id, role, status, joined_at
  ) VALUES (
    p_group_id, p_created_by, 'leader', 'active', NOW()
  );
END;
$$;
