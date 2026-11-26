$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot

$logPath = Join-Path $PSScriptRoot 'OpenCrate-install.log'
$transcriptStarted = $false
$exitCode = 0

try {
    Start-Transcript -Path $logPath -Force | Out-Null
    $transcriptStarted = $true

    Write-Host 'OpenCrate dependency installer' -ForegroundColor Cyan
    Write-Host "Project folder: $PSScriptRoot"
    Write-Host "Log file:      $logPath"
    Write-Host ''

    $nodeCommand = Get-Command node -ErrorAction SilentlyContinue
    if (-not $nodeCommand) {
        throw 'Node.js was not found on PATH. Install the current Node.js LTS from https://nodejs.org/, close this window, and try again.'
    }

    $npmCommand = Get-Command npm.cmd -ErrorAction SilentlyContinue
    if (-not $npmCommand) {
        throw 'npm.cmd was not found. Run the Node.js installer again and make sure npm and Add to PATH are selected.'
    }

    $nodeVersionText = (& node -p 'process.versions.node' 2>&1 | Out-String).Trim()
    if ($LASTEXITCODE -ne 0 -or -not $nodeVersionText) {
        throw "Could not read the Node.js version. Output: $nodeVersionText"
    }
    $nodeVersion = [version]$nodeVersionText
    Write-Host "Node.js: $nodeVersionText"
    if ($nodeVersion.Major -lt 22) {
        throw "OpenCrate requires Node.js 22 or newer. Detected $nodeVersionText. Install the current LTS from https://nodejs.org/."
    }

    $npmVersionText = (& npm.cmd --version 2>&1 | Out-String).Trim()
    if ($LASTEXITCODE -ne 0 -or -not $npmVersionText) {
        throw "npm did not start successfully. Output: $npmVersionText"
    }
    Write-Host "npm:      $npmVersionText"

    $registry = (& npm.cmd config get registry 2>&1 | Out-String).Trim()
    Write-Host "Registry: $registry"
    Write-Host ''

    # Verify that the project folder is writable before installing packages.
    $probePath = Join-Path $PSScriptRoot '.opencrate-write-test'
    Set-Content -LiteralPath $probePath -Value 'ok' -Encoding ASCII
    Remove-Item -LiteralPath $probePath -Force

    Write-Host 'Installing npm dependencies...' -ForegroundColor Yellow
    Write-Host 'npm output is shown below and recorded in the log.'
    Write-Host ''

    & npm.cmd install --no-audit --no-fund --verbose
    $installExitCode = $LASTEXITCODE
    if ($installExitCode -ne 0) {
        throw "npm install failed with exit code $installExitCode. Review the npm error above and this log file."
    }

    $electronPackage = Join-Path $PSScriptRoot 'node_modules\electron\package.json'
    if (-not (Test-Path -LiteralPath $electronPackage)) {
        throw 'npm finished, but the Electron npm package is missing from node_modules. Review the npm output and try again.'
    }

    # Electron 42+ intentionally downloads the platform binary separately from npm install.
    # OpenCrate uses Electron 45, so invoke Electron's own documented installer command.
    $installElectronCommand = Join-Path $PSScriptRoot 'node_modules\.bin\install-electron.cmd'
    if (-not (Test-Path -LiteralPath $installElectronCommand)) {
        throw 'Electron package is present, but its install-electron command is missing. Remove node_modules and run this installer again; if it persists, share this log.'
    }

    Write-Host ''
    Write-Host 'Downloading the Electron desktop runtime (required for Electron 42 and newer)...' -ForegroundColor Yellow
    Write-Host 'This downloads the official runtime for this PC and may take a few minutes.'
    Write-Host ''

    & $installElectronCommand --no
    $runtimeExitCode = $LASTEXITCODE
    if ($runtimeExitCode -ne 0) {
        throw "Electron runtime download failed with exit code $runtimeExitCode. Check the network connection and the log above."
    }

    $electronExe = Join-Path $PSScriptRoot 'node_modules\electron\dist\electron.exe'
    if (-not (Test-Path -LiteralPath $electronExe)) {
        throw 'Electron runtime command completed, but electron.exe is still missing. Check the npm/Electron output and any Windows Security protection history.'
    }

    Write-Host ''
    Write-Host 'Electron runtime found.' -ForegroundColor Green
    Write-Host "Electron: $electronExe"
    Write-Host 'Dependency installation completed successfully.' -ForegroundColor Green
}
catch {
    Write-Host ''
    Write-Host ('INSTALLATION ERROR: ' + $_.Exception.Message) -ForegroundColor Red
    Write-Host 'OpenCrate support: https://discord.gg/N3aQmxWYVr' -ForegroundColor Cyan
    Write-Host 'Please include OpenCrate-install.log when reporting the problem.' -ForegroundColor Yellow
    $exitCode = 1
}
finally {
    if ($transcriptStarted) {
        try { Stop-Transcript | Out-Null } catch { }
    }
}

exit $exitCode
