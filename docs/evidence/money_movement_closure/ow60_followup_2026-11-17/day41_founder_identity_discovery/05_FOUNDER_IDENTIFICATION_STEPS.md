# 05. Safest next identification steps (founder)

**Step 1, no sharing at all.** Start the dashboard as usual (no MFA change needed) and sign in with the email you normally use. Do not type any password into chat.
* Login fails or admin pages refuse: that login is NOT an administrator. Neither record is yours, and a founder admin record would have to be created (a separate approved decision; not done).
* Dashboard loads: that login is one of the 5 active administrator records; Step 2 says which.

**Step 2, private equality check (needs your separate approval).** Tell us in words the email you used. With your approval Claude runs ONE read-only Chiuba-dev query: does an active administrator record exist for that exact address, and what is its role name. It returns only the role name and yes/no, never the address, user id or any other user.

**Step 3.** If the match is `dev_edition_super_admin` or a role-less record, decide with us whether you want (a) a proper founder administrator record created for your own login (separate approval, outside Day 41), or (b) to use the dev login after a controlled password reset. Do not run `scripts/dev_edition_admin.ts` yourself yet: it resets that account's password.

Never share a password, PIN, code, QR, secret or token with Claude or ChatGPT.
