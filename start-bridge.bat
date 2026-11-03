@echo off
setlocal
cd /d "%~dp0"

echo ========================================================
echo   C++ AI Studio - Silent Background Machine Bridge
echo ========================================================
echo.

set TOKEN=%1
if "%TOKEN%"=="" (
    set /p TOKEN="Enter your 6-digit Web IDE Pairing Token (e.g. 849201): "
)

if "%TOKEN%"=="" (
    echo [Error] Pairing token is required!
    pause
    exit /b 1
)

set SERVER=%2
if "%SERVER%"=="" (
    set SERVER=wss://cpp-ai-ide.onrender.com/ws/bridge
)

echo.
echo [*] Mounting directory: %CD%
echo [*] Connecting to Web IDE: %SERVER%
echo [*] Launching background daemon...
echo.

node local-cpp-bridge.mjs --server "%SERVER%" --token "%TOKEN%" --background

echo.
echo [OK] Bridge is running in the background!
echo You can safely close this window now.
timeout /t 3 >nul
