# Group invitation link: what is built, and what still needs an account, a build or a decision

Updated 2026-10-30 (second pass). Domain: **https://chiuba.com** (exact spelling; never `chiuba.app` or `chuba.com`). Read with `backend/src/lib/groupInvitationLinks.ts`, `backend/src/lib/inviteRouting.ts`, `backend/src/routes/invitePublic.ts`, `src/lib/pendingInvite.ts`, `src/lib/installReferrer.ts`, `src/lib/groupInvites.ts` and `GROUP_ADMISSION_MIGRATION_RENEWAL_IMPLEMENTATION.md` (section 19).

**Status in one line:** everything that can be built and verified without a phone, an Apple or Google account, a signed build or a store listing is built and verified, including the hosted database safeguard on Chiuba-dev. **The complete journey does not work yet**, because it depends on the external items in section 6. The switches `ENABLE_GROUP_INVITATIONS` and `ENABLE_PUBLIC_GROUP_JOINING` are `false` and stay false until you decide otherwise. Nothing has been tested on a physical device; all device tests are recorded, pending, in `CHiUBA_REAL_DEVICE_TESTING.md` section 7C.

## 1. The product behaviour (built)

- One active link per group, shared with many people, valid 24 hours, replaced when the leader generates a new one, stoppable early. Only the current leader can generate or stop it; if they lose leadership it stops working. Admissions through a link are capped (free capacity when it was made, never above 50). Opening a link admits nobody and holds no seat; each person accepts on the Home card, where the database decides capacity and the membership limit. No phone-number invitation exists.
- The link is `https://chiuba.com/invite/<token>`: 32 random bytes, only a SHA-256 hash stored.
- A pending invitation appears in a card **directly below the wallet/balance card** on Home (`HomeScreen.tsx` + `GroupInviteCard.tsx`), with the group, leader, contribution and, under "View details", cycles, start date, payout order and places left, plus Accept and Decline. Several at once are shown, one card each. What the card shows and does is decided in `src/lib/groupInvites.ts` (tested). It refreshes when the screen is shown, when the app returns to the foreground, and when a link has been redeemed. It stays until accepted, declined, or no longer acceptable (then it says why, with Dismiss).

## 2. What happens when the link is tapped

| Situation | What happens | Status |
|---|---|---|
| Chiuba installed (iPhone or Android) | The operating system opens the app directly (Universal Link / App Link). The app remembers the token, waits through sign-in, redeems it for the signed-in account, and the Home card appears. If the person is logged out, the invitation is preserved through login. | App side built and tested with replaced phone libraries. **Needs sections 3, 4 and 6.** |
| Not installed, **iPhone** | The browser asks `chiuba.com`, which answers with a bare 302 to the App Store listing. No page is shown. After installing and creating an account the person **taps the original link again**; the app authenticates them and the server re-checks the invitation before it is shown. | Built and tested. **Automatic recovery after an iPhone install is NOT supported in this version** (see 5). |
| Not installed, **Android** | The same bare 302, to the Google Play listing, with the token in the Play `referrer`. After install the app reads the Install Referrer once and treats it like a tapped link. | Built and tested with replaced phone libraries. Needs sections 3, 4, 6 and a device. |
| Desktop, unknown device, or a store address not configured | A bare 302 to the website home. Nothing about the invitation is carried. | Built and tested. |

The redirect is `GET /invite/:token` (`backend/src/routes/invitePublic.ts`). It never reads the database, never validates the token (the app does that on the server after sign-in), takes every destination from validated configuration (never from the request), carries no body, and shows no page. The token is masked in the server's request log (`/invite/[REDACTED]`).

## 3. Domain, hosting and routing

**Inspected 2026-10-30 (read-only requests to the public site):** `chiuba.com` is live and **hosted on Netlify** (every response carries `server: Netlify` and a Netlify request id; `www.chiuba.com` redirects to the apex). Today it serves only the marketing site: `/invite/<anything>` returns the website's own HTML 404 and both `/.well-known/` files return 404. There is no `netlify.toml` or `_redirects` in the repository.

**What the host must do:** Netlify cannot choose a destination by device, so exactly these three path families are proxied to the backend; everything else stays the website:
- `/invite/*`
- `/.well-known/apple-app-site-association`
- `/.well-known/assetlinks.json`

**Prepared (needs one value that does not exist yet):** `scripts/render-hosting-rules.js` renders the exact Netlify rules. The backend's public address is not recorded anywhere in the repository (no production backend is deployed yet), so it is a required argument and nothing is guessed:

```
node scripts/render-hosting-rules.js --host netlify --backend https://<public backend address> --out website/public
```

That writes `website/public/_redirects` (Vite copies `public/` into the build). Then redeploy the site. The generator refuses a non-https address, credentials, a path, `localhost`, an IP address, or `chiuba.com` itself. A Vercel form (`--host vercel`) is also supported in case the host changes.

**Not verifiable from here, so it is checked after deployment:** that Netlify's proxy returns the backend's 302 and its headers unchanged. `scripts/verify-invite-routing.js` checks exactly that from the outside (section 7). If Netlify rewrote the response, the alternative is a Netlify Edge Function that does the same device check (not built; it would duplicate `inviteRouting.ts`).

## 4. Identifiers, association files and signing

**The app identifiers that actually exist**
- **Developer Edition** (`APP_VARIANT=development`, `app.config.js`): iOS bundle identifier and Android package are both **`app.chiuba.dev`**. Pre-launch testers install this (`eas.json` profile `developer-edition`).
- **Production app** (`app.json`): **no `ios.bundleIdentifier` and no `android.package` are defined anywhere.** They have not been chosen, so they cannot appear in a production association file or store listing. This is your decision. `scripts/check-invite-link-config.js` reports it as pending; with `--strict` it fails.

**Already declared in the repository (`app.json`, inherited by the Developer Edition):** iOS `associatedDomains: ["applinks:chiuba.com"]` and an Android `https` intent filter for `chiuba.com`, path prefix `/invite`, `autoVerify: true`. These are native settings: they take effect only in a **new signed native build** (not over the air, not in Expo Go).

**The association files are served by the backend from environment variables** and return 404 until complete (a wrong file is worse than none):

| Variable | Meaning | Where the value comes from |
|---|---|---|
| `APPLE_TEAM_ID` | 10-character Apple team id | Apple Developer account |
| `IOS_BUNDLE_IDS` | comma list, e.g. `app.chiuba.dev` | the identifiers above |
| `ANDROID_PACKAGE_NAMES` | comma list, e.g. `app.chiuba.dev` | the identifiers above |
| `ANDROID_SHA256_FINGERPRINTS` | comma list of signing-certificate SHA-256 fingerprints, `AA:BB:…` (32 bytes) | `eas credentials -p android` for an EAS-signed build; **Play Console > App integrity > App signing key certificate** for a Play App Signing release. Use the key that signs the build being tested. |
| `IOS_APP_STORE_URL` | the App Store listing, `https://apps.apple.com/…` | after the app exists in App Store Connect |
| `ANDROID_PLAY_STORE_URL` | `https://play.google.com/store/apps/details?id=<package>` | after the app exists in Play Console |
| `PUBLIC_WEB_URL` | defaults to `https://chiuba.com/` | only to override |

**Validation (built and tested):** malformed values are ignored and never used; a store address that is not an official Apple or Google address is rejected (no open redirect). In **production** (`productionReadinessGate.ts`): any malformed link setting **refuses the boot**; with invitations **off**, absent settings are only reported; with invitations **on**, boot is refused until all six are set. Values are never printed.

**Signing:** a wrong or missing Android fingerprint means Android does not verify the link: it opens the browser, the server then sends the person to Google Play **even though the app is installed**. Both editions claim `chiuba.com/invite/*`; if both are installed on one phone the operating system chooses, so pre-launch testing should have only the Developer Edition installed.

## 5. Recovering an invitation after install

**Android: implemented, untested on a device.** `src/lib/installReferrer.ts` reads the Google Play Install Referrer once per install (`expo-application`, installed and declared in `package.json`), accepts only a token of the exact shape of a link token, and hands it to the same pending-invitation path as a tapped link. It is validated again on the server after sign-in; an expired, replaced, revoked or used-up invitation is refused. Needs a native build that includes `expo-application`.

**iPhone: automatic recovery is NOT supported in this initial version, by decision.** The agreed approach is: no third-party deferred-deep-link provider and no intermediate landing page. iPhone has no install referrer. If Chiuba is not installed the person goes straight to the App Store; after installing and creating an account they tap the original link again. Chiuba then opens, signs them in, redeems the link and re-checks it on the server before showing the Home card (tested: `invite-app-journey` "iPhone" tests, including expired, revoked, replaced, exhausted and rule-blocked cases, each shown once and the token never displayed). If a provider (for example Branch) is wanted later, it needs an account, an SDK, a native rebuild, privacy disclosures and a compatibility check with React Native 0.86 / Expo 57; that is a separate decision.

The 24-hour lifetime applies throughout: someone who installs after the link expired needs the leader to generate a new one.

## 6. What still needs an account, a build or a decision (exact actions)

| # | Needed | Action | Who |
|---|---|---|---|
| 1 | Production `ios.bundleIdentifier` and `android.package` | Choose the two identifiers and add them to `app.json`; the repository check then passes with `--strict` | You |
| 2 | Backend public address | Deploy the backend over HTTPS and note its address | You / infrastructure |
| 3 | Netlify routing | Run the `render-hosting-rules.js` command in section 3 with that address, commit `website/public/_redirects`, redeploy the site | You (or me, once 2 exists) |
| 4 | Apple team id and bundle ids | Apple Developer account; set `APPLE_TEAM_ID`, `IOS_BUNDLE_IDS` in the backend environment | You |
| 5 | Android signing fingerprint(s) | Obtain from EAS credentials or Play Console (table above); set `ANDROID_PACKAGE_NAMES`, `ANDROID_SHA256_FINGERPRINTS` | You |
| 6 | Signed native builds | EAS iOS and Android builds that include the `app.json` link settings and `expo-application`; the Associated Domains capability on the Apple account | You |
| 7 | Store listings | Create the App Store and Google Play listings; set `IOS_APP_STORE_URL`, `ANDROID_PLAY_STORE_URL` | You |
| 8 | Verify | `node scripts/verify-invite-routing.js https://chiuba.com` must report every check PASS | Anyone |
| 9 | Physical-device tests | `CHiUBA_REAL_DEVICE_TESTING.md` section 7C, rows 114–141 | You |
| 10 | Switch on | `ENABLE_GROUP_INVITATIONS = true` only after 1–9, and the invitation migrations are on the target database | You decide |

No account was created, nothing was bought, and no cost was incurred.

## 7. Tools added

| Tool | Purpose | Network |
|---|---|---|
| `scripts/check-invite-link-config.js` (also a CI step) | The repository declares the domain for Universal Links / App Links, the Developer Edition inherits it, the default link address is exactly `https://chiuba.com`, no wrong spelling exists in source, and the public routes are mounted. Pending production identifiers are reported (errors with `--strict`). | none |
| `scripts/render-hosting-rules.js` | Renders the Netlify (or Vercel) rules for the three path families to a validated backend. | none |
| `scripts/verify-invite-routing.js <base>` | After deployment: association files served directly as JSON with the right shape; iPhone/Android/desktop redirects are bare 302s to the right place; the Android referrer carries the token. 12 checks. | reads only |
| Production readiness gate | Refuses a production boot for malformed link settings, and for missing ones once invitations are on. | none |

**Baseline recorded 2026-10-30, before any routing exists:** `verify-invite-routing.js https://chiuba.com` reports 12 of 12 FAIL (association files and `/invite/*` return the website's HTML 404).

## 8. Database (complete on Chiuba-dev)

`supabase/migrations/20261030120000_group_invitation_one_open_link.sql` adds a partial unique index so a group can have only one unrevoked link, even if two requests arrive together. **Applied to Chiuba-dev (`pjvspgmciblnmmulkena`) on 2026-10-30 and verified in the hosted catalog** (unique, valid, ready; column `group_id`; predicate `(revoked_at IS NULL)`); the migration history records exactly `20261030120000 group_invitation_one_open_link`. Verified on the hosted database in aborting transactions: a second open link is refused with `23505` naming the index; regeneration works; an expired-but-unrevoked link still counts as open (so the app retires it first); other groups are independent; three real simultaneous sessions are serialised (one inserted, one blocked, one waited 27.4 s and inserted only after the first aborted). The rollback SQL (`supabase/proposed/…down.sql`, outside `migrations/` on purpose) was rehearsed on the hosted database and left nothing behind. All record counts and the sum of balances are identical to before. Production is untouched.
