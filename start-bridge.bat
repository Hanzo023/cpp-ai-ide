@echo off
setlocal
cd /d "%~dp0"

echo ========================================================
echo   C++ AI Studio - Dual-Mode Local Daemon (Tier 1)
echo ========================================================
echo.

set PORT=%2
if "%PORT%"=="" (
    set PORT=3005
)

set TOKEN=%1
if "%TOKEN%"=="" (
    echo [Option 1] Press ENTER for Standalone Local Mode (100% Localhost, No Render Cloud)
    echo [Option 2] Enter 6-digit Web IDE Pairing Token (Only if connecting via remote cloud tunnel)
    set /p TOKEN="Token [Default: ENTER for Local only]: "
)

set SERVER=%3
if "%SERVER%"=="" (
    set SERVER=wss://cpp-ai-ide.onrender.com/ws/bridge
)

echo.
echo [*] Mounted Directory : %CD%
echo [*] Local Daemon Port  : http://127.0.0.1:%PORT%
if not "%TOKEN%"=="" (
    echo [*] Cloud Gateway      : %SERVER%
    echo [*] Launching Dual-Mode Daemon in background...
    node local-cpp-bridge.mjs --server "%SERVER%" --token "%TOKEN%" --port %PORT% --background
) else (
    echo [*] Cloud Gateway      : None (Standalone Localhost Mode - Render Cloud Disabled)
    echo [*] Launching Standalone Local Daemon in background...
    node local-cpp-bridge.mjs --port %PORT% --background --no-cloud
)

echo.
echo [OK] Bridge daemon is running!
echo Your browser can now connect directly to http://127.0.0.1:%PORT%
echo You can safely close this terminal window anytime.
timeout /t 3 >nul
