@echo off
setlocal

set "ACTION=%~1"
if "%ACTION%"=="" set "ACTION=start"

if /I "%ACTION%"=="start" (
    wscript //B //Nologo "%~dp0dev-silent.vbs" start
    exit /b %ERRORLEVEL%
)

powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "%~dp0dev-silent.ps1" -Action "%ACTION%"
exit /b %ERRORLEVEL%
