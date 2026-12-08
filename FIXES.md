# Fixes
- Admin page is handled by Node at /admin, /admin/, /admin.html, /admin/index.html.
- You must be logged in as an owner/admin to see it. Non-admins redirect to login.
- Usernames are case-insensitive (`Son` = `son` = `SON`) for login and owner provisioning.
- Removed the 15-minute login lockout and its failed-login counter.
- Passwords are still case-sensitive.
- Render: Build `npm install`, Start `npm start`, Node >=22.13.
- Set RAZA_OWNER_USERNAME and RAZA_OWNER_PASSWORD (12+ characters) in Render Environment.
- If /admin is still a literal 404, Render is serving an old deployment or a static site.
- Security: removing the timed lockout makes brute-force attacks easier. Use strong owner passwords.
