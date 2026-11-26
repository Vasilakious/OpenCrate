@echo off
setlocal EnableExtensions
cd /d "%~dp0"
title OpenCrate - Build Windows Installers

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js 22 or newer is required.
  echo Download: https://nodejs.org/
  echo Support: https://discord.gg/N3aQmxWYVr
  pause
  exit /b 1
)
where npm.cmd >nul 2>nul
if errorlevel 1 (
  echo npm is required. Reinstall Node.js with npm included.
  echo Support: https://discord.gg/N3aQmxWYVr
  pause
  exit /b 1
)

for /f "usebackq delims=" %%V in (`node -p "require('./package.json').version"`) do set "APP_VERSION=%%V"
if not defined APP_VERSION (
  echo Could not read the project version from package.json.
  pause
  exit /b 1
)

echo.
echo [1/5] Installing pinned development dependencies...
call npm.cmd install --no-audit --no-fund
if errorlevel 1 goto failed

echo.
echo [2/5] Verifying electron-builder version...
node -e "const v=require('./node_modules/electron-builder/package.json').version; console.log('electron-builder ' + v); if(v!=='26.18.1') process.exit(1)"
if errorlevel 1 goto failed

echo.
echo [3/5] Downloading the official Electron runtime...
call npx.cmd install-electron --no
if errorlevel 1 goto failed

echo.
echo [4/5] Building the per-user EXE installer...
call npm.cmd run dist:win:nsis
if errorlevel 1 goto failed

echo.
echo [5/5] Building the MSI installer...
call npm.cmd run dist:win:msi
if errorlevel 1 goto failed

if not exist "dist\OpenCrate-%APP_VERSION%-x64.exe" (
  echo Expected EXE installer was not created: OpenCrate-%APP_VERSION%-x64.exe
  goto failed
)
if not exist "dist\OpenCrate-%APP_VERSION%-x64.msi" (
  echo Expected MSI installer was not created: OpenCrate-%APP_VERSION%-x64.msi
  goto failed
)

echo.
echo BUILD SUCCESSFUL.
echo EXE: %CD%\dist\OpenCrate-%APP_VERSION%-x64.exe
echo MSI: %CD%\dist\OpenCrate-%APP_VERSION%-x64.msi
echo.
pause
exit /b 0

:failed
echo.
echo BUILD FAILED. The error above identifies the failed step.
echo Check that the pinned dependencies installed successfully.
echo OpenCrate support: https://discord.gg/N3aQmxWYVr
echo When asking for help, include this output and the result of:
echo npm ls electron-builder app-builder-lib
pause
exit /b 1
