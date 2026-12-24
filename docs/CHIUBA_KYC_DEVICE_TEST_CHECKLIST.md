# CHIUBA KYC — device test checklist (Stage 4, requirement 1) — NOT YET RUN
No device was available to me, so **no device verification is claimed**. Run this on an iPhone against a Chiuba-dev backend started with `KYC_TIER_GATE_ENFORCED=true` and mock providers, with synthetic phone numbers. Record pass/fail, the date, the app build and a screenshot for each line, then tell me and I will record it as evidence.
## A. Onboarding order (new synthetic customer)
1. Enter BVN (or NIN) — expect success; the app moves to the selfie step. **Check:** Home is not reachable yet; if you can see a balance screen, note it.
2. Close the app now, reopen — expect to land back on the selfie step, not Home and not PIN.
3. Complete the selfie — expect PIN creation next; after the PIN, Home.
4. Repeat steps 1-3 with the other identifier (BVN vs NIN) on a second synthetic customer.
5. Try to create the PIN before the selfie (if the app allows any path) — expect a refusal.
## B. Profile screen (verified customer)
6. Open Edit Profile — **Full Name and Date of Birth must appear as locked fields** with the text "Confirmed during identity verification. If it is wrong, tap to contact support." No keyboard, no date picker.
7. Tap the locked name — expect Contact Support with the topic "Account & Profile" preselected; submit a test ticket.
8. Change occupation or address and Save — expect "Profile Updated" and the change kept; the name and date unchanged.
9. For a NIN customer, the identity row reads "Verified (NIN)".
## C. Held-balance message (restricted customer)
10. Send a synthetic inbound credit to a customer who has NOT completed the selfie (the staging helper `s4_rehearsal_inbound.js` does this), then open Home — expect the balance shown **and** the line "Your money is safe. It will be available to spend once your identity verification is complete."
11. Try Send / Withdraw / Airtime — expect refusal (a PIN/device screen may come first for a customer with no PIN; note which message you see).
12. Complete verification for that customer (selfie) — expect the message to disappear on the next refresh and the balance to become spendable.
13. A verified customer's Home shows no held-balance message.
## D. General
14. No crash, no blank screen, no raw error text on any step above.

## E. Selfie photo cleanup on leaving the screen (added 2026-12-01; NOT YET DEVICE-VERIFIED)
The liveness screen now removes the prepared photo from the app's cache whenever the customer leaves the screen for any reason. Verify on a real phone (iOS and Android where possible), using a synthetic customer:
15. Take a selfie, then go Back **without** pressing Continue. Using a file browser or developer tooling for the app's cache directory, confirm the prepared photo file is gone.
16. Take a selfie, turn on airplane mode, press Continue (network failure keeps the photo so the customer can retry), then leave the screen: confirm the file is gone.
17. Take a selfie and complete the step normally: confirm no photo file remains.
18. Take a selfie and force-quit the app: **expected limitation:** the file may remain (a force-quit cannot run cleanup); record what you observe.
19. Record device, operating-system version and result for each of 15 to 18. **Until this section is run on a device, the cleanup is type-checked only and must not be described as device-verified.**

**Consolidation note (2026-12-01):** the full liveness-screen and photo-cleanup test list (D-L1 to D-L13) and the future VFD API test plan now live in `CHiUBA_REAL_DEVICE_TESTING.md` section 7F, the single authoritative device-testing reference. Section E above is retained as the short form; do not maintain a second copy. Status: IMPLEMENTED — NOT DEVICE-VERIFIED.
