-- Stage 3B Area 4: READ-ONLY readiness check for TRUST_THREE_STATE_ENFORCEMENT. Counts only (no personal data). Run with: supabase db query --linked -f backend/scripts/stage3b_trust_three_state_readiness.sql
-- Gate: do NOT switch the enforcement on in an environment where "no_input_states_recorded" is not (close to) zero: such rows predate the Stage 3 evidence block, so every person would be treated as having insufficient evidence (no band).
-- Fix before switching on: recompute Trust with current code (runTrustPipeline) in that environment under its own authorisation, then re-run this check.
with t as (
 select te.user_id, te.window_type, te.chiuba_trust_score::numeric s, te.trust_band, te.early_payout,
        (te.inputs_snapshot->'evidence'->'input_states'->'inputs') inp,
        (coalesce(a.email,'') ilike '%.test' or coalesce(p.full_name,'') ilike 'ZZ\_TEST%') is_test
 from trust_engine te left join profiles p on p.user_id=te.user_id left join auth.users a on a.id=te.user_id),
c as (
 select *, case
   when inp is null or jsonb_typeof(inp)<>'array' or jsonb_array_length(inp)=0 then 'no_input_states_recorded'
   when exists (select 1 from jsonb_array_elements(inp) e where e->>'input'='failure_ratio' and e->>'state'<>'measured') or not exists (select 1 from jsonb_array_elements(inp) e where e->>'input'='failure_ratio') then 'insufficient_failure_ratio'
   when exists (select 1 from jsonb_array_elements(inp) e where e->>'state'<>'measured') then 'insufficient_other_input'
   when s >= 0.40 then 'measured_favourable' else 'measured_unfavourable' end st
 from t)
select jsonb_build_object(
 'rows_total',(select count(*) from c),
 'rows_non_test',(select count(*) from c where not is_test),
 'by_state_all',(select jsonb_object_agg(st,n) from (select st,count(*) n from c group by st) x),
 'by_state_non_test',(select coalesce(jsonb_object_agg(st,n),'{}'::jsonb) from (select st,count(*) n from c where not is_test group by st) x),
 'would_lose_a_band_among_those_with_band_today',(select count(*) from c where st not in ('measured_favourable','measured_unfavourable') and trust_band is not null),
 'early_payout_flag_true_but_insufficient',(select count(*) from c where early_payout and st not in ('measured_favourable','measured_unfavourable')),
 'band_today_by_state_for_insufficient',(select coalesce(jsonb_object_agg(trust_band,n),'{}'::jsonb) from (select trust_band,count(*) n from c where st not in ('measured_favourable','measured_unfavourable') group by trust_band) x)
)::text r;
