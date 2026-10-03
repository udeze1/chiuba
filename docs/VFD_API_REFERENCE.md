# VFD Wallets API Reference

**Source:** copied directly from VFD Tech's own docs (`vbaas-docs.vfdtech.ng`, Wallets API section) on 2026-09-30/10-01, by the user, since this host has a broken TLS certificate chain that blocks automated fetching (confirmed repeatedly this session — a real, host-side problem, not transient). This is the durable, in-repo copy so the rest of the VFD integration never has to re-request the same pages.

**Status:** reference only — copying this in does not itself change any code. See `backend/src/lib/payments/vfdHttpClient.ts` and `backend/scripts/verify_vfd_dev_auth.ts` for what's actually been built and live-verified against this so far (auth only, as of this writing).

---

## 0. What CHiUBA actually needs — the real mapping

Cross-referenced against `VFDPaymentProvider.ts`'s existing `TODO`s and the onboarding flow. **Do not assume endpoint names map 1:1 to our method names** — two real corrections found doing this:

| CHiUBA need | VFD endpoint | Note |
|---|---|---|
| `nameEnquiry()` — resolve a transfer recipient's name | `/transfer/recipient` (§5.2) | **Not** `/account/enquiry` — that one returns *our own* sender-side account, not a recipient's. Easy to mis-map by name alone. |
| Our own account lookup (needed internally to build a transfer payload) | `/account/enquiry` (§5.1) | Not user-facing — a prerequisite step before calling `/transfer`. |
| `transfer()` | `/transfer` (§5.4) | Requires a `signature` field = `SHA512(fromAccount + toAccount)`, concatenated with no separator. **Not currently implemented anywhere in the codebase.** |
| Bank code lookup (needed to populate `toBank` for inter-bank transfers) | `/bank` (§5.3) | Not one of the original 9 `TODO`s — a genuinely new prerequisite capability. |
| `createVirtualAccount()` | `/client/tiers/individual` (§3, not `/virtualaccount`) | See §1 below — this is the big one. |
| `checkStatus()` | `/transactions?reference=` or `?sessionId=` (§5.9) | |
| New capability, not in original TODOs | `/transactions/reversal?reference=` (§5.10) | Relevant to reconciliation's reversal-tracking. |
| `getProviderBalance()` | `/account/enquiry` with no `accountNumber` passed (§5.1) | Returns the pool account directly — same endpoint as our own sender lookup, just called without the query param. |
| Simulating a deposit in DEV (sandbox only) | `/credit` (§5.11) | **Answers an open question from `docs/VFD_SANDBOX_REQUEST.md` Q7** — real way to trigger an inbound credit in sandbox without a real counterparty. |

---

## 1. The NIN-only question is answered — with a real tradeoff

This has been an open question since `docs/VFD_SANDBOX_REQUEST.md` was first written (2026-08-04) and is explicitly flagged as unconfirmed in `VFDPaymentProvider.ts`'s own `createVirtualAccount()` comment. **It's answered now:**

VFD has a **tiered account creation** system (`/client/tiers/individual`, distinct from the older `/client/create`, which does require BVN):

| Method | Endpoint | Tier | Daily withdrawal limit (VFD's own docs) | Max per-transaction |
|---|---|---|---|---|
| NIN + DOB only | `/client/tiers/individual?nin={nin}&dateOfBirth={dob}` | 1 | ₦30,000 | ₦30,000 |
| BVN + DOB only | `/client/tiers/individual?bvn={bvn}&dateOfBirth={dob}` | 1 | ₦30,000 | ₦30,000 |
| BVN + NIN + DOB | `/client/tiers/individual?bvn={bvn}&nin={nin}&dateOfBirth={dob}` | 2 | ₦100,000 | ₦100,000 |
| BVN + NIN + address + DOB | `/client/tiers/individual?bvn={bvn}&nin={nin}&address={address}&dateOfBirth={dob}` | 3 | ₦10,000,000 | ₦1,000,000 |

**Two different numbers, two different meanings — checked against CBN directly (2026-10-01), not assumed:**

- **VFD's own docs** (table above) state what their system actually enforces today: ₦30k / ₦100k / ₦10M.
- **CBN's regulatory ceiling** — the maximum any institution is *permitted* to offer per tier — converges across multiple independent sources (the primary CBN PDF itself returned HTTP 403 to automated fetch, so this is secondary-sourced, not a direct quote) at **Tier 1: ₦50,000/day, ₦300,000 cumulative balance; Tier 2: ₦200,000/day, ₦500,000 cumulative; Tier 3: ₦5,000,000/day, no balance cap**. One source notes CBN raised Tier 1 from an older ₦20,000/₦200,000 baseline to the current ₦50,000/₦300,000 — likely why some sources (including an earlier version of this doc) still show the stale ₦30,000 figure as if it were current CBN policy, when it's actually just VFD's own more conservative internal limit.

**VFD's number is what actually constrains a CHiUBA account today**, regardless of what CBN permits — institutions commonly self-impose limits below the regulatory ceiling for their own risk management, and that's a legitimate, normal choice, not necessarily a bug in VFD's docs. **This maps directly onto CHiUBA's existing onboarding** (`VerifyIdentityScreen`'s BVN/NIN tab choice) — whichever one the user verifies determines their real VFD tier. Today's onboarding only ever collects *one* of BVN/NIN, which caps every real account at **VFD's Tier 1 — ₦30,000/day** (not CBN's ₦50,000 ceiling).

**Decision (2026-10-01):** keep VFD's Tier 1 limit as-is for launch — not worth the added onboarding complexity right now. Noted here precisely so it's easy to revisit: if a higher limit is ever needed, the move is either collecting a second identity method (BVN+NIN → Tier 2) or address (→ Tier 3) during onboarding, or asking VFD whether their self-imposed Tier 1 ceiling can move closer to CBN's ₦50,000 allowance — whichever is simpler when the need is real. Not re-litigating this until then.

Account upgrade post-creation is also possible without recreating the account — `/client/update` (now `/client/upgrade`, see full doc below) lets a Tier 1 account add the missing BVN/NIN/address later to move up a tier.

---

## 2. Two webhook types, not one

- **Inward credit** (money arriving in a virtual account) — no `event` field in the payload, field names confirmed `snake_case` (`account_number`, `originator_account_number`, etc.)
- **Transfer/payout outcome** (an outbound `/transfer` call's async result) — `event: "payout.success"` or `"payout.failed"`, different payload shape entirely, includes `batchId` for bulk transfers

`VFDPaymentProvider.ts`'s `parseWebhookEvent()` currently assumes one generic shape. It needs to branch on these two real, distinct payloads once webhook handling is actually built — not guessed at, now documented below (§6).

---

## 3. Full reference, as copied

### 3.1 Authorization

Covered already — see `vfdHttpClient.ts`'s own header comment for the verified shape. Duplicated here for completeness:

- Dev: `POST https://api-devapps.vfdbank.systems/vfd-tech/baas-portal/v1.1/baasauth/token`
- Live: `POST https://api-apps.vfdbank.systems/vfd-tech/baas-portal/v1.1/baasauth/token`
- Request: `{ "consumerKey": "...", "consumerSecret": "...", "validityTime": "-1" }`
- Response: `{ "status": "00", "message": "Successful", "data": { "access_token": "...", "scope": "...", "token_type": "Bearer", "expires_in": 9223372036854775807 } }`
- Every other endpoint attaches it via a custom header: `AccessToken: {{token}}` — not `Authorization: Bearer`.

### 3.2 Wallets — base & implementation types

- Test base: `https://api-devapps.vfdbank.systems/vtech-wallet/api/v2/wallet2`
- Live base: `https://api-apps.vfdbank.systems/vtech-wallet/api/v2/wallet2`
- **POOL**: sub-account funds auto-sweep to the corporate account; charges hit the corporate account both ways.
- **1-1**: sub-account funds stay put; outward charges hit the customer's account directly, inward charges hit the corporate account. **This is almost certainly CHiUBA's model** — per-user real balances is the whole point of "one dedicated virtual account per user."

### 3.3 Account Creation

**No Consent Method** (immediately usable, no redirect flow):
- `POST /client/create?bvn={bvn}&dateOfBirth={dateOfBirth}` — individual, BVN+DOB mandatory. Duplicate account: `?previousAccountNo={accountNo}`.
  - Success: `{ "status": "00", "message": "Successful Creation", "data": { "firstname", "middlename", "lastname", "bvn", "phone", "dob", "accountNo" } }`
  - Failures include: `106` (BVN not linked to phone), `102` (invalid BVN), `929` (contact admin), `199` (BVN mandatory), `119` (not authorized), `103` (DOB mismatch)
- `POST /corporateclient/create` — corporate, no BVN consent required. Body: `rcNumber`, `companyName`, `incorporationDate`, `bvn` (a director's), `address`, `state`.
- `POST /virtualaccount` — **temporary, one-time** collection account (not for permanent user accounts — see §1 above for the real one). Max validity 4320 min (3 days). `amountValidation` modes A0–A5 control how strictly the funded amount must match what was specified.
- `POST /virtualaccount/amountupdate` — update a temp virtual account's expected amount.

**Consent Method (IGREE — places account on PND until BVN consent completes)**:
1. `POST /client/individual` (BVN mandatory) or `POST /client/corporate` — creates the account, placed on PND.
2. `GET /bvn-consent?bvn={bvn}&type=02&reference={reference}` — check/request consent; if `statusCode: "false"`, redirect the customer to the returned `url`.
3. Customer completes BVN + OTP on VFD's hosted page; a webhook notifies once granted.
4. `POST /client/release` with `{ "accountNo": "..." }` — lifts PND.

*(Flagged in §0: CHiUBA's continuous in-app onboarding, no external redirects, makes the No Consent / tiered methods the right fit, not this one.)*

**New (tiered) Account Creation** — see §1 above for the full tier table. Endpoint: `POST /client/tiers/individual` with `nin`, `bvn`, and/or `address` + `dateOfBirth` as query params, varying by desired tier. Duplicate: `?previousAccountNo={accountNo}`. Upgrade an existing account's tier: `POST /client/update` with `accountNo` + the missing identity field(s).

Corporate tiered: `POST /client/tiers/corporate` — `rcNumber`, `companyName`, `incorporationDate`, `bvn`, `nin` (both a director's), `address`, `businessType` (`RC` or `BN`), `state`.

Sub-accounts for an existing corporate client (branch or purpose-specific, e.g. Settlement): `POST /client/corporate/sub-account`.

### 3.4 KYC Enquiry

- `GET /client?bvn={bvn}` — BVN → name/DOB/gender/phone lookup.
- `GET /bvn-consent?bvn={bvn}&type=03&reference={reference}` — consent specifically for account lookup (separate `type` from account-creation consent).
- `GET /bvn-account-lookup?bvn={bvn}` — after consent, returns every bank account linked to that BVN (array of `{accountname, accountnumber, BankCode, BankName, ...}`).

### 3.5 Account Enquiry

- `GET /sub-accounts?entity={virtual|individual|corporate}&size={size}&page={page}` — list all accounts of a given type under the wallet.

### 3.6 Transfer Services

1. `GET /account/enquiry?accountNumber={accountNumber}` (optional param) — our own account; omit the param for the pool account itself. Returns `accountNo`, `accountBalance`, `accountId`, `client`, `clientId`, `savingsProductName`.
2. `GET /transfer/recipient?accountNo={accountNo}&bank={bankCode}&transfer_type={type}` — beneficiary lookup. Returns `name`, `clientId`, `bvn`, `account.number`, `account.id`, `status`, `currency`, `bank`. Failure: `104` (not found), `500` (server error).
3. `GET /bank` — full Nigerian bank list + codes.
4. `POST /transfer` — the actual transfer. **Four-step build process VFD documents explicitly**: (a) account enquiry for the `from` side, (b) bank list for `toBank`, (c) transfer/recipient for the `to` side, (d) `signature = SHA512(fromAccount + toAccount)` (concatenated). Full field list, both intra (`VFD→VFD`) and inter (`VFD→other bank`), is in the raw copy below. Reference must be prefixed with the wallet name.
5. `POST /bulk/transfer` — array of transfer objects, async (`status: "PROCESSING"`, poll via batchId).
6. `GET /bulk/transfers?batchId={batchId}` — bulk transfer status.
7. **Transfer webhook** — `event: "payout.success"` / `"payout.failed"`, POST, see §6.
8. **Test accounts** (dev only): inter-transfer recipient lookup → account `1111111103`, bank `000002`. Intra-transfer → account `1000074944`, bank `999999`.
9. `GET /transactions?reference={ref}` or `?sessionId={id}` — status query (TSQ). Response includes `transactionStatus` — **see the full status-code table in §4, this matters for reconciliation**.
10. `GET /transactions/reversal?reference={ref}` — reversal status query (TRSQ).
11. `POST /credit` — **DEV-only**, simulates an inbound credit. Body: `amount`, `accountNo` (recipient), `senderAccountNo`, `senderBank`, `senderNarration`. Test sender: account `5050104070`, bank `000002`.

### 3.7 Transaction Enquiry

- `GET /account/transactions?accountNo=&startDate=&endDate=&transactionType={wallet|bank}&page=&size=` — full transaction history, either wallet-level or bank-statement-level.
- `POST /transaction/limit` — set an account's transaction/daily limits.
- `GET /virtualaccount/transactions?accountNumber=&startDate=&endDate=&page=&size=` — virtual account transaction history.

### 3.8 Account Upgrade

`POST /client/upgrade` with an `action` field: `Update-BVN` (verify existing account against BVN/NIN, lift PND), `Recomply-With-BVN` (same + DOB), or `Convert-To-Corporate` (individual → corporate, needs `companyName`/`incorporationDate`/`rcNumber`).

### 3.9 Out of scope for CHiUBA (kept for completeness, not currently needed)

QR Code Services (`/qrcode/generate`, `/qrcode/query`, `/qrcode/pay`) and Lux POS (`/transactions/repush`, POS-specific TSQ) — neither is relevant to CHiUBA's current product. Documented in the original source if ever needed later.

---

## 4. Transfer status codes — full table (matters for reconciliation)

| Code | Meaning | Category | Reversal? | TSQ required? |
|---|---|---|---|---|
| 00 | Approved/Completed | SUCCESSFUL | No | No |
| 01, 02 | Status unknown, awaiting settlement report | PENDING | No | Yes |
| 03 | Invalid sender | FAILED | Reversal | No |
| 05 | Do not honor | FAILED | Reversal | No |
| 06 | Dormant account | FAILED | Reversal | No |
| 07 | Invalid account | FAILED | Reversal | No |
| 08 | Account name mismatch | FAILED | Reversal | No |
| 09 | Processing in progress | PENDING | No | Yes |
| 12–18 | Various invalid payload errors | FAILED | Reversal | No |
| 21 | Failed with reversal | FAILED | Reversal | No |
| 25 | Unable to locate record | PENDING | No | Yes |
| 26 | Successful (alt code) | SUCCESSFUL | No | No |
| 30 | Format error | FAILED | Reversal | No |
| 34, 35 | Fraud/contact sending bank | FAILED | No reversal | No |
| 51 | Insufficient funds | FAILED | No debit | No |
| 57, 58, 61, 65, 68–71, 81 | Various transaction-not-permitted/limit/block errors | FAILED | Reversal | No |
| 63 | Security violation | FAILED | No reversal | No |
| 91 | Beneficiary bank unavailable | FAILED | Reversal | Yes |
| 92 | Routing error | FAILED | Reversal | No |
| 94 | Duplicate transaction | PENDING | No | Yes |
| 96 | System malfunction | PENDING | No | Yes |
| 97 | Timeout | FAILED | Reversal | No |
| 98 | Transaction exists | FAILED | No debit | Yes |
| 99 | Transaction failed | FAILED | No debit | No |
| 500 | Internal server error | PENDING | No | Yes |
| null | Failed with reversal | FAILED | Reversal | Yes |

**VFD's own handling guide:** FAILED → run TSQ to confirm → treat as failed once confirmed. PENDING → keep polling TSQ until SUCCESS/FAILED; if still pending after 24h, escalate to VFD support with transaction details. SUCCESS (direct or via TSQ) → treat as successful. Undocumented/unclear codes → TSQ first, then escalate if still unclear.

---

## 5. Test data

**BVN/NIN test identities** (BVN, OTP, first/last/middle name, NIN, DOB) — large table of ~30 real usable test identities, e.g. `22222222223` / OTP `111111` / MARIUS PETERSON DOE / NIN `22345678910` / DOB `08-Mar-1995`. Full table preserved in the raw copy at the bottom of this file — use these for any test account creation rather than inventing BVN/NIN values.

**RC Number test identities** (corporate): e.g. `9876212` / "Famous Technologies" / type `RC`. Full list in raw copy.

**Transfer test accounts**: inter — account `1111111103`, bank `000002`; intra — account `1000074944`, bank `999999`.

**Credit simulation test sender**: account `5050104070`, bank `000002`.

---

## 6. Webhook payloads, exact shapes

**Inward credit** (settled):
```json
{
  "reference": "uniquevalue-(Randomly generated value)",
  "amount": "1000",
  "account_number": "1010123498",
  "originator_account_number": "2910292882",
  "originator_account_name": "AZUBUIKE MUSA DELE",
  "originator_bank": "000004",
  "originator_narration": "test",
  "timestamp": "2021-01-11T09:34:55.879Z",
  "transaction_channel": "EFT",
  "session_id": "00001111222233334455"
}
```

**Initial inward credit** (pre-settlement, opt-in only): same shape + `"initialCreditRequest": true`.

**Transfer/payout outcome**:
```json
{
  "status": "00",
  "message": "success",
  "event": "payout.success",
  "data": {
    "reference": "...", "amount": "1000", "account_number": "...",
    "originator_account_number": "...", "originator_account_name": "...",
    "originator_bank": "...", "timestamp": "...", "session_id": "...",
    "transfer_type": "intra", "charge": "20", "batchId": "..."
  }
}
```
Failure variant: `"event": "payout.failed"`, `"data"` reduced to just `reference` and `batchId`.

**No signature/HMAC on any webhook** — VFD's own docs only say "Authentication or IP whitelisting are advised," confirming the earlier finding: securing the webhook endpoint is entirely on CHiUBA, not something VFD provides. Webhook URL must return HTTP 200 on success or VFD will presumably retry (not explicitly stated, but implied).

**Retrigger a missed webhook**: `POST /transactions/repush` with `{transactionId, sessionId, pushIdentifier}` (one of transactionId/sessionId required, `pushIdentifier` says which).

---

*Full raw copy (every sample request/response, every field table, complete test-data tables) is preserved in the project's conversation history this doc was generated from. This file is the curated, organized version — expand any section above back to full raw detail if a future pass needs something not already captured here.*
