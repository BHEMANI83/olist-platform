# Unified launcher: builds React frontend (if needed) and serves BOTH UI + API + WebSocket on http://127.0.0.1:8000
param(
    [switch]$RebuildFrontend
)

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$Python = Join-Path $Root ".venv\Scripts\python.exe"
$DistIndex = Join-Path $Root "frontend\dist\index.html"

if ($RebuildFrontend -or -not (Test-Path $DistIndex)) {
    Write-Host "Building React frontend..." -ForegroundColor Cyan
    npm --prefix (Join-Path $Root "frontend") run build
}

Write-Host "Starting unified Olist Intelligence Platform at http://127.0.0.1:8000/" -ForegroundColor Green
Write-Host "API Docs available at http://127.0.0.1:8000/docs" -ForegroundColor DarkGray

$env:PYTHONPATH = $Root
Set-Location $Root
& $Python -m uvicorn backend.app.main:app --host 127.0.0.1 --port 8000
