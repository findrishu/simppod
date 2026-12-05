@echo off
setlocal
cd /d "%~dp0"
set "APP_DIR=%~dp0"
if "%APP_DIR:~-1%"=="\" set "APP_DIR=%APP_DIR:~0,-1%"

if exist "%APP_DIR%\.venv\Scripts\pythonw.exe" (
    set "TARGET=%APP_DIR%\.venv\Scripts\pythonw.exe"
    set "ARGS=%APP_DIR%\desktop_app.py"
) else if exist "%APP_DIR%\dist\SimpPod\SimpPod.exe" (
    set "TARGET=%APP_DIR%\dist\SimpPod\SimpPod.exe"
    set "ARGS="
) else (
    set "TARGET=%APP_DIR%\SimpPod.bat"
    set "ARGS="
)

powershell -NoProfile -ExecutionPolicy Bypass -Command "$ws = New-Object -ComObject WScript.Shell; $lnk = $ws.CreateShortcut((Join-Path ([Environment]::GetFolderPath('Desktop')) 'SimpPod.lnk')); $lnk.TargetPath = '%TARGET%'; if ('%ARGS%') { $lnk.Arguments = '\"%ARGS%\"' }; $lnk.WorkingDirectory = '%APP_DIR%'; $lnk.IconLocation = '%APP_DIR%\frontend\assets\simppod.ico,0'; $lnk.Description = 'Launch SimpPod Music Player'; $lnk.Save(); Write-Host ('Created: ' + $lnk.FullName)"
pause
