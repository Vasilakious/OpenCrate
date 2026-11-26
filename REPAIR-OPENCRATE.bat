@echo off
setlocal EnableExtensions
cd /d "%~dp0"
echo OPENCRATE - DEPENDENCY REPAIR
echo This reinstalls npm dependencies and the Electron runtime. It does not remove user settings.
echo.
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0REPAIR-OPENCRATE.ps1"
set "RESULT=%ERRORLEVEL%"
echo.
if not "%RESULT%"=="0" (echo [ERROR] Repair failed. Review OpenCrate-repair.log.) else (echo [SUCCESS] Dependencies repaired.)
pause
exit /b %RESULT%
