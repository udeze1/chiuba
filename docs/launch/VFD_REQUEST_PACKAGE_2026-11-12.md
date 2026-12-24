# VFD request package for the founder — 2026-11-12

**Status: DRAFT. NOT SENT.** I have no authorised channel to VFD and made no external communication. Nothing here invents a contractual term: every line is a question or a request, and every answer must come back **in writing** (email is fine) to be filed as evidence. Until written answers or dashboard evidence exist, every VFD-dependent item in `EXTERNAL_DEPENDENCY_REGISTER.md` stays unresolved. This package consolidates `VFD_QUESTIONS_AND_EVIDENCE_REQUIRED.md` (12 questions), `VFD_BILLS_QUESTIONS_FOR_VFD.md` and `VFD_PRODUCTION_VERIFICATION_RUNBOOK.md`; read those for the detail.

## 1. Message to send (paste into email or the support channel; the founder reviews and sends)

> **Subject: CHiUBA — written answers and production onboarding requirements (payments, webhooks, reversals, bills, virtual accounts)**
>
> Hello VFD team,
>
> CHiUBA has completed sandbox verification of outward payments and is preparing a small, controlled production verification. Before we request production access we need the following **in writing**, because sandbox behaviour is not contractual.
>
> 1. **Settlement:** when do inbound credits to a customer virtual account become available, and when do outbound transfers leave our pool account (by channel, cut-off times and days of the week)?
> 2. **Fees and tax:** every fee (per intra-bank and inter-bank transfer, per inbound credit, monthly, account creation, status enquiries, reversals), who bears each, and the tax treatment (VAT, stamp duty, withholding) of fees and of inbound credits, including who collects and reports.
> 3. **Webhooks:** the retry schedule and count when we answer non-2xx or time out; ordering and duplicate guarantees; the timeout you apply; whether `/transactions/repush` exists in production; the source IP ranges to allow-list; and the exact field names and event types in production payloads for credits and for payout success/failure.
> 4. **Reversals, refunds and disputes:** who initiates them, how a failed-after-debit or disputed transfer is returned, timelines and SLAs, the evidence VFD will provide (statement line, reference, written confirmation), and what a status query returns after an automatic reversal.
> 5. **Status semantics:** confirmation that the status-code table in your API reference is exhaustive; what `500 "Pending State"` means; how long a transfer may stay pending; whether a status query can answer "no record" for a transfer that was accepted; behaviour for a repeated reference.
> 6. **Sender attribution:** do you require per-customer attribution on transfers we send from the pool account, and do inbound credits carry the sender's identity?
> 7. **Virtual accounts:** the creation and verification flow for one account per customer, the identity data required (BVN/NIN), and sandbox or production access to test it.
> 8. **Bills, airtime and data:** the production flow (category → biller → biller item → customer number → amount), the biller catalogue available to us, customer-validation behaviour, who reverses a payment that stays pending, and how to force each outcome in a test environment. Our open items are in `VFD_BILLS_QUESTIONS_FOR_VFD.md`.
> 9. **Statements for reconciliation:** format, delivery (API, SFTP or email), cut-off times, and how a statement line matches a reference or session id.
> 10. **Rate limits, availability and support:** request limits, maintenance windows, expected uptime, escalation contacts and incident notification.
> 11. **Production access:** credentials (issued to the founder only), the production host, callback registration (below), per-account limits, the test-account arrangement for a verification window of at most ₦100 per transaction, ₦1,000 per day and 10 transactions, and your go-live checklist.
> 12. **Callback registration:** please confirm the steps and the security you require. Our endpoint and authentication scheme are described in the attachment.
>
> Please reply in writing; we will file your answers as the contractual reference.
>
> Thank you.

Attach: the sandbox evidence summary (18/18 outward payments, `docs/evidence/vfd_sandbox/`), `VFD_QUESTIONS_AND_EVIDENCE_REQUIRED.md`, `VFD_BILLS_QUESTIONS_FOR_VFD.md`, and the callback specification below (sanitised: no secret).

## 2. Callback URL registration: specification and checklist
**Registration status: NOT REGISTERED. Do not describe it as registered until VFD confirms in writing or the dashboard shows it AND a test delivery has been recorded in Chiuba's webhook evidence.**
| Item | Value / requirement |
|---|---|
| Endpoint | `POST https://<production API host>/webhooks/vfd` (route `routes/webhooks.ts`, provider = `vfd`). **No production host exists yet**; it must be https. For the DEV sandbox only, use the temporary tunnel procedure in `VFD_SANDBOX_RUNBOOK.md` (forward only `/webhooks/vfd`, shut it down afterwards, clear the URL). |
| Authentication | VFD attaches a fixed header: `x-auth-token: Bearer <VFD_WEBHOOK_SECRET>`; Chiuba compares it in constant time against its own secret and refuses anything else (HTTP 401). The body is not signed, so Chiuba reads the **raw bytes** and stores their hash. |
| Secret | A production-only secret generated by the founder, different from DEV, stored only in the production secret store. **Never paste it into chat, tickets, logs or evidence.** Mock mode refuses to boot in production (`VFD_MOCK_MODE` must be `false`). |
| What Chiuba does on receipt | Records durable evidence first (hash, size, redacted headers; minimal row if authentication fails), then processes once; a duplicate delivery is marked a duplicate and changes nothing; if evidence cannot be stored at all it answers **503 with `Retry-After`** and processes nothing, so VFD's retry is safe. A matching payout success/failure never overrides the status query's definite answer. |
| To ask VFD | IP ranges to allow-list; retry schedule against 503; the production payload field names; whether the header value can be rotated and how. |
| Founder checklist | (1) generate the production secret; (2) have a production host with https; (3) register URL + header in VFD's production dashboard; (4) record a screenshot (secret masked) and the date; (5) trigger one VFD test delivery and confirm Chiuba stored one evidence row and processed it once; (6) only then mark X-7 resolved, with that evidence. |

## 3. What the controlled production verification will and will not cover
Per `VFD_PRODUCTION_VERIFICATION_RUNBOOK.md` (prepared, not executed): read-only balance and name enquiry; one ₦100 inbound deposit; one ₦100 withdrawal to a founder-owned beneficiary; a duplicate request; a documented rejection; a controlled pending case if VFD can help; reconciliation against the provider statement; sign-off. Not covered: bills, airtime and data in production, real customer virtual accounts, VFD-side reversals, volume. **P4 matters:** today the live provider methods refuse production by design (`vfdSandboxGuard.ts` allows only the DEV host), so production access also needs a separately reviewed code change.

## 4. Bills and virtual-account readiness (internal vs provider)
- **Internal readiness (tested, mock provider):** the bills engine is proven on four categories (`electricity`, `cable_tv`, `internet`, `betting`) by `bills-live-journey` 15/15: one transaction, exact debit, completed attempt, replay and concurrency safety, definite failure reversed once, "not wired" reversed once, timeout kept uncertain until an authoritative answer, fail-closed attempt writing, statement scoping.
- **Provider gap (external and design):** Chiuba's provider interface is `payBill(billType, customerId, amount, reference)`. VFD's flow is category → biller → biller item → customer number → amount, with customer validation. Chiuba has no biller code, payment item or validation call, and in live mode `payBill` refuses ("bills provider is a separate gate"), so every live bill is a clean not-sent failure today. VFD's DEV bills catalogue was incomplete and customer validation failed in DEV (recorded 2026-10-08). The mapping is therefore **not built, by decision (bills hold) and because VFD's answers are verbal and incomplete**; it cannot be tested against a real biller until VFD provides a working environment.
- **Virtual accounts:** `createVirtualAccount` in live mode refuses ("needs identity data"); the BVN/NIN-driven creation flow needs VFD's answers (X-10). Not ready, not testable without VFD.

## 5. Tracking sheet (fill in as written answers arrive; attach the evidence file)
| Request | Register item | Written answer received (date, from whom, file) | Resolved |
|---|---|---|---|
| 1 settlement | X-1 | | no |
| 2 fees and tax | X-2 | | no |
| 3 webhooks | X-3 | | no |
| 4 reversals and disputes | X-4 | | no |
| 5 status semantics | X-3, X-4 | | no |
| 6 sender attribution | X-5 | | no |
| 7 virtual accounts | X-10 | | no |
| 8 bills, airtime, data | X-9 | | no |
| 9 statements | X-1, X-8 | | no |
| 10 limits and support | X-6 | | no |
| 11 production access | X-6 | | no |
| 12 callback registration | X-7 | | no |
Other external items not addressed to VFD: SCUML (X-11): a submission is not a registration, no confirmation is held; hosted backups and PITR (X-12); hosted developer-project decision (X-13); production time zone (X-14); Chiuba-dev staff session (X-15); founder data decisions (X-16).
