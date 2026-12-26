$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
$python = Join-Path $PSScriptRoot '.venv/Scripts/python.exe'
if (!(Test-Path $python) -or !(Test-Path '.next/BUILD_ID')) { throw 'Run Install.ps1 first.' }
$backendDir = if ($env:LIVETRACE_BACKEND_DIR) { $env:LIVETRACE_BACKEND_DIR } else { Join-Path $PSScriptRoot '../live_attendance_ai' }
$backendDir = (Resolve-Path -LiteralPath $backendDir).Path
if (!(Test-Path -LiteralPath (Join-Path $backendDir 'api.py'))) { throw 'Set LIVETRACE_BACKEND_DIR to the live_attendance_ai repository.' }
$databasePath = if ($env:LIVETRACE_DB) { $env:LIVETRACE_DB } else { Join-Path $backendDir 'live_trace.db' }
if (!(Test-Path -LiteralPath $databasePath) -and !$env:LIVETRACE_ADMIN_PASSWORD) {
    $initialPassword = Read-Host 'Create an admin password (10 characters minimum)' -AsSecureString
    if ($initialPassword.Length -lt 10) { throw 'Use at least 10 characters.' }
    $env:LIVETRACE_ADMIN_PASSWORD = [System.Net.NetworkCredential]::new("", $initialPassword).Password
}
$env:USERPROFILE = Join-Path $PSScriptRoot 'runtime'
$env:PYTHONUTF8 = '1'
$backendHost = if ($env:LIVETRACE_BACKEND_HOST) { $env:LIVETRACE_BACKEND_HOST } else { '0.0.0.0' }
$backend = Start-Process -FilePath $python -ArgumentList '-m','uvicorn','api:app','--app-dir',('"' + $backendDir + '"'),'--host',$backendHost,'--port','8070' -WorkingDirectory $PSScriptRoot -WindowStyle Hidden -PassThru -RedirectStandardError 'backend.log'
try {
    $connected = $false
    foreach ($attempt in 1..30) {
        try {
            Invoke-WebRequest 'http://127.0.0.1:8070/openapi.json' -TimeoutSec 2 | Out-Null
            $connected = $true
            break
        } catch { Start-Sleep -Milliseconds 350 }
        if ($backend.HasExited) { break }
    }
    if (!$connected) { throw 'FastAPI did not start. See backend.log.' }
    npm.cmd run start
} finally {
    Stop-Process -Id $backend.Id -ErrorAction SilentlyContinue
}
