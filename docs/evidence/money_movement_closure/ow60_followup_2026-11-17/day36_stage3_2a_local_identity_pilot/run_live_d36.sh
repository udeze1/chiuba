#!/bin/bash
# Day 36: LIVE tests against the FRESH disposable database opfund_verify_d36 ONLY (baseline 2026-11-20 + the Stage 3.2a pilot migration). PostgREST 54368, shim 54369. Adapted from run_live_opfund_v.sh.
export PATH="$HOME/chiuba-tools/pgsql/bin:$PATH"
cd "$(git rev-parse --show-toplevel)/backend"
export SUPABASE_URL=http://127.0.0.1:54369
export SUPABASE_SERVICE_ROLE_KEY=$(node $HOME/chiuba-tools/rehearsal_env.js service)
export SUPABASE_ANON_KEY=$(node $HOME/chiuba-tools/rehearsal_env.js anon)
export TEST_DB_UTC_OFFSET_HOURS=1
export TEST_POLICY_DB=opfund_verify_d36 TEST_DB_NAME=opfund_verify_d36 OPCTL_IDENTITY_APPLIED=1 FIB_APPLIED=1
export TEST_ORIGIN_MARKING=1 TWOPIN_LIVE=1 ALLOW_LIVE_TESTS=1 VFD_MOCK_MODE=true SMS_MOCK_MODE=true EMAIL_MOCK_MODE=true PUSH_MOCK_MODE=true GEO_MOCK_MODE=true OTP_MOCK_MODE=true
export SUPABASE_PUBLISHABLE_KEY=$(node $HOME/chiuba-tools/rehearsal_env.js anon)
export STAFF_IDENTITY_PILOT_APPLIED=1
exec npx vitest run --config vitest.live.config.ts "$@"
