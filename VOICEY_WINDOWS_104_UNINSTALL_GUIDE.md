# Voicey v1.0.4 — Proper Windows Uninstaller and GitHub Updates

## Official update repository (automatic)
All desktop users, without setup or typing anything, receive update checks from:
`https://github.com/sonliciouz-sys/voice-chat-app/releases/latest`

A push to GitHub runs the included GitHub Actions workflow and publishes a Windows **Release**. Only after a successful Release does the app offer an updated build. A normal Render deploy is not a Windows application release.

## Windows Installed Apps
Windows Settings → Apps → Installed apps → **Voicey Desktop** → Uninstall.

A dedicated `Voicey-Uninstall.exe` is installed in `%LOCALAPPDATA%\Programs\Voicey`, and registered as the Windows **UninstallString**, separate from the setup installer. The uninstaller:

1. Asks for confirmation.
2. Closes the matching Voicey.exe background/window processes (including Electron children).
3. Starts a temporary cleanup helper, then exits to release its own locked EXE file.
4. Removes `%LOCALAPPDATA%\Programs\Voicey` **including Electron and Node.js runtimes**, shortcuts, Windows Installed Apps registry entry, and local Voicey login data.
5. Does **not** open Voicey or delete the user's cloud accounts, game data or virtual credits on Render.

The original installer does not need to be uninstalled before installing 1.0.4. The installer replaces the broken `Voicey-Uninstall.exe` from older versions.

## Setup
Download the 1.0.4 installer and run it on Windows 10/11 x64. It installs the standalone desktop app, Desktop and Start Menu shortcuts, a real uninstaller, registers Voicey in Installed Apps, and launches Voicey at the end. On completion, the setup file deletes itself (unless Windows blocks it).

## Important deployment info
The current packaged installer was compiled in a Linux build container and **not exercised on an actual Windows desktop**. The native Win32 uninstaller, upgrade path, shortcut creation, and updater still require a real-Windows test.
