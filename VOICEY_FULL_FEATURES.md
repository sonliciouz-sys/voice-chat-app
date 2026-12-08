# Voicey complete game + voice-safe admin update

## Included
- Arcade: Mines, Dragon Tower, Chicken Crossing, Dice, Coin Flip, Roulette, Slots, Wheel, Plinko, Keno, Blackjack, Limbo.
- Cases, virtual skin inventory, selling, and member-to-member virtual item trade with SQLite persistence.
- Existing Hi-Lo, Rocket Run, Gold Rush, Thunder Temple, Candy Cascade and all V13 arcade games.
- Shop cosmetics, wallet transfers, top-ten leaderboard, administrator wallet balance adjustments.
- Chat attachments/images (up to 30 MB) stored under DATA_DIR/uploads.
- Admin opens in a separate tab/window and can return to the running voice tab without leaving the call.
- Build version popup, existing UI and login flow retained.

All balances, progress, trades, attachments, profiles, sessions and role data are held in SQLite in `DATA_DIR`.
Render persistent disk: mount `/var/data`, set environment `DATA_DIR=/var/data`.
Upload extracted project to GitHub, Render > Manual Deploy > Deploy latest commit.

Note: A redeploy of the single Render Node service itself interrupts every connected WebRTC signaling connection; opening Admin while Voicey is running does not.
All credit amounts, prizes and case items are fictional and have no real-world monetary value.
