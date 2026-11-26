@echo off
setlocal EnableExtensions
 title OpenCrate - Repair Electron Runtime
cd /d "%~dp0"
if not exist "node_modules\\.bin\\install-electron.cmd" (
  echo [ERROR] Electron's install-electron command was not found.
  echo Run INSTALL-DEPENDENCIES.bat first.
  pause
  exit /b 1
)
echo Downloading the Electron runtime using Electron's official installer...
call "node_modules\\.bin\\install-electron.cmd" --no
set "RESULT=%ERRORLEVEL%"
if not "%RESULT%"=="0" (
  echo [ERROR] Electron runtime download failed. Check your network and OpenCrate-install.log.
  pause
  exit /b %RESULT%
)
if not exist "node_modules\\electron\\dist\\electron.exe" (
  echo [ERROR] Download command finished but electron.exe was not found.
  pause
  exit /b 1
)
echo [SUCCESS] Electron runtime is installed.
echo You can now run START-OPENCRATE.bat.
pause
exit /b 0
