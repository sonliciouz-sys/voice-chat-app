# Voicey Windows Installer v1.0.1

- Launch the Windows installer EXE. Internet connection is required for **first** install because it downloads the official Electron runtime with SHA-256 validation. Node.js is already bundled within Electron.
- The installer creates a **Voicey.lnk** shortcut on the Desktop and in the Start Menu. Windows Script Host is used first with a PowerShell fallback. The shortcut targets `%LOCALAPPDATA%\Programs\Voicey\Voicey.exe`.
- Existing Voicey installations are updated **in place** from the embedded app bundle without re-downloading Electron; shortcuts are refreshed and Voicey launches at the end.
- Clicking X on Voicey's **main window** exits Electron and closes the system tray. Closing the separate Admin window alone does not disconnect voice.
- Your Voicey accounts/credits remain on Render, not in the Windows installer.
- Code signing is not included. Windows may warn about an unknown publisher. This build has been compiled and tested statically, but not run on a real Windows desktop in this environment.
