# Voicey Desktop for Windows (Electron)

This is the Windows app, not the website. Full installation instructions are in the root file `START_WINDOWS_APP_HERE.md`.

- `main.js`: native app, tray, shortcuts, separate admin window, Electron permissions.
- `bridge.js`: serves bundled UI files from disk and securely proxies API and WebSocket voice signaling to Render.
- `preload.js`: safe, restricted bridge between the UI and native mute command.
- `assets/`: app icon for the installer/taskbar/tray.
- `scripts/sync-ui.js`: copies current Voicey frontend from `../public` into `ui` before every desktop build.
- `ui/`: bundled Voicey HTML, CSS, JS, games and images. These are part of the installer, not downloaded from the website at launch.
- `BUILD_WINDOWS.bat`: double-click on Windows after installing Node.js to create the installer.

The exact server address is set in `bridge.js` as `https://my-voice-chat-r8ag.onrender.com`. For local test servers, set `VOICEY_SERVER_URL` to `http://127.0.0.1:<port>`.

## Build

```
npm install
npm run verify
npm run build:win
```

The GitHub workflow at `../.github/workflows/build-voicey-windows.yml` runs this build on a Windows runner and uploads the EXE.

## Security principles

Electron `nodeIntegration` is disabled, renderer sandboxing is enabled, arbitrary window navigation is denied, only local bundled UI receives microphone and screen-capture permission, screen sources require consent, the local API bridge listens on 127.0.0.1 only, and backend authentication/credit operations remain server-side.

## Limitations

This app is not offline voice chat: the existing Render service remains necessary. A server deployment notification is not a signed desktop software update; publish/rebuild a new Windows installer for client code changes. This project does not include a Windows signing certificate.

## Close behavior (v1.0.1)

Clicking the main window X quits all Voicey windows, the background proxy, the tray, and Electron. Closing the Admin window alone does not end the call. The tray menu still includes Quit.

## Version 1.0.2 changes

- Windows DPAPI-protected Remember me stores the username and PIN/password *only if checked*. The app signs in again when the server cookie has expired; manually clicking Log out removes the remembered credential.
- Windows desktop updates use verified installer assets uploaded automatically to **GitHub Releases** on every push by the workflow. Voicey uses the fixed official repository `sonliciouz-sys/voice-chat-app` for all installations; there is no user-configurable repository.
- Desktop updates appear as an in-app popup and never silently interrupt a live voice call. Click Install and restart; the app installs the downloaded verified build and reopens Voicey.
- Windows Settings → Installed apps → Voicey Desktop → Uninstall removes `%LOCALAPPDATA%/Programs/Voicey` (including Electron/Node) and local Voicey settings/credentials. Cloud accounts on Render remain.
- Installer requests Windows to remove its own downloaded `.exe` only after successful installation.

## Official repository (v1.0.3)
The updater destination is fixed to https://github.com/sonliciouz-sys/voice-chat-app. No user, friend, or new installation needs to enter any repository name. The tray's Desktop update status page is read-only.
