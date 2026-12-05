@echo off
setlocal
cd /d "%~dp0"
title SimpPod Live Preview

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
    echo [SimpPod] Installing dependencies. This may take a few minutes...
    ".venv\Scripts\python.exe" -m pip install --upgrade pip
    if errorlevel 1 goto :failed
    ".venv\Scripts\python.exe" -m pip install -r requirements.txt
    if errorlevel 1 goto :failed
)

echo [SimpPod] Starting the live preview server...
start "SimpPod Live Preview Server" ".venv\Scripts\python.exe" -m uvicorn backend.main:app --host 127.0.0.1 --port 8000 --reload
echo [SimpPod] Waiting for the server to start...
powershell -NoProfile -ExecutionPolicy Bypass -Command "$ready = $false; for ($i = 0; $i -lt 40; $i++) { try { $r = Invoke-WebRequest -Uri 'http://127.0.0.1:8000/api/health' -TimeoutSec 2; if ($r.StatusCode -eq 200) { $ready = $true; break } } catch {}; Start-Sleep -Milliseconds 750 }; if ($ready) { Start-Process 'http://127.0.0.1:8000/player'; exit 0 } else { exit 1 }"
if errorlevel 1 (
    echo [ERROR] SimpPod did not become ready. Check the server window for details.
    pause
    exit /b 1
)
echo [SimpPod] Live preview opened at http://127.0.0.1:8000/player
echo Keep the server window open while using SimpPod.
exit /b 0

:failed
echo [ERROR] Setup failed. Check your internet connection and Python installation.
pause
exit /b 1
