@echo off
rem Catlas Launcher - double-click me.
rem Opens the themed GUI (Check / Download / Download + install).
rem It finds the latest Catlas release for this machine, verifies the
rem SHA-256 checksum, and opens the installer. See launcher\README.md.
title Catlas Launcher
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0catlas-launcher.ps1"
pause
