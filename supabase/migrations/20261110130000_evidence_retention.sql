-- Configurable evidence retention, legal holds and erasure (decision D-AUD-06). EXTENDS the existing data_retention_policies table; no money table is touched and no ledger or transaction row is ever erased.
-- Honest status: every period below is a PROVISIONAL baseline (five years minimum for financial and audit evidence) that REQUIRES qualified legal / compliance confirmation against Nigerian law, CBN
-- requirements and any other regulator before production. Nothing here invents a legal obligation, and nothing deletes data on a schedule: the framework records the policy, enforces holds, and performs
-- ONE narrowly-scoped operation (anonymising a customer's personal contact / profile data) under two-person approval.
--   data_retention_policies   + data_class, minimum_retention_days (provisional), provisional, legal_review_status, personal_data (may be anonymised on lawful request), updated_by / updated_at, notes
--   legal_holds               a hold on a customer, a transaction, a group or all evidence: while active, nothing about the scope may be erased
--   erasure_operations        the record of every erasure: who requested, who approved (a different person), the plan and the result as COUNTS only (never the erased values)
--   plan_erasure()            read-only: what would be anonymised, what must be retained, and what blocks it (hold, open money, open compliance case, retention)
--   execute_erasure()         atomic: re-checks the plan, anonymises only the listed personal columns, records the operation and an audit row; never touches ledger, transactions, accounts or evidence
--   reapply_erasures()        after a backup RESTORE the erased personal data would reappear from the backup: this re-applies every completed erasure
-- ROLLBACK: supabase/proposed/20261110130000_evidence_retention.down.sql
BEGIN;

ALTER TABLE public.data_retention_policies
  ADD COLUMN IF NOT EXISTS data_class text CHECK (data_class IS NULL OR data_class IN ('financial_record', 'audit_evidence', 'security_event', 'operational_error', 'application_log', 'personal_data')),
  ADD COLUMN IF NOT EXISTS minimum_retention_days integer CHECK (minimum_retention_days IS NULL OR minimum_retention_days >= 0),
  ADD COLUMN IF NOT EXISTS provisional boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS legal_review_status text NOT NULL DEFAULT 'unconfirmed' CHECK (legal_review_status IN ('unconfirmed', 'in_review', 'confirmed')),
  ADD COLUMN IF NOT EXISTS personal_data boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS notes text,
  ADD COLUMN IF NOT EXISTS updated_by uuid,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz;

-- provisional classification of the records that matter (idempotent; existing rows are updated only where the class is still unset)
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('ledger_entries',           'financial_record', 1826, 'Append-only ledger: never erased, not even on a customer erasure request.'),
    ('transactions',             'financial_record', 1826, 'Financial record: retained; personal context on it is minimised, the record itself is kept.'),
    ('str_reports',              'financial_record', 1826, 'Regulatory report: retained.'),
    ('aml_cases',                'financial_record', 1826, 'Compliance case: retained; also blocks erasure of the subject while open.'),
    ('audit_logs',               'audit_evidence',   1826, 'Append-only audit trail: retained; contains no credentials and only masked identifiers.'),
    ('admin_actions',            'audit_evidence',   1826, 'Staff action record: retained.'),
    ('events',                   'audit_evidence',   1826, 'Hash-chained business event store: retained.'),
    ('provider_interactions',    'audit_evidence',   1826, 'Provider request / response evidence (redacted): retained.'),
    ('audit_discrepancies',      'audit_evidence',   1826, 'Findings about missing / unknown outcomes: retained.'),
    ('security_events',          'security_event',    730, 'Provisional: security-relevant events (lockouts, recovery, device changes) are kept in audit_logs; this horizon is a placeholder for review.'),
    ('operational_errors',       'operational_error',  365, 'Provisional: unhandled-error records and evidence_capture_failures; confirm.'),
    ('application_logs',         'application_log',     90, 'Provisional: ordinary process logs outside the database; confirm.'),
    ('profiles',                 'personal_data',      NULL, 'Personal profile data: may be anonymised on a lawful request when no hold / open money / open case applies.'),
    ('users',                    'personal_data',      NULL, 'Contact identifiers: may be anonymised on a lawful request; the id stays (the ledger refers to it).')
  ) AS t(data_type, data_class, days, note) LOOP
    IF EXISTS (SELECT 1 FROM public.data_retention_policies WHERE data_type = r.data_type) THEN
      UPDATE public.data_retention_policies SET data_class = COALESCE(data_class, r.data_class), minimum_retention_days = COALESCE(minimum_retention_days, r.days), notes = COALESCE(notes, r.note),
             personal_data = (r.data_class = 'personal_data'), updated_at = COALESCE(updated_at, now())
       WHERE data_type = r.data_type;
    ELSE
      INSERT INTO public.data_retention_policies (data_type, retention_period_days, action_on_expiry, data_class, minimum_retention_days, notes, personal_data, updated_at)
      VALUES (r.data_type, NULL, CASE WHEN r.data_class = 'personal_data' THEN 'anonymise_on_request' ELSE 'retain_until_reviewed' END, r.data_class, r.days, r.note, r.data_class = 'personal_data', now());
    END IF;
  END LOOP;
END $$;

-- ── legal holds ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.legal_holds (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scope_type   text NOT NULL CHECK (scope_type IN ('user', 'transaction', 'group', 'all_evidence')),
  scope_id     uuid,
  reason       text NOT NULL CHECK (length(btrim(reason)) >= 10),
  reference    text,
  status       text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'released')),
  placed_by    uuid NOT NULL,
  placed_at    timestamptz NOT NULL DEFAULT now(),
  released_by  uuid,
  released_at  timestamptz,
  release_reason text,
  CHECK ((scope_type = 'all_evidence') = (scope_id IS NULL)),
  CHECK ((status = 'released') = (released_at IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS legal_holds_active_idx ON public.legal_holds (scope_type, scope_id) WHERE status = 'active';
ALTER TABLE public.legal_holds ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.legal_holds FROM PUBLIC, anon, authenticated;

-- ── erasure record (counts only, never the erased values) ───────────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.erasure_operations (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subject_user_id uuid NOT NULL,
  status          text NOT NULL CHECK (status IN ('blocked', 'completed')),
  blocked_reasons text[],
  requested_by    uuid NOT NULL,
  approved_by     uuid,
  reason          text NOT NULL,
  plan            jsonb,
  result          jsonb,                        -- {table: rows_anonymised}: counts only
  created_at      timestamptz NOT NULL DEFAULT now(),
  completed_at    timestamptz,
  CHECK (status <> 'completed' OR (approved_by IS NOT NULL AND approved_by <> requested_by))      -- two different people
);
CREATE INDEX IF NOT EXISTS erasure_operations_subject_idx ON public.erasure_operations (subject_user_id, status);
ALTER TABLE public.erasure_operations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.erasure_operations FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_erasure_operations_append_only ON public.erasure_operations;
CREATE TRIGGER trg_erasure_operations_append_only BEFORE UPDATE OR DELETE ON public.erasure_operations FOR EACH ROW EXECUTE FUNCTION public.audit_block_mutation();

-- ── what blocks an erasure ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.erasure_blockers(p_user_id uuid)
RETURNS text[]
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE b text[] := ARRAY[]::text[];
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.users WHERE id = p_user_id) THEN RETURN ARRAY['subject_not_found']; END IF;
  IF EXISTS (SELECT 1 FROM public.legal_holds h WHERE h.status = 'active' AND (h.scope_type = 'all_evidence' OR (h.scope_type = 'user' AND h.scope_id = p_user_id)
        OR (h.scope_type = 'transaction' AND h.scope_id IN (SELECT id FROM public.transactions WHERE initiated_by = p_user_id)))) THEN b := array_append(b, 'legal_hold'::text); END IF;
  IF EXISTS (SELECT 1 FROM public.accounts WHERE owner_id = p_user_id AND owner_type = 'user' AND balance <> 0) THEN b := array_append(b, 'non_zero_balance'::text); END IF;
  IF EXISTS (SELECT 1 FROM public.transactions WHERE initiated_by = p_user_id AND status = 'pending') THEN b := array_append(b, 'transaction_in_flight'::text); END IF;
  IF EXISTS (SELECT 1 FROM public.aml_cases WHERE user_id = p_user_id AND case_status NOT IN ('closed', 'dismissed', 'resolved')) THEN b := array_append(b, 'open_compliance_case'::text); END IF;
  IF EXISTS (SELECT 1 FROM public.str_reports WHERE user_id = p_user_id) THEN b := array_append(b, 'regulatory_report_on_file'::text); END IF;
  IF EXISTS (SELECT 1 FROM public.audit_discrepancies WHERE subject_user_id = p_user_id AND status <> 'resolved') THEN b := array_append(b, 'open_audit_discrepancy'::text); END IF;
  IF EXISTS (SELECT 1 FROM public.account_recovery_cases WHERE user_id = p_user_id AND status IN ('pending', 'approved')) THEN b := array_append(b, 'open_recovery_case'::text); END IF;
  RETURN b;
END;
$$;

CREATE OR REPLACE FUNCTION public.plan_erasure(p_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE blockers text[] := public.erasure_blockers(p_user_id);
BEGIN
  RETURN jsonb_build_object(
    'subject_user_id', p_user_id, 'blocked', cardinality(blockers) > 0, 'blockers', to_jsonb(blockers),
    'will_anonymise', jsonb_build_object('users', ARRAY['phone_number', 'email'], 'profiles', ARRAY['full_name', 'date_of_birth', 'gender', 'address', 'profile_image_url', 'occupation', 'phone_number']),
    'will_retain', jsonb_build_object(
      'ledger_entries_and_transactions', 'financial records are never erased (provisional 5-year minimum, legal confirmation required)',
      'audit_logs_admin_actions_events_provider_interactions', 'append-only evidence; holds no credentials and only masked identifiers',
      'bvn_hash_nin_hash', 'one-way hashes kept for duplicate-identity and fraud prevention pending a legal decision (not erased by this operation)'),
    'rows', jsonb_build_object('users', (SELECT count(*) FROM public.users WHERE id = p_user_id), 'profiles', (SELECT count(*) FROM public.profiles WHERE user_id = p_user_id)));
END;
$$;

-- the one anonymisation, shared by execute_erasure and reapply_erasures; touches ONLY these personal columns
CREATE OR REPLACE FUNCTION public.anonymise_personal_data(p_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE u integer; p integer; ph text := 'deleted-' || p_user_id::text;
BEGIN
  UPDATE public.users SET phone_number = ph, email = NULL WHERE id = p_user_id AND (phone_number IS DISTINCT FROM ph OR email IS NOT NULL); GET DIAGNOSTICS u = ROW_COUNT;
  UPDATE public.profiles SET full_name = NULL, date_of_birth = NULL, gender = NULL, address = NULL, profile_image_url = NULL, occupation = NULL, phone_number = ph
   WHERE user_id = p_user_id AND (full_name IS NOT NULL OR date_of_birth IS NOT NULL OR gender IS NOT NULL OR address IS NOT NULL OR profile_image_url IS NOT NULL OR occupation IS NOT NULL OR phone_number IS DISTINCT FROM ph); GET DIAGNOSTICS p = ROW_COUNT;
  RETURN jsonb_build_object('users', u, 'profiles', p);
END;
$$;

CREATE OR REPLACE FUNCTION public.execute_erasure(p_user_id uuid, p_requested_by uuid, p_approved_by uuid, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE blockers text[]; plan jsonb; res jsonb; op uuid;
BEGIN
  IF p_reason IS NULL OR length(btrim(p_reason)) < 10 THEN RETURN jsonb_build_object('outcome', 'reason_required'); END IF;
  IF p_requested_by IS NULL OR p_approved_by IS NULL OR p_requested_by = p_approved_by THEN RETURN jsonb_build_object('outcome', 'two_different_people_required'); END IF;
  PERFORM 1 FROM public.users WHERE id = p_user_id FOR UPDATE;
  blockers := public.erasure_blockers(p_user_id); plan := public.plan_erasure(p_user_id);
  IF cardinality(blockers) > 0 THEN
    INSERT INTO public.erasure_operations (subject_user_id, status, blocked_reasons, requested_by, reason, plan) VALUES (p_user_id, 'blocked', blockers, p_requested_by, p_reason, plan) RETURNING id INTO op;
    INSERT INTO public.audit_logs (action, outcome, actor_type, actor_id, user_id, entity_type, entity_id, source, reason, metadata) VALUES ('erasure_blocked', 'rejected', 'staff', p_requested_by, p_user_id, 'erasure_operation', op, 'api', array_to_string(blockers, ','), '{}'::jsonb);
    RETURN jsonb_build_object('outcome', 'blocked', 'blockers', to_jsonb(blockers), 'operation_id', op);
  END IF;
  res := public.anonymise_personal_data(p_user_id);
  INSERT INTO public.erasure_operations (subject_user_id, status, requested_by, approved_by, reason, plan, result, completed_at) VALUES (p_user_id, 'completed', p_requested_by, p_approved_by, p_reason, plan, res, now()) RETURNING id INTO op;
  INSERT INTO public.audit_logs (action, outcome, actor_type, actor_id, user_id, entity_type, entity_id, source, reason, after_state) VALUES ('erasure_completed', 'succeeded', 'staff', p_approved_by, p_user_id, 'erasure_operation', op, 'api', p_reason, jsonb_build_object('rows_anonymised', res, 'requested_by', p_requested_by));
  RETURN jsonb_build_object('outcome', 'completed', 'operation_id', op, 'rows_anonymised', res);
END;
$$;

-- after restoring a backup taken BEFORE an erasure, the erased personal data is back: re-apply every completed erasure (idempotent)
CREATE OR REPLACE FUNCTION public.reapply_erasures()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE r record; n integer := 0; touched integer := 0; res jsonb;
BEGIN
  FOR r IN SELECT DISTINCT subject_user_id FROM public.erasure_operations WHERE status = 'completed' LOOP
    res := public.anonymise_personal_data(r.subject_user_id); n := n + 1; touched := touched + COALESCE((res->>'users')::int, 0) + COALESCE((res->>'profiles')::int, 0);
  END LOOP;
  IF touched > 0 THEN INSERT INTO public.audit_logs (action, outcome, actor_type, source, entity_type, reason, metadata) VALUES ('erasures_reapplied_after_restore', 'succeeded', 'system', 'system', 'erasure_operation', 'personal data that reappeared from a backup was anonymised again', jsonb_build_object('subjects', n, 'rows', touched)); END IF;
  RETURN jsonb_build_object('subjects_checked', n, 'rows_anonymised_again', touched);
END;
$$;

REVOKE ALL ON FUNCTION public.erasure_blockers(uuid), public.plan_erasure(uuid), public.anonymise_personal_data(uuid), public.execute_erasure(uuid, uuid, uuid, text), public.reapply_erasures() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.erasure_blockers(uuid), public.plan_erasure(uuid), public.anonymise_personal_data(uuid), public.execute_erasure(uuid, uuid, uuid, text), public.reapply_erasures() TO service_role;

COMMIT;
