# Voicey automatic updates — no setup for users

Official GitHub repository: https://github.com/sonliciouz-sys/voice-chat-app

The application is permanently configured with this repository; old per-user repository settings are ignored.
The updater checks `releases/latest` at startup and then every five minutes. When a newer build is published it asks the user to install and restart Voicey, verifying SHA-256 first.

## Owner setup
1. Upload **the contents** of this project to the `main` or `master` branch of the above repository.
2. Enable GitHub Actions if disabled, and allow workflows to create releases (Settings > Actions > General > Workflow permissions > Read and write permissions).
3. Open the repository Actions tab and check the "Publish Voicey Windows Updates" run succeeded.
4. Verify there is a new public Release with both `Voicey-Setup-Windows-x64.exe` and `Voicey-Setup-Windows-x64.exe.sha256`. A raw push alone does not count as a released desktop build.
5. Users install the attached 1.0.3 setup once. After that, future releases are detected without any GitHub repo input.

A private repository cannot serve unauthenticated releases to all users. Make the release assets publicly accessible.
