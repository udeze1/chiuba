# Testing CHiUBA as a real user

This is the exact sequence for testing the app live, end to end, with a real
account against the real backend — not mocks. Follow it whenever you sit down
to test a feature in Expo.

## 1. Start the backend

```
cd backend
npm run dev
```

Confirm it's actually up before opening the app:

```
curl http://localhost:3000/health
```

Should return `"status":"ok"`. Leave this running in its own terminal for the
whole testing session.

## 2. Start Expo

```
npx expo start
```

Your phone and this machine must be on the **same Wi-Fi network**. The app
auto-detects the right IP address from Expo's Metro connection (see
`src/lib/apiConfig.ts`) — you never need to hand-configure an IP.

## 3. Create a real account (one-time, per test identity)

VFD (the bank/KYC provider) isn't connected yet, so every identity-check step
below is mocked to always succeed — but the account it creates is 100% real,
in the real database, indistinguishable from production except that the KYC
value wasn't checked against a live registry.

1. **Get Started** → enter any phone number
2. **OTP screen** → enter `000000` (the screen tells you this itself: "Use
   000000 in development mode")
3. **BVN/NIN screen** → enter any 11 digits, e.g. `12345678901`
4. **Create PIN** → set any PIN

You now have a real signed-in account with a real ₦0 balance. Log back in
with the same phone number next time — no need to re-register.

## 4. Generate real activity to look at

A brand-new account has no transaction history — that's correct, not a bug.
To see something in the Activity/Statement tab, use a real feature that
actually moves money (Add Money, a transfer, a bill payment, a group
contribution). Everything you do this way is a real ledger entry.

## Notes

- If a screen shows "Not signed in," it means exactly that — there's no
  session on the device. It is not a network error. Log in again via step 3.
- The backend is a real integration point against live Supabase — there is
  no local/offline mock database. Test accounts are never deleted (same
  policy as `backend/tests/helpers/testUser.ts`), so re-using one phone
  number across sessions is safe and expected.
