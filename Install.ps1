$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
$backendDir = if ($env:LIVETRACE_BACKEND_DIR) { $env:LIVETRACE_BACKEND_DIR } else { Join-Path $PSScriptRoot '../live_attendance_ai' }
$backendDir = (Resolve-Path -LiteralPath $backendDir).Path
if (!(Test-Path -LiteralPath (Join-Path $backendDir 'api.py'))) { throw 'Set LIVETRACE_BACKEND_DIR to the live_attendance_ai repository.' }
python -m venv .venv
if ($LASTEXITCODE) { exit $LASTEXITCODE }
& ./.venv/Scripts/python.exe -m pip install -r (Join-Path $backendDir 'requirements.txt')
if ($LASTEXITCODE) { exit $LASTEXITCODE }
npm.cmd ci
if ($LASTEXITCODE) { exit $LASTEXITCODE }
npm.cmd run build
