@echo off
setlocal EnableExtensions
title OpenCrate - System Check
cd /d "%~dp0"
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -Command "& { $ErrorActionPreference='Continue'; Write-Host 'OPENCRATE SYSTEM CHECK' -ForegroundColor Cyan; Write-Host ('Folder: ' + (Get-Location).Path); Write-Host ''; foreach ($name in @('node','npm.cmd','winget.exe')) { $cmd=Get-Command $name -ErrorAction SilentlyContinue; if ($cmd) { Write-Host ($name + ': ' + $cmd.Source); if ($name -eq 'node') { & node --version }; if ($name -eq 'npm.cmd') { & npm.cmd --version }; if ($name -eq 'winget.exe') { & winget.exe --version } } else { Write-Host ($name + ': NOT FOUND') -ForegroundColor Yellow } }; Write-Host ''; Write-Host ('package.json: ' + (Test-Path 'package.json')); Write-Host ('node_modules: ' + (Test-Path 'node_modules')); Write-Host ('Electron package: ' + (Test-Path 'node_modules/electron/package.json')); Write-Host ('Electron executable: ' + (Test-Path 'node_modules/electron/dist/electron.exe')); Write-Host ('Electron runtime helper: ' + (Test-Path 'node_modules/.bin/install-electron.cmd')); Write-Host ''; Write-Host 'If installation failed, attach OpenCrate-install.log when asking for help.'; }"
echo.
pause
