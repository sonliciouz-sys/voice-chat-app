# Admin route and case-insensitive usernames
- /admin and /admin.html serve the admin page to authenticated admin/owner users.
- Non-admin visitors are redirected to /?admin=1 with a sign-in explanation.
- Login and owner account lookup use SQLite COLLATE NOCASE. `Son`, `son`, `SON`
  are the same login username; passwords remain case-sensitive.
- Admin account deletion confirmation is now case-insensitive too.
- Render Environment: RAZA_OWNER_USERNAME=Son and RAZA_OWNER_PASSWORD=(12+ chars).
  Save and redeploy; log out and sign in again. Admin Panel is then in sidebar.
- If /admin returns literal Not Found after deploying, confirm Render is running
  this repository and its start command is `npm start`, not an older PHP/static app.
