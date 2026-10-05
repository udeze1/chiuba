# CBN Device-Binding Audit

**Status:** AUDIT, dated 2026-10-04. **Since implemented**: see `docs/CBN_DEVICE_BINDING_IMPLEMENTATION.md` for what was built, the decisions taken, test results and known limitations. The text below is the original audit, kept as the record of what was found before implementation.

## What the requirement says

The primary CBN circular was **not** read directly. This is from press coverage, which agrees on these points:
- A mobile financial app may be enabled on **one device at a time**.
- A **new device activation** is capped at **₦20,000 for the first 24 hours**.
- **Re-authentication** is required on a new device (BVN, biometrics, OTP).
- Press reports the rules as live from 1 July 2026.

Sources: [Innovation Village](https://innovation-village.com/cbn-restricts-mobile-banking-apps-to-one-device/), [Technext](https://technext24.com/2026/03/18/cbn-device-binding-rule-nigeria-fintech/), [Global Law Experts](https://globallawexperts.com/cbns-new-instantpayment-security-minimums-live-2/).

Open points: the cap wording is ambiguous (per transaction vs cumulative over 24 hours), and applicability to CHiUBA likely flows through VFD, our regulated partner. Confirm with VFD or the primary text.

## Technical approach: no IMEI

The rule requires a "single, identified device", not IMEI specifically. IMEI is the wrong tool:
- iOS never exposes it to apps; Android 10+ blocks it for ordinary apps.
- It is sensitive personal data under the NDPA.
- What we need is proof that this specific app installation is the bound one.

**Recommended:** a device-bound credential created on the phone.
- On first activation the app generates a random installation ID plus a signing key pair, held in the phone's secure storage (ideally hardware-backed: iOS Secure Enclave / Android Keystore).
- The server stores only the public key.
- Login and money-moving requests prove possession by signing a server challenge, so a copied token or cloned app cannot pose as the bound device.
- Minimum viable version: a stored installation ID (`expo-secure-store`). The stronger version is a hardware-backed signed challenge, recommended for money movement.
- Collect no IMEI, MAC address or phone number from the device; only OS type and version.

## A. Already implemented

- **Tables:** `devices` and `sessions`, `UNIQUE (user_id, device_fingerprint)`, session `is_active`, device `trusted` (`supabase/migrations/20260823_devices_sessions_hardening.sql`).
- **Login tracking:** `trackLoginDeviceAndSession()` in `backend/src/lib/deviceTracking.ts`, called from `POST /auth/login`; registers a device on first sight and emits `device_registered` and `new_device_login`.
- **Device management:** `GET` and `DELETE /auth/devices`.
- **Session kill:** `authMiddleware` rejects a session with `is_active=false`, correlated by the `session_id` decoded from the JWT.
- **Mobile storage:** `expo-secure-store`, `expo-crypto`, `expo-local-authentication` installed; PIN hash and biometric toggle in `src/lib/session.ts`.
- **Limits:** `enforceRules()` (`backend/src/lib/rules.ts`) is called by airtime, data, bill, transfer, withdraw and deposit routes and already enforces CBN tier daily limits (`CBN_LIMITS`).

## B. Missing or contradicting the requirement

1. The frontend never sends a device identifier (`deviceFingerprint` appears nowhere in `src/`), so `devices` has no real rows. `expo-device` / `expo-application` are not installed.
2. Multiple devices per user are allowed, the opposite of the rule, and every new device is marked `trusted: true` just for logging in.
3. No "currently bound device" concept: no active-device flag, no activation timestamp to measure 24 hours from.
4. A new device does not deactivate the old one; the old device's sessions stay live.
5. No step-up on a new device: login is phone plus PIN (a derived password), with no OTP, BVN or biometric re-check.
6. Tracking is advisory only: fire-and-forget with the error swallowed, fingerprint optional, never blocks anything.
7. `authMiddleware` fails open: a token with no matching `sessions` row is accepted. Money routes need to fail closed.
8. Only `/login` writes device and session rows; `/register` and `/verify-otp` also issue sessions and track nothing.
9. No ₦20,000 first-24-hour limit. `enforceRules()` has tier daily limits only; `deviceRiskThreshold` in `riskPolicy.ts` is unwired and not this feature.
10. No lost-phone recovery path.
11. No notification that the account moved to a new device (the existing `new_device_login` event covers part of it).

## C. What needs to change (plan, not implemented)

1. **Database (additive):** `activated_at` and `is_bound` on `devices`; a partial unique index guaranteeing at most one bound device per user; a public-key column; a challenge table.
2. **Mobile app:** installation ID and key pair creation and storage; send the device ID at login; sign money-route requests; a "this account is now on another device" screen.
3. **Backend login and refresh:** make the fingerprint mandatory; detect a non-bound device; require step-up (OTP, plus biometrics or liveness for high-risk cases) before binding; atomically unbind the old device and revoke all its sessions.
4. **`authMiddleware`:** fail-open stays for read-only routes; money-movement routes fail closed and require that the session belongs to the bound device.
5. **`enforceRules()` (frozen, needs approval):** a new-device-window rule blocking outflows past ₦20,000 inside 24 hours of activation. It can read the activation time itself, since every call site passes `userId`; no route changes needed.
6. **Notifications:** tell the user (and old device) about the switch, reusing an existing event if one fits. A new event needs approval; the registry is frozen.
7. **Ops/admin:** a support-assisted device reset.

## D. Decisions needed from the user

1. **₦20k semantics:** cumulative ₦20,000 outflow over the 24 hours (safer, satisfies both readings), or per transaction?
2. **Which actions count:** transfer, withdraw, airtime, data and bill clearly do. Group contributions and payouts (internal ledger movements)? Deposits and inbound credits probably not.
3. **Step-up method:** SMS OTP is the obvious choice but real SMS credentials are an existing blocker; use the mock for sandbox testing or wait?
4. **Key strength:** stored installation ID (Expo-only, easy) or hardware-backed key pair (stronger, may need a custom dev build and a native module).
5. **Existing users:** they have no bound device today; proposal is that their first login after release becomes their binding, with the 24-hour cap applying from then.
6. **Frozen items touched:** Rule Engine and `authMiddleware`; impact analysis first, then approval.
