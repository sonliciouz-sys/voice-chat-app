@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>&1
if errorlevel 1 (
  echo Node.js 22 or newer is required. Download Node.js LTS from https://nodejs.org/
  pause
  exit /b 1
)
echo [Voicey] Installing desktop build tools...
call npm install
if errorlevel 1 goto fail
echo [Voicey] Building the Windows setup installer...
call npm run build:win
if errorlevel 1 goto fail
echo.
echo DONE. Open desktop\dist to find Voicey-Setup-1.0.2-x64.exe
explorer "%~dp0dist"
pause
exit /b 0
:fail
echo.
echo Build failed. Check the error above and your internet connection.
pause
exit /b 1
