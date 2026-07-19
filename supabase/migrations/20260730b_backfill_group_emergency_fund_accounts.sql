-- Reconciliation review, found live: 9 active/forming groups have a real
-- pool account (proof they went through the real create_group_with_pool
-- path) but no group_emergency_fund account — created before that RPC was
-- extended (20260718_group_savings_production_foundation.sql) to also open
-- one. Since /groups/contribute hard-requires an emergency fund account
-- (404s otherwise — see getGroupEmergencyFundAccount in groups.ts), every
-- one of these 9 groups has been completely unable to accept a contribution.
-- Same account shape create_group_with_pool itself uses: account_number =
-- 'EF' || <that group's own pool account_number>, balance 0 (correct — no
-- contribution ever reached these groups to skim from).
--
-- Left alone, not touched here: 13 further "forming" groups (ZZ_TEST_GROUP_*)
-- that have NEITHER a pool NOR an emergency fund account — no evidence they
-- ever went through the real create endpoint at all (unlike the 9 below,
-- backfilling them would be guessing at settings no atomic RPC ever
-- validated). Carried forward for a human decision, not auto-fixed.

INSERT INTO public.accounts (
  account_number, account_type, owner_type, owner_id,
  balance, currency, account_status, label
)
SELECT
  'EF' || a.account_number, 'group_emergency_fund', 'group', g.id,
  0, 'NGN', 'active', g.name || ' — Emergency Fund'
FROM groups g
JOIN accounts a ON a.owner_id = g.id AND a.owner_type = 'group' AND a.account_type = 'group_pool'
WHERE g.status IN ('active', 'forming')
  AND NOT EXISTS (
    SELECT 1 FROM accounts a2
    WHERE a2.owner_id = g.id AND a2.owner_type = 'group' AND a2.account_type = 'group_emergency_fund'
  );
