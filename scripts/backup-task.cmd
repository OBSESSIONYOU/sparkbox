@echo off
setlocal
rem Run relative to this script; no machine-specific checkout or Git Bash path.
pushd "%~dp0.." || exit /b 1
node scripts\backup.mjs push
set "backup_exit=%ERRORLEVEL%"
popd
exit /b %backup_exit%
