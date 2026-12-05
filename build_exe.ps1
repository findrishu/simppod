# Build standalone Windows desktop software (no Python required on target PC)
$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
$venvPy = Join-Path $PSScriptRoot ".venv\Scripts\python.exe"
if (Test-Path $venvPy) {
    $pyExe = $venvPy
} else {
    $cmd = Get-Command python -ErrorAction SilentlyContinue
    if (-not $cmd) {
        Write-Error "Python 3.11+ was not found. Install Python or run SimpPod.bat first."
        exit 1
    }
    $pyExe = $cmd.Source
}

Write-Host "Ensuring PyInstaller & Pillow are installed..." -ForegroundColor Cyan
& $pyExe -c "import PyInstaller, PIL" 2>$null
if ($LASTEXITCODE -ne 0) {
    & $pyExe -m pip install --quiet pyinstaller pillow
}
$denoBin = & $pyExe -c "import deno; print(deno.find_deno_bin())"
if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $denoBin)) {
    Write-Error "Deno was not found. Install requirements.txt before building the EXE."
    exit 1
}

$commonArgs = @(
    "--noconfirm",
    "--clean",
    "--windowed",
    "--icon", "frontend\assets\simppod.ico",
    "--add-data", "frontend;frontend",
    "--add-data", "Videos;Videos",
    "--add-data", "VERSION;.",
    "--add-data", "LICENSE;.",
    "--add-data", "THIRD_PARTY_LICENSES.md;.",
    "--add-data", "README.md;.",
    "--hidden-import", "uvicorn.logging",
    "--hidden-import", "uvicorn.loops.auto",
    "--hidden-import", "uvicorn.protocols.http.auto",
    "--hidden-import", "uvicorn.protocols.websockets.auto",
    "--hidden-import", "uvicorn.lifespan.on",
    "--hidden-import", "websockets",
    "--hidden-import", "sklearn.utils._cython_blas",
    "--hidden-import", "sklearn.linear_model",
    "--hidden-import", "sklearn.feature_extraction.text",
    "--hidden-import", "email.parser",
    "--hidden-import", "email.policy",
    "--collect-all", "ytmusicapi",
    "--collect-data", "cryptography",
    "--hidden-import", "yt_dlp",
    "--hidden-import", "deno",
    "--collect-all", "yt_dlp_ejs",
    "--add-binary", "$denoBin;."
)

Write-Host "Building SimpPod folder distribution (dist\SimpPod\SimpPod.exe)..." -ForegroundColor Cyan
& $pyExe -m PyInstaller @commonArgs --onedir --name "SimpPod" desktop_app.py

Write-Host "Packaging dist\SimpPod-Windows.zip..." -ForegroundColor Cyan
$zipPath = Join-Path $PSScriptRoot "dist\SimpPod-Windows.zip"
if (Test-Path $zipPath) { Remove-Item $zipPath -Force }
Compress-Archive -Path (Join-Path $PSScriptRoot "dist\SimpPod\*") -DestinationPath $zipPath

Write-Host "Building single-file portable EXE (dist\SimpPod-Portable.exe)..." -ForegroundColor Cyan
& $pyExe -m PyInstaller @commonArgs --onefile --name "SimpPod-Portable" desktop_app.py

Write-Host "Done! Ready to distribute:" -ForegroundColor Green
Write-Host "  - Single-click EXE : dist\SimpPod-Portable.exe"
Write-Host "  - Portable Folder  : dist\SimpPod\SimpPod.exe (zipped in dist\SimpPod-Windows.zip)"
