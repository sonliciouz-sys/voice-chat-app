# Original RazaVoice design + Metered TURN
Upload the extracted contents to the GitHub repository root, preserving public/.
Render: Node Web Service, build `npm install`, start `npm start`. Node 22.13+ required.
Set RAZA_OWNER_USERNAME and RAZA_OWNER_PASSWORD (at least 12 chars) in Render Environment for admin access.
Metered credentials supplied by user are preconfigured; rotate using TURN_USERNAME and TURN_PASSWORD in Render Environment.
TURN is visible to browsers and requires an active Metered account/quota.
20 participants is a WebRTC peer-to-peer mesh, not an SFU; performance is not guaranteed.
The original source has some games and uploads that return HTTP 501 (not implemented). Those remain unimplemented.
Free Render local SQLite data is ephemeral; persistent storage needs a disk on an eligible plan and DATA_DIR.
Live voice connection testing has not been performed.
