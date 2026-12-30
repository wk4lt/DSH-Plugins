@echo off
setlocal
pushd "%~dp0" || exit /b 1
node "scripts\pack-plugins.mjs"
set "result=%errorlevel%"
if "%result%"=="0" (
  echo Packages ready in dist.
  start "" explorer.exe "%CD%\dist"
) else (
  echo Packaging failed. Check the error above and your Node.js and npm installation.
)
popd
pause
exit /b %result%
