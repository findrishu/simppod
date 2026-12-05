@echo off
setlocal
cd /d "%~dp0"
title SimpPod Public Live Host

if not exist ".venv\Scripts\python.exe" (
    echo [SimpPod] First-time setup: creating virtual environment...
    where py >nul 2>nul
    if %errorlevel%==0 (
        py -3.11 -m venv .venv 2>nul || py -3 -m venv .venv
    ) else (
        python -m venv .venv
    )
    ".venv\Scripts\python.exe" -m pip install --upgrade pip
    ".venv\Scripts\python.exe" -m pip install -r requirements.txt
)

".venv\Scripts\python.exe" public_host.py
pause
