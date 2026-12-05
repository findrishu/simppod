@echo off
setlocal
cd /d "%~dp0"
title SimpPod Desktop Player

if not exist ".venv\Scripts\python.exe" (
    echo [SimpPod] First-time setup: creating virtual environment...
    where py >nul 2>nul
    if %errorlevel%==0 (
        py -3.11 -m venv .venv 2>nul || py -3 -m venv .venv
    ) else (
        python -m venv .venv
    )
    if not exist ".venv\Scripts\python.exe" (
        echo [ERROR] Python 3.10+ is required. Install Python from https://www.python.org/downloads/
        pause
        exit /b 1
    )
    echo [SimpPod] Installing dependencies...
    ".venv\Scripts\python.exe" -m pip install --upgrade pip
    ".venv\Scripts\python.exe" -m pip install -r requirements.txt
)

echo [SimpPod] Launching desktop window...
".venv\Scripts\python.exe" desktop_app.py
