import { localPsql } from "./operatingPolicyLocal";

// TEST FIXTURES for the DISPOSABLE LOCAL database only (every function refuses to run against anything but the local stack, via localPsql).
//
// WHY THIS FILE EXISTS. Migration 20261116120000_financial_integrity_privilege_boundary.sql removed the application credential's (service_role's) direct rights to create, delete or overwrite accounts and to write the ledger:
// a balance is a derived reflection of the ledger and money enters an account only through a ledger posting. Tests used to shortcut that with the service-role client: insert a ready-made funded account, or overwrite a balance.
// Those shortcuts are exactly what the boundary forbids, so fixtures now follow the SAME rules as production:
//   * an account is created EMPTY (balance 0) by the database owner (what the real SECURITY DEFINER functions do for the application), and
//   * any starting money is posted through process_ledger_credit / process_ledger_debit (a real deposit / withdrawal transaction and ledger entry), never written onto the balance.
// No assertion in any test was changed by this: only how the starting state is arranged.
type Row = Record<string, unknown>;
type Result = { error: { message: string } | null };

const ident = (c: string) => `"${c.replace(/"/g, '""')}"`;
const lit = (v: string) => `'${v.replace(/'/g, "''")}'`;
const errOf = (e: unknown): Result => { const x = e as { stderr?: string; message: string }; return { error: { message: String(x.stderr ?? x.message).replace(/\r/g, "").trim() } }; };

/** SQL that raises the balance of `accountId` to `target` (or lowers it) through the real ledger posting functions, one fixture transaction. A no-op when the balance already equals the target. */
export function setBalanceViaLedgerSql(accountId: string, target: number): string {
  const id = lit(accountId);
  return `do $fx$ declare cur numeric; t uuid := gen_random_uuid(); begin
    select balance into cur from public.accounts where id = ${id}::uuid;
    if cur is null then raise exception 'fixture funding: account % not found', ${id}; end if;
    if cur < ${target} then
      insert into public.transactions (id, transaction_type, status, total_amount, currency) values (t, 'deposit', 'pending', ${target} - cur, 'NGN');
      perform public.process_ledger_credit(${id}::uuid, t, ${target} - cur, 'test fixture funding');
      update public.transactions set status = 'success' where id = t;
    elsif cur > ${target} then
      insert into public.transactions (id, transaction_type, status, total_amount, currency) values (t, 'withdrawal', 'pending', cur - ${target}, 'NGN');
      perform public.process_ledger_debit(${id}::uuid, t, cur - ${target}, 'test fixture adjustment');
      update public.transactions set status = 'success' where id = t;
    end if;
  end $fx$;`;
}

/** Create accounts the way the application's own functions do: EMPTY, as the database owner. A row's `balance` (if any) is posted afterwards through the ledger. Mirrors supabase.from("accounts").insert(rows) closely enough for fixtures. */
export async function insertAccountsFixture(input: Row | Row[]): Promise<Result> {
  const rows = Array.isArray(input) ? input : [input];
  if (rows.length === 0) return { error: null };
  const wanted = new Map<string, number>();   // account_number -> starting balance to post through the ledger
  for (const r of rows) if (typeof r.balance === "number" && (r.balance as number) > 0) wanted.set(String(r.account_number), r.balance as number);
  const cleaned = rows.map((r) => { const o = { ...r }; delete o.balance; return o; });
  const cols = [...new Set(cleaned.flatMap((r) => Object.keys(r)))];
  const json = JSON.stringify(cleaned);
  try {
    const out = localPsql(`insert into public.accounts (${cols.map(ident).join(", ")}) select ${cols.map(ident).join(", ")} from jsonb_populate_recordset(null::public.accounts, $fxj$${json}$fxj$::jsonb) returning id, account_number`);
    for (const line of out.split("\n").map((l) => l.trim()).filter(Boolean)) { const [id, num] = line.split("|"); const target = wanted.get(num); if (target) localPsql(setBalanceViaLedgerSql(id, target)); }
    return { error: null };
  } catch (e) { return errOf(e); }
}

/** Delete fixture accounts as the database owner (the application credential can no longer delete accounts). Fails, as it should, if a ledger entry still references one. */
export async function deleteAccountsFixture(ids: string[]): Promise<Result> {
  if (ids.length === 0) return { error: null };
  try { localPsql(`delete from public.accounts where id in (${ids.map((i) => `${lit(i)}::uuid`).join(", ")})`); return { error: null }; } catch (e) { return errOf(e); }
}

/** Delete fixture transactions as the database owner (OW-60(d): the application credential is not allowed to delete transaction records; test cleanup belongs to the owner of a disposable database).
 *  A transaction that still has ledger entries is refused by the foreign key, as it should be. */
export async function deleteTransactionsFixture(ids: string[]): Promise<Result> {
  if (ids.length === 0) return { error: null };
  try { localPsql(`delete from public.transactions where id in (${ids.map((i) => `${lit(i)}::uuid`).join(", ")})`); return { error: null }; } catch (e) { return errOf(e); }
}

/** Run one statement as the database owner and return the database's refusal (if any) the way supabase-js reports it: { error: { message } | null }. For tests whose point is a rule the DATABASE enforces even against its owner. */
export function ownerAttempt(sqlText: string): Result {
  try { localPsql(sqlText); return { error: null }; } catch (e) { return errOf(e); }
}

/** Fund an account to `target` through the ledger (see setBalanceViaLedgerSql). */
export function fundAccountFixture(accountId: string, target: number): void { localPsql(setBalanceViaLedgerSql(accountId, target)); }
