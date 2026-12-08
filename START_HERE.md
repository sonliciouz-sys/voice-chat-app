# VOICEY — complete games edition

1. Extract the **entire** ZIP; upload files/folders (not the parent directory) to your existing GitHub repository.
2. Open your existing Render Web Service > **Manual Deploy** > **Deploy latest commit**.
3. Do not delete the existing Render persistent disk; keep mount path `/var/data` and environment `DATA_DIR=/var/data`.
4. Open the website and sign in with your existing account. Your existing Son Owner account and four-digit PIN remain unchanged.
5. Click **ADMIN PANEL** from voice to open the dashboard in a new tab while staying connected in the original voice tab.
6. Return using **Back to voice chat** on Admin; it focuses the original tab when available.

See VOICEY_FULL_FEATURES.md for a feature list. No database wipe or migration is required. New SQLite tables are created automatically in the existing database.

**Important:** Voice depends on working browser WebRTC and your configured STUN/TURN provider. A new Render deployment will interrupt active voice calls, even though opening Admin no longer causes navigation away from an existing voice call. Virtual credits have no real-world value.
