// ── G1 / B2 compatibility switches (founder-approved build, 9 December 2026). BOTH ARE OFF. ─────────────────────────────────────────────────────────────────────────
// Deliberately imports nothing, so any module and any test can read it. An object only so tests can exercise the switched-on behaviour; nothing in the product changes it.
//
//   requirePinForReplacement      Option B. When true, a phone code ALONE never replaces an existing bound phone: the code step issues a session with NO bound phone and
//                                 answers "replacement pending", and the replacement completes only through POST /auth/device-replacement/replace (the Login PIN proved from the
//                                 new phone). When false (today's behaviour) a phone code replaces the bound phone. Turning it on is a separately approved edit, made only after the
//                                 new app build is on every test phone: the server has no app-version signal, so an older build would otherwise be stuck at the PIN screen.
//                                 Rolling back is turning it off: no data changes.
//   allowUnboundRecoveryRequests  B2. When true, a phone that is not bound may FILE a forgotten-PIN recovery request and, once a case is approved, complete it. When false the
//                                 routes answer "unavailable". Even when true, nothing can be approved while no separate contact channel exists, no second reviewer exists and the
//                                 review-only safeguard is on: it is NOT a working recovery service, and must not be presented as one.
//   requireBoundPhoneForStageAReads  R2 Stage A. When true, the high-sensitivity READ routes that carry middleware/requireBoundPhoneForReads.ts (wallet balance, account details, transactions, ledger, recent recipients, account limits;
//                                 group lists and details; utilities recent numbers and airtime schedules) need a session on the bound phone, exactly as the money routes do. When false (today) nothing changes. Off until the hosted
//                                 session-row question and the phone checks are answered.
//   requireBoundPhoneForStageBReads  R2 Stages B, C and E. When true, the profile read (GET /auth/me), the device list (GET /auth/devices), the notification list, unread count and deep-link reads, and the referral list need a
//                                 session on the bound phone. When false (today) nothing changes. Its own switch, off until the hosted session-row question and the phone checks are answered.
export const deviceReplacementPolicy = { requirePinForReplacement: false, allowUnboundRecoveryRequests: false, requireBoundPhoneForStageAReads: false, requireBoundPhoneForStageBReads: false };
