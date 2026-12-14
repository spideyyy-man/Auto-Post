@echo off
setlocal
cd /d "%~dp0"
if not exist "runtime\node.exe" (
  echo Missing bundled runtime. Extract the entire ZIP into a writable folder.
  pause
  exit /b 1
)
"runtime\node.exe" "start-native.mjs"
if errorlevel 1 (
  echo Content OS could not start. Check the message above.
  pause
  exit /b 1
)
