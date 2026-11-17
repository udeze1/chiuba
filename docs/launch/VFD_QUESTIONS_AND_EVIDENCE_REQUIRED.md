# Questions for VFD and the evidence Chiuba needs (written answers required; nothing here is assumed)

Sandbox behaviour is **not** contractual. Please answer in writing (email is fine) so the answers can be filed as evidence.

| # | Question | Why it matters / what Chiuba does today |
|---|---|---|
| 1 | **Settlement timing** for inbound credits to a customer virtual account and for outbound transfers: when does the money become available/leave, per channel, per day of week? | Sizes the float and the operating buffer (D-MF-05). Chiuba credits an inbound customer only after the settled-credit webhook and amount check. |
| 2 | **Fees**: per transfer (intra/inter-bank), per inbound credit, monthly, account creation, status/enquiry calls, reversals. Who bears each (customer account vs corporate account, "1-1" vs "POOL")? | Chiuba's customer fee is separate; sandbox showed the pool paying 0 on intra and 10 on an inter-bank transfer, which may not hold in production. |
| 3 | **Tax** (VAT, stamp duty, withholding) on fees and on inbound credits; who collects and reports. | Accounting and statements. |
| 4 | **Webhook delivery**: retry schedule and count when we answer non-2xx or time out; ordering guarantees; duplicates; timeout; whether `/transactions/repush` is available in production; IP ranges for allow-listing; whether a body signature can be added (today only a fixed header). | Chiuba answers 503 + Retry-After when it cannot record evidence, relying on retry; its stuck-credit recovery depends on the answer. |
| 5 | **Reversals / refunds / disputes**: who initiates, how long, how a reversed or failed-after-debit transfer is returned, the TRSQ semantics, the dispute process and SLAs. | Chiuba refunds the customer only after a status query confirms failure; it needs to know when VFD returns the money. |
| 6 | **Per-customer sender attribution**: Chiuba sends all transfers from the pool account (no `uniqueSenderAccountId`). Is per-customer attribution required (CBN, limits, statements, name on the beneficiary's statement)? | Design decision; wrong choice affects every outbound transfer. |
| 7 | **Status codes**: confirm the table in `docs/VFD_API_REFERENCE.md` §4 is exhaustive; what `500 "Pending State....run tsq"` means; how long a pending transfer may stay pending; whether a TSQ can return "no record" for a transfer that was accepted. | Chiuba treats any undocumented code as unknown and never refunds on it. |
| 8 | **Duplicate references**: behaviour for a repeated transfer reference (sandbox: `98 Transaction Exist`); required reference format/prefix ("wallet name"). | Idempotency; sandbox accepted `WDR-...` references. |
| 9 | **Rate limits and availability**: request limits, maintenance windows, expected uptime, support/escalation contacts, incident notification. | Retry/backoff design. |
| 10 | **Statements for reconciliation**: format, delivery (API/SFTP/email), cut-off times, how a transaction in the statement is matched to a reference/session id. | Replaces the mock comparison behind the 22 external-partner findings. |
| 11 | **Production access**: credentials, host, callback registration, limits per account/tier, test-account arrangements, go-live checklist, the replacement sandbox's date. | Runbook P1, P5, P6. |
| 12 | **Bills provider** answers already requested (`docs/VFD_BILLS_QUESTIONS_FOR_VFD.md`): duplicate reference, `108` meaning, who reverses `99`, forcing `09`. | Separate gate. |

Evidence Chiuba will file when answers arrive: the written answer (sanitised), the date, who gave it; and, after production tests, the independent provider/bank statement lines for each test transaction.
