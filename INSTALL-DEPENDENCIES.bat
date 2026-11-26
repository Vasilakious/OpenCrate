@echo off
setlocal EnableExtensions
title OpenCrate - Install Dependencies
cd /d "%~dp0"
if errorlevel 1 (
  echo [ERROR] Could not open the OpenCrate folder.
  pause
  exit /b 1
)
echo.
echo  OPENCRATE - INSTALL DEPENDENCIES
echo  --------------------------------
echo This window will stay open and show npm's installation output.
echo A detailed log will be saved as OpenCrate-install.log.
echo.
where powershell.exe >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Windows PowerShell was not found. It is normally included with Windows 10/11.
  pause
  exit /b 1
)
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0INSTALL-DEPENDENCIES.ps1"
set "RESULT=%ERRORLEVEL%"
echo.
if not "%RESULT%"=="0" (
  echo [ERROR] Dependency installation did not complete.
  echo OpenCrate-install.log contains the diagnostic output.
) else (
  echo [SUCCESS] OpenCrate dependencies are installed.
  echo You can now run START-OPENCRATE.bat.
)
echo.
pause
exit /b %RESULT%
