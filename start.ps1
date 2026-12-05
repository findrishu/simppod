# Launch SimpPod on all local network devices (PC + Phone + Tablet)
$venvPython = Join-Path $PSScriptRoot ".venv\Scripts\python.exe"
if (-not (Test-Path $venvPython)) {
    Write-Error "Virtual environment not found at $venvPython"
    exit 1
}
$lanIp = (Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue | Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' } | Select-Object -First 1 -ExpandProperty IPAddress)
Write-Host "Starting SimpPod..." -ForegroundColor Cyan
Write-Host "  Desktop / Local : http://127.0.0.1:8000/player" -ForegroundColor Green
if ($lanIp) {
    Write-Host "  Phone / All WiFi: http://$($lanIp):8000/player" -ForegroundColor Yellow
}
& $venvPython -m uvicorn backend.main:app --host 0.0.0.0 --port 8000
