# VFD Sandbox Access Request — What to Ask For

**Purpose:** everything CHiUBA needs from VFD Microfinance Bank (VBaaS) sandbox access, compiled 2026-08-04 from the actual integration code (`backend/src/lib/payments/VFDPaymentProvider.ts`) and the open carry-forwards in `CLAUDE.md` §17 and `docs/WHAT_NOT_DONE_YET.md`. Use this so the sandbox request covers every blocked item in one pass.

---

## 1. API capabilities we need enabled in sandbox

These map one-to-one to the `PaymentProvider` methods already built and mock-verified:

| Capability | Our code path | Why |
|---|---|---|
| Individual virtual account creation | `createVirtualAccount()` | One dedicated virtual account per user, provisioned after identity verification |
| Liveness check + Image Match | `verifyLiveness()` | CBN-mandated liveness step in onboarding (added 2026-09-25) - currently mock-only (`vfdKYCProvider.verifyLiveness()`); real request/response shape unconfirmed, added here so it isn't missed when this conversation happens |
| Name enquiry (account lookup) | `nameEnquiry()` | Recipient-name resolution before external transfers |
| Outbound transfers (intra-VFD + interbank/NIP) | `transfer()` | Withdrawals and other-bank transfers |
| Inbound credit webhooks | `POST /webhooks/vfd` | How deposits into virtual accounts are confirmed — the synchronous mock deposit call goes away entirely in live mode |
| Airtime purchase | `buyAirtime()` | Airtime top-ups incl. scheduled payments |
| Data bundles | `buyData()` | Needs the plan-code catalog too |
| Bill payments | `payBill()` | Electricity (DISCOs), TV, betting, etc. |
| Transaction status query | `checkStatus()` | Reconciliation + stuck-transaction detection |
| Settlement/pool account balance | `getProviderBalance()` | Treasury float tracking |
| Settlement reports / statements | `checkProviderSettlement` (reconciliation) | Nightly provider-settlement reconciliation check |

## 2. Technical questions to ask VFD (each one is a real blocker in our code)

1. **NIN-only virtual accounts** — Your documented individual-customer endpoint (`/client/individual`) mandates BVN. Can a user verified with **NIN only (no BVN)** be issued a virtual account, and through which endpoint? *(Blocks live-mode provisioning for NIN-only users — `VFDPaymentProvider.createVirtualAccount()` carry-forward.)*
2. **Webhook payload schema** — Exact field names for inbound-credit webhooks (reference field, status values, credited virtual account number field), and the full list of webhook event types. *(Our parser currently guesses `accountNumber`/`virtualAccountNumber` — flagged as unverified in code.)*
3. **Webhook signing** — Signature header name, algorithm (we've assumed HMAC-SHA256 over the raw body, hex-encoded), and how the webhook secret is issued/rotated. How do we register our webhook URL?
4. **Phone number as account number** — Can a user's virtual account number match their phone number? *(Standing commercial question — noted as blocked in CLAUDE.md.)*
5. **Bill-payment biller catalog + customer validation** — Endpoint to list billers/DISCOs, and an endpoint to **validate a customer ID (meter number, smartcard, etc.) before payment**. *(The frontend bills carry-forward — "real provider verification" — is blocked on exactly this.)*
6. **Data plan catalog** — Endpoint to list live data bundles per network (we currently hardcode plan codes).
7. **Simulating failures in sandbox** — How do we trigger **failed, pending, and reversed** outcomes in sandbox? *(Critical: six of our notification/failure paths — MM-02, MM-05, MM-08, MM-12/27, MM-13, MM-22 — can only be truly tested against non-success outcomes, which mock mode can never produce.)*
8. **Environments & credentials** — Sandbox base URL, auth mechanism (API key? OAuth? IP allowlisting?), rate limits, and the path from sandbox to production go-live (compliance requirements, timelines).
9. **Cashback / rewards** — We'd like to open the commercial conversation on cashback (eligibility, settlement, funding, any provider API for it). *(Deliberately unbuilt until these terms are settled — RW-06.)*

## 3. When sandbox credentials arrive (our side)

1. Fill in the real HTTP calls in `VFDPaymentProvider.ts` where marked `TODO` (all confined to that one file by design).
2. Set `VFD_MOCK_MODE=false`, set `VFD_WEBHOOK_SECRET` + credentials in `.env`.
3. Correct `parseWebhookEvent()` field names against the real payload schema (answer to Q2).
4. Branch `createVirtualAccount()` per the NIN-only answer (Q1).
5. Run the full money-movement flows end-to-end in sandbox, **including forced failure/pending scenarios** (Q7) to live-verify MM-02/05/08/13/22 and utility reversal paths.
6. Re-run reconciliation's `checkProviderSettlement` against real sandbox settlement data.

*Note: touching `VFDPaymentProvider.ts` live-mode TODOs is the explicitly provided-for case in the freeze policy — the file was frozen with these fill-in points marked, and wiring them when sandbox arrives is the designed next step, not a redesign.*
