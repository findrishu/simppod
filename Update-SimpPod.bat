@echo off
setlocal
cd /d "%~dp0"
title Update SimpPod

if exist ".git" (
    echo [SimpPod] Pulling latest updates from GitHub...
    git pull --ff-only
) else (
    echo [INFO] Not a git clone. Download the latest release ZIP from GitHub Releases.
)

if exist ".venv\Scripts\python.exe" (
    echo [SimpPod] Syncing Python dependencies...
    ".venv\Scripts\python.exe" -m pip install -r requirements.txt
)

echo [SimpPod] Update complete! Run SimpPod.bat to start.
pause
