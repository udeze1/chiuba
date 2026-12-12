import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { testDb } from "../helpers/targetDb";
import { processTreasuryEventOutbox, resetOutboxProbe } from "../../src/lib/treasury";

// OW-97: treasury_event_gaps_extended (20261129110000) covers the flow the OW-90 detector does not: an admin reversal whose treasury event AND intent are missing. The suspense credit is already covered by the OW-90 detector (20261129100000); the matrix proves both, and that nothing is reported twice.
// Proved on a DISPOSABLE database. Every SQL scenario runs inside a transaction that is rolled back (the result is carried out in the error text), so the database is left untouched; the detector is read-only.
const LOCAL = /^http:\/\/127\.0\.0\.1/.test(process.env.SUPABASE_URL ?? "");
const d = describe.skipIf(!LOCAL);
const PSQL = path.join(os.homedir(), "chiuba-tools", "pgsql", "bin", "psql.exe");
const ARGS = (q: string) => ["-h", "127.0.0.1", "-p", "5432", "-U", "postgres", "-d", testDb(), "-At", "-v", "ON_ERROR_STOP=1", "-c", q];
const sql = (q: string): string => execFileSync(PSQL, ARGS(q), { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).replace(/\r/g, "").trim();
const sqlFails = (q: string): string => { try { sql(q); return ""; } catch (e) { return String((e as { stderr?: unknown }).stderr ?? e); } };

const SCENARIOS = `
DO $t$ DECLARE v_u uuid; v_a uuid; r text := ''; x uuid; y uuid; n int; ad uuid;
BEGIN
  SELECT owner_id, id INTO v_u, v_a FROM accounts WHERE account_type='user_main' AND owner_type='user' AND balance >= 1000 LIMIT 1;
  SELECT id INTO ad FROM admin_users LIMIT 1;
  -- suspense credit: already covered by the OW-90 detector (20261129100000). With the enqueue trigger disabled (as if the intent was never written) the OLD detector reports it and the extension does not (no double reporting)
  EXECUTE 'ALTER TABLE public.transactions DISABLE TRIGGER trg_treasury_enqueue_intent';
  x := gen_random_uuid(); INSERT INTO transactions (id, reference, transaction_type, status, total_amount, currency, initiated_by) VALUES (x, 'GAP97-SC', 'suspense_credit', 'pending', 100, 'NGN', v_u);
  PERFORM process_ledger_credit(v_a, x, 100, 'gap97'); UPDATE transactions SET status='success' WHERE id=x;
  SELECT count(*) INTO n FROM treasury_event_gaps(now() - interval '1 day') WHERE transaction_id = x AND expected_event_type='deposit_received'; r := r || 'suspense_detected_by_ow90_detector=' || n || ';';
  SELECT count(*) INTO n FROM treasury_event_gaps_extended(now() - interval '1 day') WHERE transaction_id = x; r := r || 'suspense_not_double_reported=' || (n=0) || ';';
  EXECUTE 'ALTER TABLE public.transactions ENABLE TRIGGER trg_treasury_enqueue_intent';
  -- admin reversal: claim exists, reversal_credit event missing => DETECTED; with the event => not reported
  y := gen_random_uuid(); INSERT INTO transactions (id, reference, transaction_type, status, total_amount, currency, initiated_by) VALUES (y, 'GAP97-WD', 'withdrawal', 'success', 100, 'NGN', v_u);
  INSERT INTO transaction_reversals (org_id, transaction_id, reversed_by, reason) VALUES ((SELECT org_id FROM admin_roles LIMIT 1), y, ad, 'gap97');
  SELECT count(*) INTO n FROM treasury_event_gaps_extended(now() - interval '1 day') WHERE transaction_id = y AND expected_event_type='reversal_credit'; r := r || 'reversal_missing=' || n || ';';
  SELECT count(*) INTO n FROM treasury_event_gaps(now() - interval '1 day') WHERE transaction_id = y AND expected_event_type='reversal_credit'; r := r || 'old_detector_reversal_blind=' || (n=0) || ';';
  INSERT INTO liquidity_events (treasury_account_id, event_type, amount, reference_id, reference_type, status) SELECT id,'reversal_credit',100,y,'transaction','recorded' FROM treasury_accounts WHERE account_type='float';
  SELECT count(*) INTO n FROM treasury_event_gaps_extended(now() - interval '1 day') WHERE transaction_id = y; r := r || 'reversal_with_event=' || n || ';';
  -- the extension never reports the five flows the OW-90 detector owns (no double reporting)
  x := gen_random_uuid(); INSERT INTO transactions (id, reference, transaction_type, status, total_amount, currency, initiated_by) VALUES (x, 'GAP97-DEP', 'deposit', 'pending', 100, 'NGN', v_u);
  PERFORM process_ledger_credit(v_a, x, 100, 'gap97'); UPDATE transactions SET status='success' WHERE id=x;
  SELECT count(*) INTO n FROM treasury_event_gaps_extended(now() - interval '1 day') WHERE transaction_id = x; r := r || 'deposit_not_double_reported=' || (n=0) || ';';
  -- suspense refund: no writer in this code line, so it is NOT covered (documented limit)
  x := gen_random_uuid(); INSERT INTO transactions (id, reference, transaction_type, status, total_amount, currency, initiated_by) VALUES (x, 'GAP97-RF', 'refund', 'pending', 100, 'NGN', v_u);
  PERFORM process_ledger_credit(v_a, x, 100, 'gap97'); UPDATE transactions SET status='success' WHERE id=x;   -- a success refund: no writer emits an event for it in this code line, so no expected event is defined and the detector cannot (and does not claim to) cover it
  SELECT count(*) INTO n FROM treasury_event_gaps_extended(now() - interval '1 day') WHERE transaction_id = x; r := r || 'refund_not_covered=' || (n=0) || ';';
  RAISE EXCEPTION 'GAP97 %', r;
END $t$`;

d("OW-97: the gap detector covers the suspense credit and the admin reversal, read-only, without double reporting", () => {
  it("G0 PRECONDITION: the extension is installed", () => {
    expect(sql("select count(*) from pg_proc where proname='treasury_event_gaps_extended' and prosecdef")).toBe("1");
    expect(sql("select has_function_privilege('service_role','public.treasury_event_gaps_extended(timestamptz)','execute')::text || has_function_privilege('anon','public.treasury_event_gaps_extended(timestamptz)','execute')::text || has_function_privilege('authenticated','public.treasury_event_gaps_extended(timestamptz)','execute')::text")).toBe("truefalsefalse");
  });

  it("G1 detection matrix (rolled-back scenarios): a reversal with no event and no intent is DETECTED and the OW-90 detector is blind to it; a recorded event clears it; the suspense credit is detected by the OW-90 detector and not double reported; the suspense refund is the documented uncovered flow", () => {
    const before = sql("select (select count(*) from transactions)||'/'||(select count(*) from liquidity_events)||'/'||(select count(*) from treasury_event_outbox)||'/'||(select count(*) from ledger_entries)");
    const out = sqlFails(SCENARIOS).replace(/\r/g, ""); const line = (out.match(/GAP97 ([^\n]*)/) ?? [])[1] ?? out;
    expect(line, out.slice(0, 400)).toBe("suspense_detected_by_ow90_detector=1;suspense_not_double_reported=true;reversal_missing=1;old_detector_reversal_blind=true;reversal_with_event=0;deposit_not_double_reported=true;refund_not_covered=true;");
    expect(sql("select (select count(*) from transactions)||'/'||(select count(*) from liquidity_events)||'/'||(select count(*) from treasury_event_outbox)||'/'||(select count(*) from ledger_entries)")).toBe(before);   // rolled back: nothing was written, and the detector wrote nothing
  });

  it("G2 the recovery job includes the extended gaps in its count and its alert text, and still works where the extension is not installed (checked by the missing-function branch in code review)", async () => {
    resetOutboxProbe();
    const base = Number(sql("select count(*) from treasury_event_gaps(now() - interval '30 days')")) + Number(sql("select count(*) from treasury_event_gaps_extended(now() - interval '30 days')"));
    const r = await processTreasuryEventOutbox({ limit: 1 });
    expect(r.available).toBe(true);
    expect(r.gaps).toBe(base);
    if (base > 0) expect(r.errors.join(" | ")).toMatch(/NO treasury event and no intent/);
  });
});
