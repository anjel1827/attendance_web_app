$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
$python = Join-Path $PSScriptRoot '.venv/Scripts/python.exe'
if (!(Test-Path $python) -or !(Test-Path '.next/BUILD_ID')) { throw 'Run Install.ps1 first.' }
if (!(Test-Path 'backend/live_trace.db') -and !$env:LIVETRACE_ADMIN_PASSWORD) {
    $initialPassword = Read-Host 'Create an admin password (10 characters minimum)' -AsSecureString
    if ($initialPassword.Length -lt 10) { throw 'Use at least 10 characters.' }
    $env:LIVETRACE_ADMIN_PASSWORD = [System.Net.NetworkCredential]::new("", $initialPassword).Password
}
$env:USERPROFILE = Join-Path $PSScriptRoot 'runtime'
$env:PYTHONUTF8 = '1'
$backend = Start-Process -FilePath $python -ArgumentList '-m','uvicorn','api:app','--app-dir','backend','--host','127.0.0.1','--port','8070' -WorkingDirectory $PSScriptRoot -WindowStyle Hidden -PassThru -RedirectStandardError 'backend.log'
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
