@echo off
rem Double-click: installs what is missing, starts everything, opens the three apps.
title Home Services
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\start.ps1" %*
echo.
pause
