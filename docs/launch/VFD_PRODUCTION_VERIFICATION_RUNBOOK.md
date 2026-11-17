# VFD production verification runbook (PREPARED, NOT EXECUTED)

**Status: nothing in this document has been run.** No production credential, host, database or money has been touched. This is the procedure to follow once VFD grants production access. It is deliberately conservative: a few small, authorised transactions, each checked against independently obtained provider evidence, with explicit stop conditions.

Background (2026-11-11): VFD told the founder its sandbox is unstable, a replacement is being built, and production is expected to work normally. That is VFD's statement, not evidence. Chiuba's sandbox evidence (`docs/evidence/vfd_sandbox/`) shows the engine's behaviour under a provider that answered `51`, `98`, `104`, `108`, a `500 Pending State` and outage windows. It does **not** show inbound webhooks from VFD, VFD-side reversals, bills, or any production behaviour.

## 0. Preconditions (all must be true; record each with who/when/evidence)
| # | Requirement | Owner |
|---|---|---|
| P1 | VFD production credentials issued **to the founder**, stored only in the production secret store; never in `.env` files, chat, logs or evidence. | Founder |
| P2 | Written VFD answers (see `VFD_QUESTIONS_AND_EVIDENCE_REQUIRED.md`): settlement, fees, tax, webhook retry/delivery, reversal/dispute, sender attribution. | Founder |
| P3 | Hosted production database backup + PITR verified and a restore drill recorded (D-S1-01). | Founder |
| P4 | A production-mode guard exists for the live VFD methods. **Today the live methods refuse production** (`vfdSandboxGuard.ts` allows only the DEV host). Enabling production is a deliberate, separately reviewed code change (new explicit switch, exact production host allow-list, limits below enforced in code), approved by the founder. It is NOT part of this phase. | Engineering + Founder |
| P5 | Webhook callback URL (production, https) and the fixed `x-auth-token` header registered in VFD's production dashboard; the secret is production-only and differs from DEV. | Founder |
| P6 | Dedicated test customers (staff-owned, KYC complete, Tier 1 limits) and **approved beneficiary accounts that the founder owns**. No real customer takes part. | Founder |
| P7 | Hard limits for the test window, enforced by configuration and reviewed: per-transaction ≤ ₦100, daily total ≤ ₦1,000, at most 10 transactions, one operator on duty, no concurrent customers. | Founder |
| P8 | Provider/bank statement access for the pool/settlement account (to compare independently). | Founder (VFD) |
| P9 | Monitoring on: Command Center controls (money integrity, uncertain outcomes, webhook evidence, withdrawal fees, liquidity events, bank mirror), reconciliation scheduled, alert recipients confirmed. | Engineering |
| P10 | Mock defaults restored after the window: `VFD_MOCK_MODE=true` / `OTP_MOCK_MODE=true` remain the persistent defaults unless the founder explicitly changes them. | Engineering |

## 1. Stop conditions (stop immediately, do not retry, escalate)
* Any customer balance, ledger entry or provider statement line that cannot be explained.
* A second debit, second credit or second provider transfer for one request.
* Any provider answer that is not in VFD's documented status table.
* Any Command Center control turning `critical` that was not `ok`/`warn` before the test.
* A webhook that fails authentication or arrives for a reference Chiuba never created.
* An uncertain (`pending`/`unknown`) outcome older than 30 minutes without a provider answer: stop new tests, ask VFD with the reference.
* Any limit in P7 about to be exceeded.
Escalation: operator -> engineering owner -> founder; and VFD support with the provider reference for provider-side questions. Do not "fix" by editing records; corrections are compensating entries only.

## 2. Procedure (each step: record Chiuba transaction id, provider reference, timestamps, balances before/after, ledger entries, webhook evidence id, audit record, independent provider evidence)
**Step A: read-only.** Authenticate; balance enquiry; name enquiry for an approved beneficiary. Expect: token obtained; balance equals the provider portal figure; beneficiary name as the founder knows it. Nothing moves.
**Step B: inbound deposit (₦100).** From a founder-owned bank account, send ₦100 to the test customer's virtual account. Expect: one signed webhook (record headers allow-list, never the secret), one evidence row before processing, one deposit, one credit of exactly ₦100 after the amount check, one `deposit_received` liquidity event, mirror credit. Compare with the provider statement line (reference, amount, time). Re-send/duplicate (ask VFD to repush, `/transactions/repush`) and confirm no second credit. Observe and write down whether VFD retries when we deliberately answer 5xx (do this once, with one ₦100 deposit, in a quiet window).
**Step C: withdrawal (₦100) to an approved beneficiary.** Expect: Two-PIN + approval, one debit of amount + fee, one provider transfer, provider reference stored, status query `00`, fee once, liquidity event once, `withdrawal_fees` and `liquidity_events` controls `ok`, provider statement shows one outflow. Repeat the same request: expect the original transaction returned, no second transfer.
**Step D: duplicate/concurrent request.** Two simultaneous identical withdrawal requests: expect one transfer, one debit.
**Step E: rejection.** A withdrawal that VFD will reject for a documented reason (agree the method with VFD in advance, for example an invalid beneficiary; do not drain the pool). Expect the documented code, status query confirmation, one compensating refund, no fee.
**Step F: lost response / pending (only if VFD can help, or by a controlled local fault on a ₦100 transfer in a staging process).** Expect the payment to stay unknown, no refund, no resend, then complete or reverse once from VFD's status query.
**Step G: reconciliation.** Run reconciliation; compare every test transaction with the provider statement; `money_integrity_report` needs-attention list must not gain a new item. Every difference is a finding with an owner, never netted.
**Step H: sign-off.** Evidence pack (sanitised) in `docs/evidence/`, founder sign-off listing what was verified and what was not. Anything not tested stays OPEN.

## 3. What this runbook does not cover
Bills (airtime, data, electricity, TV), virtual-account creation for real customers (needs BVN/NIN flow), VFD-side reversals unless VFD can produce one, high-volume behaviour, and any limit above P7. Each is a separate gate.
