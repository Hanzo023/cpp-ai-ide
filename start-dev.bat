@echo off
setlocal
cd /d "%~dp0"

echo ========================================================
echo   C++ AI Studio - Launching Local Development IDE
echo ========================================================
echo.
echo [*] Starting Backend (port 3001) ^& Vite Client (port 5173)...
echo [*] Web IDE URL: http://localhost:5173
echo.

start "" "http://localhost:5173"
npm run dev
