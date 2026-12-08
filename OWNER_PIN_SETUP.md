# Owner account: Son
1. Register the account `Son` (or `son` / `SON`) with your 4-digit PIN.
2. Redeploy or restart Render **after the account exists** to promote it to Owner.
3. Log out and log in using the same PIN, then open /admin.
4. RAZA_OWNER_USERNAME is no longer required; the Owner is fixed to Son.
5. No account is automatically created; if Son does not exist at startup, the server logs a warning. The app does not automatically grant Owner to a later signup.

Security: a 4-digit PIN and disabled 15-minute lockout are vulnerable to guessing. Protect the website before public use. Render free local SQLite storage can disappear after redeploy, so use persistent storage for accounts.
