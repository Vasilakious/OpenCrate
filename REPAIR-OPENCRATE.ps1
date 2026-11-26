$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
$logPath = Join-Path $PSScriptRoot 'OpenCrate-repair.log'
$started = $false
try {
  Start-Transcript -Path $logPath -Force | Out-Null; $started = $true
  Write-Host 'OpenCrate dependency repair' -ForegroundColor Cyan
  $node = Get-Command node -ErrorAction SilentlyContinue
  $npm = Get-Command npm.cmd -ErrorAction SilentlyContinue
  if (-not $node -or -not $npm) { throw 'Node.js and npm are required. Install the current Node.js LTS and retry.' }
  $v = [version]((& node -p 'process.versions.node' 2>&1 | Out-String).Trim())
  if ($v.Major -lt 22) { throw "Node.js 22 or newer is required. Detected $v." }
  Write-Host "Node.js $v detected. Reinstalling project dependencies..."
  & npm.cmd install --no-audit --no-fund
  if ($LASTEXITCODE -ne 0) { throw "npm install failed with exit code $LASTEXITCODE." }
  $runtimeInstaller = Join-Path $PSScriptRoot 'node_modules\.bin\install-electron.cmd'
  if (-not (Test-Path -LiteralPath $runtimeInstaller)) { throw 'Electron runtime installer was not found after npm install.' }
  & $runtimeInstaller --no
  if ($LASTEXITCODE -ne 0) { throw "Electron runtime installation failed with exit code $LASTEXITCODE." }
  $electronExe = Join-Path $PSScriptRoot 'node_modules\electron\dist\electron.exe'
  if (-not (Test-Path -LiteralPath $electronExe)) { throw 'Electron runtime executable is missing after repair.' }
  Write-Host 'Dependencies and Electron runtime are ready.' -ForegroundColor Green
} catch { Write-Host ('REPAIR FAILED: ' + $_.Exception.Message) -ForegroundColor Red; exit 1 }
finally { if ($started) { try { Stop-Transcript | Out-Null } catch {} } }
exit 0
