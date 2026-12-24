INSERT INTO public.accounts (
  account_number, account_type, owner_type, owner_id,
  balance, currency, account_status, label
)
SELECT '0000000002', 'chiuba_operating', 'system', NULL, 0, 'NGN', 'active', 'CHiUBA Operating & Revenue Account'
WHERE NOT EXISTS (SELECT 1 FROM public.accounts WHERE account_type = 'chiuba_operating');

INSERT INTO public.accounts (
  account_number, account_type, owner_type, owner_id,
  balance, currency, account_status, label
)
SELECT '0000000003', 'mfb_mirror', 'system', NULL, 0, 'NGN', 'active', 'VFD MFB Settlement Balance — Internal Mirror'
WHERE NOT EXISTS (SELECT 1 FROM public.accounts WHERE account_type = 'mfb_mirror');
-- two customers through the system's own onboarding function (auth.users is the platform stand-in table), each funded through the real ledger credit function
do $$
declare u1 uuid := '11111111-1111-4111-8111-111111111111'; u2 uuid := '22222222-2222-4222-8222-222222222222'; a1 uuid; a2 uuid; t1 uuid := gen_random_uuid(); t2 uuid := gen_random_uuid();
begin
  insert into auth.users (id, email, phone) values (u1, 'fixture.customer1@example.invalid', '+2348000000001'), (u2, 'fixture.customer2@example.invalid', '+2348000000002');
  perform public.create_user_onboarding(u1, '+2348000000001', 'fixture.customer1@example.invalid', 'Fixture Customer One', '8000000001', 'FIXTURE1');
  perform public.create_user_onboarding(u2, '+2348000000002', 'fixture.customer2@example.invalid', 'Fixture Customer Two', '8000000002', 'FIXTURE2');
  select id into a1 from public.accounts where owner_id = u1 and account_type = 'user_main';
  select id into a2 from public.accounts where owner_id = u2 and account_type = 'user_main';
  insert into public.transactions (id, transaction_type, status, total_amount, currency) values (t1, 'deposit', 'pending', 50000, 'NGN'), (t2, 'deposit', 'pending', 120000, 'NGN');
  perform public.process_ledger_credit(a1, t1, 50000, 'fixture deposit');
  perform public.process_ledger_credit(a2, t2, 120000, 'fixture deposit');
  update public.transactions set status = 'success' where id in (t1, t2);
end $$;
