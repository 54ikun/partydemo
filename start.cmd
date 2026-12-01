@echo off
setlocal
cd /d "%~dp0"
set "BUNDLED_NODE=%USERPROFILE%\.workbuddy\binaries\node\versions\22.22.2-6"
if exist "%BUNDLED_NODE%\node.exe" set "PATH=%BUNDLED_NODE%;%PATH%"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js not found. Install Node.js 22.12 or newer.
  pause
  exit /b 1
)
node tools/start.mjs
if errorlevel 1 pause
