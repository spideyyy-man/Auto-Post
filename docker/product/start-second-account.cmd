@echo off
setlocal
cd /d "%~dp0"
if not exist ".env" (
 echo Start Content OS first using the main launcher.
 pause
 exit /b 1
)
findstr /B /C:"WA_SECOND_API_KEY=" .env >nul
if errorlevel 1 (
 echo This installation predates the second account. Upgrade using the documented credential migration first.
 pause
 exit /b 1
)
docker compose --profile second-account up -d --pull never workspace openwa-second
if errorlevel 1 (
 echo Second account could not start. Existing data has not been deleted.
 pause
 exit /b 1
)
start "" "http://127.0.0.1:8081/dashboard/"
