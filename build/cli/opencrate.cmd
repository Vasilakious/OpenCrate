@echo off
rem OpenCrate command line for Windows: runs OpenCrate.exe without a window, shows its output here
rem and passes on its exit code. Examples:  opencrate install vlc   opencrate update --all
setlocal
set "OPENCRATE_CLI_EXIT=%TEMP%\opencrate-cli-%RANDOM%%RANDOM%.txt"
if "%~1"=="" (set "OC_ARGS=help") else (set "OC_ARGS=")
"%~dp0OpenCrate.exe" %* %OC_ARGS% 2>&1 | findstr /V /C:"~~opencrate-no-such-line~~"
set "OC_CODE=1"
if exist "%OPENCRATE_CLI_EXIT%" (
  set /p OC_CODE=<"%OPENCRATE_CLI_EXIT%"
  del "%OPENCRATE_CLI_EXIT%" >nul 2>&1
)
exit /b %OC_CODE%
