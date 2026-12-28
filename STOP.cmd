@echo off
rem Double-click: stops the apps and the database. Nothing is deleted.
title Home Services - stop
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\stop.ps1"
echo.
pause
