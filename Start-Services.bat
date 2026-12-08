@echo off
REM Start-Services.bat
REM Opens PowerShell and runs the service startup script
REM Double-click this file to start all services

setlocal enabledelayedexpansion

REM Check if running as administrator
net session >nul 2>&1
if %errorLevel% neq 0 (
    echo Requesting administrator privileges...
    powershell -Command "Start-Process cmd -ArgumentList '/c %~s0' -Verb RunAs"
    exit /b
)

cd /d %~dp0..

echo Starting WiseRavenShare Services...
echo.

REM Run PowerShell script
powershell -ExecutionPolicy Bypass -File scripts\Start-Services.ps1

pause
