# Voicey for Windows — Install it like Discord

This ZIP contains your **complete current Voicey website** plus a separate **real Windows desktop client**, built with Electron (the same class of technology used for the Discord desktop application). The desktop application's interface, JavaScript, CSS, and images are **bundled into the installed EXE**, not opened in Edge or loaded from your Render web page.

The installed app uses your EXISTING Voicey Render backend for login, voice signaling, games, shop, member directory, inventory, trades and virtual credits, so all users share the same data and accounts. You do not need a separate desktop backend or database.

## Easiest path: GitHub creates the Windows installer

1. Extract **all files** from this ZIP into your existing Voicey GitHub repository, preserving the `desktop` and `.github/workflows` folders. You may also use a new GitHub repository for the entire project.
2. Push/commit those files to GitHub.
3. Open your repository on GitHub -> **Actions** -> **Build Voicey Windows Installer** -> newest workflow run (or **Run workflow**).
4. When the run finishes successfully, open its **Artifacts** section and download **Voicey-Windows-Setup-v1.0.0**.
5. Extract that GitHub artifact ZIP. Inside is **Voicey-Setup-1.0.0-x64.exe**.
6. Double-click the EXE on **Windows 10/11 64-bit**. Choose an installation directory, then launch Voicey from the Start Menu or desktop icon.
7. Log in with your existing Voicey account/PIN. Use the app exactly as you use the website. Nothing needs to change on your Render persistent disk.

> An unsigned privately built Windows installer may display a Microsoft SmartScreen publisher warning. For broader distribution, sign the installer with a trusted Windows code-signing certificate. Avoid installing packages that you did not build or obtain from someone you trust.

## Alternative: build the installer on your Windows PC

Install the current Node.js LTS on Windows, open this project's `desktop` folder, then double-click `BUILD_WINDOWS.bat`. The finished installer is saved under `desktop/dist/`.

Or from PowerShell:

```
cd desktop
npm install
npm run build:win
```

## Real desktop features

- Installed Start Menu shortcut, Desktop shortcut, normal Windows app window and taskbar entry.
- Native system tray: close the window without terminating an active voice call, reopen by clicking the tray icon, or choose Quit Voicey to exit fully.
- Native microphone mute shortcut: **Ctrl + Shift + M** (can be used when the app is in the background).
- Screen/window share picker and microphone/camera permission handling.
- Admin Panel opens in **another Voicey app window** so your ongoing voice call isn't disrupted.
- Shared voice, games, shop, credits and members on `https://my-voice-chat-r8ag.onrender.com`.
- Current Voicey HTML/CSS/JS/icons/graphics are bundled locally when the Windows app is compiled. It is NOT an Edge shortcut or a BrowserWindow loading the remote website URL.
- The existing Render server build notifications remain active inside the app; choosing Update reconnects the bundled app UI. **A new desktop app release** still requires installing a new EXE from GitHub. Server updates and Windows installer updates are separate.

## Important details

- Internet access is required for login, members, multiplayer voice, games, and shop transactions; these still run on your Render server.
- Do not change your current persistent disk or `DATA_DIR=/var/data`.
- GitHub Actions can compile Windows installers on Microsoft-hosted `windows-latest` runners; you do not need to install Windows build tools on Render.
- Your root `package.json` and Render server remain unchanged; the desktop app has its own `desktop/package.json` and Windows build workflow.
- Build version for the Windows app starts at **1.0.0**. Change `desktop/package.json` version before building new Windows installer releases.
- **Code security note:** your existing website's source contains a hardcoded fallback Metered TURN credential. For public repositories, remove it from the source and set TURN credentials only in Render environment variables, rotating any previously exposed credential first.

## Validation performed for this ZIP

- Windows app source files passed Node JavaScript syntax checks.
- Bundled local interface generation and browser-session bootstrap passed local tests.
- Login/registration, CSRF cookies, admin access and persistent member data passed local end-to-end API tests via the desktop bridge.
- Live build events, static asset loading and a WebSocket upgrade handshake passed local integration tests.
- A native Windows/Electron runtime and Windows EXE installer could not be compiled or exercised in this Linux execution environment without downloading build dependencies; the GitHub workflow performs that build on Windows.

## Updated in 1.0.3
All users automatically receive desktop updates from `https://github.com/sonliciouz-sys/voice-chat-app/releases/latest`. You no longer need to set or enter the GitHub repository. A desktop app update only becomes available after GitHub Actions publishes a Windows installer release from this repository.
