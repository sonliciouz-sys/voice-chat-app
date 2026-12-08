# Voicey for Windows 1.0.3

## Ready-made setup

Run `Voicey-Setup-1.0.3-Remember-Update-Uninstall.exe` on Windows 10 or 11 x64. Internet access is required for first-time installation to download official Electron/Node runtime. The installer verifies the Electron release SHA-256 against the checksums published by Electron. Voicey launches after setup; Desktop/Start Menu shortcuts are created. After success, a helper removes the downloaded setup EXE when Windows releases its file lock. Failure to delete (permissions/security tools) does not affect Voicey.

## Remember me

Check **Remember me on this PC** while signing in. Voicey stores your username and PIN/password as a Windows DPAPI-protected encrypted blob (in your Electron app profile), **not** plaintext. At the next PC restart or application launch, Voicey can sign back in even if the server cookie expired. Click **Log out** to forget the saved credentials. A corrupted or obsolete saved login falls back to the sign-in form.

## Automatic Windows updates through GitHub

- The app looks for GitHub **Releases**, not Render web build IDs. A raw code push does NOT by itself give clients a new EXE.
- This project includes `.github/workflows/build-voicey-windows.yml`. On a push to `main` or `master`, GitHub Actions bundles the current `public/` UI and desktop code, compiles a Windows installer, verifies its JavaScript, publishes the installer and a SHA-256 file to a GitHub Release, and marks that release latest.
- **No repository setup needed:** This installer and all future builds use `sonliciouz-sys/voice-chat-app` automatically. The tray shows desktop update status, but has no GitHub repository input.
- The installed app checks GitHub at startup and periodically while running. When newer it shows an update notification and a prompt with the old/new desktop build numbers. **Install and restart** downloads, checks the published SHA-256 checksum, launches the installer and restarts Voicey. The current voice call disconnects during update, so the updater asks first.
- The repository and Releases need to be publicly readable for clients to download updates without embedding a GitHub account token. GitHub Actions must be enabled and have permission to create Releases. If your default branch is not `main` or `master`, adjust the workflow trigger.
- The initial install MUST be done once to migrate versions before automatic updates can start. v1.0.1 did not have an updater.
- The installer is not Authenticode code-signed; Windows Defender SmartScreen may show an unknown publisher warning. For public distribution, buy/use a code-signing certificate.

## Uninstall

Windows Settings → **Installed apps** → **Voicey Desktop** → **Uninstall**. This stops Voicey, removes Desktop/Start Menu shortcuts and uninstalls `%LOCALAPPDATA%\Programs\Voicey`, including the bundled Electron and Node.js runtime. It also removes Voicey local profile/remembered PIN, cookies and settings from `%APPDATA%\Voicey` and `%APPDATA%\voicey-desktop`. Server accounts/chat/virtual balances in your Render database remain untouched.

## Building your own version

The full project is included in this ZIP. The GitHub Actions workflow is already configured to compile and publish on push. You can also run:

```
node desktop/scripts/sync-ui.js
python windows-installer/package_payload.py
set GOOS=windows
set GOARCH=amd64
go build -trimpath -o Voicey-Setup-Windows-x64.exe windows-installer/main.go
```

> Node.js is needed for development/build-time only; end users do not install system Node.js. Electron bundles Node.

## Validation

JavaScript syntax and updater unit tests passed; the local desktop HTTP/API bridge registration/session/admin tests passed; the installer compiled for Windows AMD64 and embedded files were inspected. End-to-end installation, Windows credential encryption, updater download/install and uninstall still require testing on a real Windows machine.

### Official repository for everyone
The update source is permanently set to `sonliciouz-sys/voice-chat-app`. Do not configure this on user PCs. Upload this full project to that repository; a successful GitHub Actions run publishes the Windows release. Do not change Render persistent disk settings.
