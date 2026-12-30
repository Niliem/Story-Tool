@echo off
rem Story Tool - start the local app server and open it in the browser.
rem ASCII only on purpose: cmd.exe misreads non-Latin text in batch files.
rem Arguments go to the server (--no-browser, --site, --check, --all).
setlocal
title Story Tool
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js was not found. Install it from https://nodejs.org and run this file again.
  pause
  exit /b 1
)
rem the app needs Node.js 22.2 or newer
node -e "const v=process.versions.node.split('.').map(Number);process.exit(v[0]>22||(v[0]===22&&v[1]>=2)?0:1)"
if errorlevel 1 (
  echo Node.js 22.2 or newer is needed. Install the current one from https://nodejs.org and run this file again.
  pause
  exit /b 1
)
rem with --check the server runs the module check instead of starting
set "CHECK="
for %%a in (%*) do (
  if "%%~a"=="--check" set "CHECK=1"
)
if not defined CHECK (
  echo Close this window to stop the app.
  echo.
)
node "%~dp0server.mjs" %*
if not errorlevel 1 goto :eof
rem exit code 2: wrong arguments, the server says which and how it is started
set "USAGE="
if errorlevel 2 if not errorlevel 3 set "USAGE=1"
echo.
if defined USAGE (
  echo The arguments were not right: see the message above.
) else if defined CHECK (
  echo The check did not pass: see the messages above.
) else (
  echo The app is not running: it was stopped, or it could not start ^(see the message above^).
)
pause
exit /b 1
