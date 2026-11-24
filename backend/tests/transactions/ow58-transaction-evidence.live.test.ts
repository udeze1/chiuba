import { describe, it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import { sql, sqlFails, code, mkUser, mkTx, fund, OP, rand } from "../helpers/w0Sql";

// OW-58 W0-B (Day 73): the transaction-evidence and privilege restrictions, proved on a real DISPOSABLE PostgreSQL (opfund_verify_v) with the EXACT proposed set installed in order:
//   20261119110000 (privileges, immutable facts, delete/truncate guards) -> 20261119115000 (reference rule) -> 20261125110000 (definer search_path hardening). Never Chiuba-dev; nothing is applied anywhere else.
// What it proves: exact column privileges of service_role on transactions, payment_references and transaction_attempts; core facts and the five metadata fact keys immutable for the table OWNER too (CG032); controlled transitions that
// must stay possible (status via the existing guards, updated_at, new metadata keys, merge updates, settlement batch, reference while never submitted); reference rule CG033; no delete or truncate of evidence; and that the legitimate writers
// (the application's service_role statements, the atomic posting functions, reconcile_fail_transaction_if_no_ledger, the status guards) still work. It does NOT prove hosted behaviour: Chiuba-dev has none of this installed.
const LOCAL = /^http:\/\/127\.0\.0\.1/.test(process.env.SUPABASE_URL ?? "");
const d = describe.skipIf(!LOCAL);
const asSvc = (q: string) => `set role service_role; ${q}`;

d("W0-B. OW-58 transaction evidence on the disposable database", () => {
  it("0 PRECONDITIONS: exact privileges, triggers and definer search paths of the proposed set", () => {
    const privs = (t: string) => sql(`select string_agg(p, ',' order by p) from unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) p where has_table_privilege('service_role','public.${t}',p)`);
    const cols = (t: string) => sql(`select coalesce(string_agg(a.attname, ',' order by a.attname),'') from pg_attribute a where a.attrelid='public.${t}'::regclass and a.attnum>0 and not a.attisdropped and has_column_privilege('service_role','public.${t}',a.attnum,'UPDATE')`);
    for (const t of ["transactions", "payment_references", "transaction_attempts"]) expect(privs(t), t).toBe("INSERT,SELECT");
    expect(cols("transactions")).toBe("metadata,reference,settlement_batch_id,status,updated_at");
    expect(cols("payment_references")).toBe("response_payload,status");
    expect(cols("transaction_attempts")).toBe("error_code,error_message,metadata,status");
    for (const r of ["anon", "authenticated", "public"]) for (const t of ["transactions", "payment_references", "transaction_attempts"])
      expect(sql(`select count(*) from unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE']) p where has_table_privilege('${r}','public.${t}',p)`), `${r} ${t}`).toBe("0");
    const trg = (n: string) => sql(`select tgenabled from pg_trigger where tgname='${n}'`);
    for (const n of ["trg_transactions_facts_immutable", "trg_transactions_no_delete", "trg_payment_references_no_delete", "trg_transaction_attempts_no_delete", "trg_transactions_no_truncate", "trg_payment_references_no_truncate", "trg_transaction_attempts_no_truncate", "trg_payment_references_columns", "trg_transaction_attempts_columns", "trg_transactions_reference_guard"]) expect(trg(n), n).toBe("O");
    for (const f of ["guard_transaction_facts", "guard_evidence_no_delete", "guard_evidence_columns", "guard_transaction_reference"]) {
      expect(sql(`select proconfig::text from pg_proc where proname='${f}'`), f).toMatch(/pg_catalog, public, pg_temp/);
      expect(sql(`select (has_function_privilege('anon', oid,'EXECUTE') or has_function_privilege('authenticated', oid,'EXECUTE') or has_function_privilege('service_role', oid,'EXECUTE'))::text from pg_proc where proname='${f}'`), f).toBe("false");
    }
  });

  describe("immutable core facts and metadata fact keys", () => {
    it("every core fact column is immutable for the OWNER (CG032) and not even grantable to service_role (permission denied)", () => {
      const u = mkUser("f1"); const t = mkTx(u.user, "withdrawal", "pending", 100, { key: `w0-${randomUUID()}` });
      const cases: Array<[string, string]> = [["id", "gen_random_uuid()"], ["transaction_type", "'deposit'"], ["total_amount", "999"], ["currency", "'USD'"], ["initiated_by", `'${randomUUID()}'`], ["created_at", "now() - interval '1 day'"], ["idempotency_key", "'changed'"]];
      for (const [col, v] of cases) {
        expect(code(`update transactions set ${col}=${v} where id='${t}'`), `owner ${col}`).toBe("CG032");
        expect(sqlFails(asSvc(`update transactions set ${col}=${v} where id='${t}'`)), `service_role ${col}`).toMatch(/permission denied/);
      }
      expect(["CG032", "42501"]).toContain(code(`update transactions set is_test_origin=true where id='${t}'`));
      expect(sql(`select total_amount||'|'||transaction_type||'|'||currency||'|'||idempotency_key from transactions where id='${t}'`)).toMatch(/^100\|withdrawal\|NGN\|w0-/);
    });
    it("the five metadata fact keys can be added once but never removed or changed; other keys stay free; merge updates that keep them work", () => {
      const u = mkUser("f2"); const acct = u.acct;
      const t = mkTx(u.user, "withdrawal", "pending", 100, { metadata: JSON.stringify({ account_id: acct, note: "a" }) });
      expect(code(`update transactions set metadata='{}'::jsonb where id='${t}'`)).toBe("CG032");                                          // removal
      expect(code(`update transactions set metadata=metadata - 'account_id' where id='${t}'`)).toBe("CG032");
      expect(code(`update transactions set metadata=jsonb_set(metadata,'{account_id}','"${randomUUID()}"') where id='${t}'`)).toBe("CG032"); // change
      expect(code(`update transactions set metadata=NULL where id='${t}'`)).not.toBe("OK");                                             // NOT NULL or the guard: never silently accepted
      expect(sql(`select metadata->>'account_id' from transactions where id='${t}'`)).toBe(acct);
      expect(code(`update transactions set metadata = metadata || '{"note":"b","extra":1}'::jsonb where id='${t}'`)).toBe("OK");           // merge keeps the fact key
      expect(code(`update transactions set metadata = jsonb_set(metadata,'{account_id}','"${acct}"') where id='${t}'`)).toBe("OK");       // same value is not a change
      for (const k of ["originalTransactionId", "chargebackCaseId", "beneficiary_user_id", "adminActorId"]) {
        expect(code(`update transactions set metadata = metadata || '{"${k}":"first"}'::jsonb where id='${t}'`), `add ${k}`).toBe("OK");
        expect(code(`update transactions set metadata = metadata || '{"${k}":"second"}'::jsonb where id='${t}'`), `change ${k}`).toBe("CG032");
        expect(code(`update transactions set metadata = metadata - '${k}' where id='${t}'`), `remove ${k}`).toBe("CG032");
      }
      expect(sqlFails(asSvc(`update transactions set metadata = metadata || '{"note":"svc"}'::jsonb, updated_at=now() where id='${t}'`))).toBe("");
      expect(sqlFails(asSvc(`update transactions set metadata='{"account_id":"x"}'::jsonb where id='${t}'`))).toMatch(/CG032/);
    });
    it("a whole-object metadata replacement that omits no fact key (the pattern of payoutEngine and referrals) is accepted; one that drops a fact key is refused", () => {
      const u = mkUser("f3"); const t = mkTx(u.user, "payout", "pending", 100, { metadata: JSON.stringify({ group_id: "g", pool_account_id: "p" }) });
      expect(code(`update transactions set metadata='{"group_id":"g","pool_account_id":"p","deducted_for_debt":5}'::jsonb where id='${t}'`)).toBe("OK");
      const t2 = mkTx(u.user, "withdrawal", "pending", 100, { metadata: JSON.stringify({ account_id: u.acct, bank_code: "058" }) });
      expect(code(`update transactions set metadata='{"account_id":"${u.acct}","bank_code":"058","beneficiary_name":"X"}'::jsonb where id='${t2}'`)).toBe("OK");   // wallet.ts re-sets account_id to the same value
      expect(code(`update transactions set metadata='{"bank_code":"058"}'::jsonb where id='${t2}'`)).toBe("CG032");
    });
  });

  describe("controlled transitions stay possible; existing status guards still decide", () => {
    it("status, updated_at, settlement_batch_id and reference (never submitted) are updatable by service_role, together", () => {
      const u = mkUser("c1"); const t = mkTx(u.user, "withdrawal", "pending", 100);
      expect(sqlFails(asSvc(`update transactions set status='processing', updated_at=now(), settlement_batch_id=NULL, reference='W0-NEW-${rand()}' where id='${t}'`))).toBe("");
      expect(sqlFails(asSvc(`update transactions set status='failed', updated_at=now() where id='${t}'`))).toBe("");
    });
    it("a successful transaction with ledger entries still cannot regress (CG030) and a reversed one is terminal; success needs a ledger entry (CG005)", () => {
      const u = mkUser("c2"); const dep = randomUUID();
      sql(`insert into transactions (id, reference, transaction_type, status, total_amount, currency) values ('${dep}','W0-DEP-${rand()}','deposit','pending',50,'NGN'); select 1 from process_ledger_credit('${u.acct}','${dep}',50,'w0'); update transactions set status='success' where id='${dep}'`);
      expect(code(`update transactions set status='failed' where id='${dep}'`)).toBe("CG030");
      const rev = mkTx(u.user, "withdrawal", "success", 10); sql(`update transactions set status='reversed' where id='${rev}'`);
      expect(code(`update transactions set status='pending' where id='${rev}'`)).toBe("CG030");
      const noLedger = mkTx(u.user, "withdrawal", "pending", 10); expect(code(`update transactions set status='success' where id='${noLedger}'`)).toBe("CG005");
    });
  });

  describe("evidence is never deleted or truncated; evidence identity is immutable", () => {
    it("DELETE is refused (CG032) for the owner and permission denied for service_role on all three tables; TRUNCATE is refused by the guard", () => {
      const u = mkUser("d1"); const t = mkTx(u.user); const pr = randomUUID(); const ta = randomUUID();
      sql(`insert into payment_references (id, transaction_id, provider, provider_reference, status) values ('${pr}','${t}','mock','PR-${rand()}','pending'); insert into transaction_attempts (id, transaction_id, attempt_number, status) values ('${ta}','${t}',1,(select (enum_range(null::${sql("select udt_name from information_schema.columns where table_name='transaction_attempts' and column_name='status'")}))[1]))`);
      for (const [tbl, id] of [["transactions", t], ["payment_references", pr], ["transaction_attempts", ta]]) {
        expect(code(`delete from ${tbl} where id='${id}'`), `owner ${tbl}`).toBe("CG032");
        expect(sqlFails(asSvc(`delete from ${tbl} where id='${id}'`)), `svc ${tbl}`).toMatch(/permission denied/);
        expect(sqlFails(asSvc(`truncate ${tbl}`)), `svc truncate ${tbl}`).toMatch(/permission denied/);
        expect(sqlFails(`truncate public.${tbl}`), `owner truncate ${tbl}`).toMatch(/not permitted|violates foreign key|cannot truncate/);
        expect(Number(sql(`select count(*) from ${tbl} where id='${id}'`)), `row survives ${tbl}`).toBe(1);
      }
    });
    it("payment_references: status and response_payload stay updatable; a set provider_reference, the transaction and the provider are immutable (owner CG032, service_role denied)", () => {
      const u = mkUser("e1"); const t = mkTx(u.user); const pr = randomUUID();
      sql(`insert into payment_references (id, transaction_id, provider, provider_reference, status) values ('${pr}','${t}','mock','PR-${rand()}','pending')`);
      expect(sqlFails(asSvc(`update payment_references set status='success', response_payload='{"ok":true}'::jsonb where id='${pr}'`))).toBe("");
      expect(sqlFails(asSvc(`update payment_references set provider_reference='OTHER' where id='${pr}'`))).toMatch(/permission denied/);
      expect(code(`update payment_references set provider_reference='OTHER' where id='${pr}'`)).toBe("CG032");
      expect(code(`update payment_references set provider='other' where id='${pr}'`)).toBe("CG032");
      expect(code(`update payment_references set transaction_id='${mkTx(u.user)}' where id='${pr}'`)).toBe("CG032");
      const pr2 = randomUUID(); sql(`insert into payment_references (id, transaction_id, provider, status) values ('${pr2}','${t}','mock','pending')`);
      expect(code(`update payment_references set provider_reference='FIRST' where id='${pr2}'`)).toBe("OK");        // an unset reference may be filled once
      expect(code(`update payment_references set provider_reference='SECOND' where id='${pr2}'`)).toBe("CG032");
    });
    it("transaction_attempts: outcome columns stay updatable; identity columns are immutable", () => {
      const u = mkUser("e2"); const t = mkTx(u.user); const ta = randomUUID(); const en = sql("select udt_name from information_schema.columns where table_name='transaction_attempts' and column_name='status'");
      sql(`insert into transaction_attempts (id, transaction_id, attempt_number, status) values ('${ta}','${t}',1,(select (enum_range(null::${en}))[1]))`);
      expect(sqlFails(asSvc(`update transaction_attempts set status=(select (enum_range(null::${en}))[2]), error_code='E1', error_message='m', metadata='{"x":1}'::jsonb where id='${ta}'`))).toBe("");
      for (const [col, v] of [["attempt_number", "9"], ["transaction_id", `'${mkTx(u.user)}'`], ["created_at", "now()"], ["id", "gen_random_uuid()"]]) {
        expect(code(`update transaction_attempts set ${col}=${v} where id='${ta}'`), `owner ${col}`).toBe("CG032");
        expect(sqlFails(asSvc(`update transaction_attempts set ${col}=${v} where id='${ta}'`)), `svc ${col}`).toMatch(/permission denied/);
      }
    });
  });

  describe("reference rule (CG033)", () => {
    const ref = (t: string, v: string | null) => `update transactions set reference=${v === null ? "NULL" : `'${v}'`} where id='${t}'`;
    it("never submitted: assigned, then renamed while pending; refused once the transaction has left pending", () => {
      const u = mkUser("r1"); const t = mkTx(u.user, "withdrawal", "pending", 50); sql(`update transactions set reference=NULL where id='${t}'`);
      expect(code(ref(t, `WDR-${rand()}`))).toBe("OK"); expect(code(ref(t, `WDR-${rand()}`))).toBe("OK");
      sql(`update transactions set status='processing' where id='${t}'`);
      expect(code(ref(t, `WDR-${rand()}`))).toBe("CG033");
      const t2 = mkTx(u.user, "withdrawal", "pending", 50); sql(`update transactions set reference=NULL where id='${t2}'`);
      sql(`update transactions set status='failed' where id='${t2}'`); expect(code(ref(t2, `WDR-${rand()}`))).toBe("OK");   // a missing reference may still be assigned (rule 4); only a SET reference is frozen once not pending
      expect(code(ref(t2, `WDR-${rand()}`))).toBe("CG033");
    });
    it("submitted to the provider (payment_references row or provider_interactions by transaction or by reference): every change, including NULL to a value and retire-by-rename, is refused", () => {
      const u = mkUser("r2"); const t = mkTx(u.user, "withdrawal", "pending", 50); sql(`update transactions set reference=NULL where id='${t}'`);
      sql(`insert into payment_references (transaction_id, provider, status) values ('${t}','mock','pending')`);
      expect(code(ref(t, "WDR-LATE"))).toBe("CG033");
      const t2 = mkTx(u.user, "withdrawal", "pending", 50); const r2 = `WDR-${rand()}`; sql(ref(t2, r2));
      sql(`insert into provider_interactions (provider, operation, mode, requested_at, outcome, transaction_id) values ('mock','transfer','mock',now(),'confirmed_success','${t2}')`);
      expect(code(ref(t2, "WDR-CHANGED"))).toBe("CG033"); expect(code(ref(t2, null))).toBe("CG033");
      const t3 = mkTx(u.user, "withdrawal", "pending", 50); const r3 = `WDR-${rand()}`; sql(ref(t3, r3));
      sql(`insert into provider_interactions (provider, operation, mode, requested_at, outcome, request_reference) values ('mock','transfer','mock',now(),'confirmed_success','${r3}')`);
      expect(code(ref(t3, "WDR-CHANGED2"))).toBe("CG033");
      expect(sql(`select reference from transactions where id='${t3}'`)).toBe(r3);
    });
  });

  describe("legitimate writers are unaffected", () => {
    it("the application's service_role statements: insert a claim, update status, merge metadata, insert payment reference and attempt, update their outcome columns", () => {
      const u = mkUser("w1"); const t = randomUUID(); const en = sql("select udt_name from information_schema.columns where table_name='transaction_attempts' and column_name='status'");
      expect(sqlFails(asSvc(`insert into transactions (id, reference, transaction_type, status, total_amount, currency, initiated_by, idempotency_key, metadata) values ('${t}','W0-SVC-${rand()}','withdrawal','pending',70,'NGN','${u.user}','svc-${t}','{"account_id":"${u.acct}"}')`))).toBe("");
      expect(sqlFails(asSvc(`update transactions set metadata = metadata || '{"reserveId":"r1"}'::jsonb, updated_at=now() where id='${t}'`))).toBe("");
      expect(sqlFails(asSvc(`insert into payment_references (transaction_id, provider, provider_reference, status) values ('${t}','mock','PR-${rand()}','success')`))).toBe("");
      expect(sqlFails(asSvc(`insert into transaction_attempts (transaction_id, attempt_number, status) values ('${t}',1,(select (enum_range(null::${en}))[1]))`))).toBe("");
      expect(sqlFails(asSvc(`update transactions set status='failed' where id='${t}'`))).toBe("");
    });
    it("reconcile_fail_transaction_if_no_ledger (definer) still fails a pending transaction without ledger entries; the atomic v2 posting functions still post, under the same installed set", () => {
      const u = mkUser("w2"); const t = mkTx(u.user, "withdrawal", "pending", 40);
      expect(sql(`select reconcile_fail_transaction_if_no_ledger('${t}')`)).toBe("failed");
      expect(sql(`select status from transactions where id='${t}'`)).toBe("failed");
      const o = mkTx(u.user, "withdrawal", "failed", 60);
      const r = sql(`select outcome||'|'||balance_after from post_reversal_credit('${u.acct}','${u.user}',60,'outward-reversal-${o}','${o}','w0','{"originalTransactionId":"${o}"}'::jsonb)`);
      expect(r).toBe("posted|60");
      const f = mkTx(u.user, "withdrawal", "success", 100); fund(u.acct, 100);
      expect(sql(`select outcome from post_fee_charge('${u.acct}','${OP()}','${u.user}',10,'outward-fee-${f}','w0','{"originalTransactionId":"${f}"}'::jsonb)`)).toBe("posted");
    });
  });
});
