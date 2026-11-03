@echo off
setlocal
cd /d "%~dp0"

echo ========================================================
echo   C++ AI Studio - Stopping Background Bridge Daemon
echo ========================================================
echo.

node local-cpp-bridge.mjs --stop

echo.
pause
