@echo off
setlocal EnableExtensions
title OpenCrate
cd /d "%~dp0"
if errorlevel 1 (
  echo [ERROR] Could not open the OpenCrate folder.
  pause
  exit /b 1
)
where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js was not found on PATH. Install Node.js 22 LTS or newer from https://nodejs.org/.
  pause
  exit /b 1
)
where npm.cmd >nul 2>nul
if errorlevel 1 (
  echo [ERROR] npm.cmd was not found. Repair your Node.js installation and make sure npm is enabled.
  pause
  exit /b 1
)
if not exist "node_modules\electron\dist\electron.exe" (
  echo OpenCrate dependencies are not installed yet. Starting the installer...
  call "%~dp0INSTALL-DEPENDENCIES.bat"
  if errorlevel 1 (
    echo.
    echo [ERROR] Dependencies could not be installed. See OpenCrate-install.log.
    pause
    exit /b 1
  )
)
echo Launching OpenCrate...
call npm.cmd start
set "RESULT=%ERRORLEVEL%"
if not "%RESULT%"=="0" (
  echo.
  echo [ERROR] OpenCrate exited with code %RESULT%.
  echo Try running INSTALL-DEPENDENCIES.bat and review OpenCrate-install.log.
  pause
)
exit /b %RESULT%
