import type { ReviewRows } from "./interimReview";

// The daily review's ONLY way to a database: Supabase's read-only query endpoint, which runs as supabase_read_only_user (default_transaction_read_only=on, no write privilege).
// One SELECT, one snapshot, only the fields the report uses. A bank account number leaves the database as a one-way fingerprint plus its last 4 digits.
export const REVIEW_SQL = `SELECT jsonb_build_object(
 'ran_as', current_user, 'read_only', current_setting('transaction_read_only'),
 'transactions', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'transaction_type', transaction_type, 'status', status, 'total_amount', total_amount, 'initiated_by', initiated_by, 'created_at', created_at,
     'metadata', jsonb_strip_nulls(jsonb_build_object('bank_code', metadata->>'bank_code',
       'bank_account_number', CASE WHEN coalesce(metadata->>'bank_account_number', '') <> '' THEN md5(metadata->>'bank_account_number') || right(metadata->>'bank_account_number', 4) END,
       'requiresManualReview', metadata->'requiresManualReview', 'rejectedBy', (metadata ? 'rejectedBy') OR NULL, 'releasedBy', (metadata ? 'releasedBy') OR NULL, 'cancelledBy', (metadata ? 'cancelledBy') OR NULL)))), '[]'::jsonb) FROM public.transactions),
 'amlCases', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'user_id', user_id, 'case_status', case_status, 'updated_at', updated_at)), '[]'::jsonb) FROM public.aml_cases),
 'admins', (SELECT coalesce(jsonb_agg(jsonb_build_object('user_id', u.user_id, 'role', coalesce(r.name, 'unknown'))), '[]'::jsonb) FROM public.admin_users u LEFT JOIN public.admin_roles r ON r.id = u.role_id WHERE u.is_active)
) AS review`;

/** Refuses anything the database did not itself confirm was run read-only. */
export function rowsFromResponse(body: unknown): ReviewRows {
  const r = (Array.isArray(body) ? (body[0] as { review?: unknown } | undefined)?.review : undefined) as (ReviewRows & { ran_as?: string; read_only?: string }) | undefined;
  if (!r || r.ran_as !== "supabase_read_only_user" || r.read_only !== "on") throw new Error("the database did not confirm a read-only run; nothing was produced");
  if (!Array.isArray(r.transactions) || !Array.isArray(r.amlCases) || !Array.isArray(r.admins)) throw new Error("the answer is incomplete; nothing was produced");
  return { transactions: r.transactions, amlCases: r.amlCases, admins: r.admins };
}
