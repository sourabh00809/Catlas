@echo off
rem Launch Catlas right now from this repo (no install needed).
rem Runs the Electron app against the current source: it auto-detects a
rem real Python 3.11 for the bundled backend, so dev launches work even
rem when `python` on PATH is the Microsoft Store stub.
title Catlas
if not defined CODE_ATLAS_PYTHON (
  if exist "%LOCALAPPDATA%\Programs\Python\Python311\python.exe" set "CODE_ATLAS_PYTHON=%LOCALAPPDATA%\Programs\Python\Python311\python.exe"
)
cd /d "%~dp0desktop"
call npm start
pause
