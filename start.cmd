@echo off
rem One click: opens the app, starting whatever it needs first. Full start needs Docker Desktop; otherwise the app runs alone.
setlocal
cd /d "%~dp0"
set "COS_ROOT=%CD:\=/%"
set "URL=http://127.0.0.1:4600"

call :up
if not errorlevel 1 goto open

if defined COS_SKIP_MEMORY_CHECK goto docker
powershell -NoProfile -Command "if((Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory -lt 4MB){exit 1}"
if errorlevel 1 (
 echo Less than 4 GB of memory is free, so Postiz and WhatsApp are not being started.
 goto alone
)

:docker
docker info >nul 2>&1
if not errorlevel 1 goto ready
if not exist "%ProgramFiles%\Docker\Docker\Docker Desktop.exe" (
 echo Docker Desktop was not found.
 goto alone
)
echo Starting Docker Desktop. This can take a few minutes.
start "" "%ProgramFiles%\Docker\Docker\Docker Desktop.exe"
set /a tries=0
:wait
timeout /t 5 /nobreak >nul
docker info >nul 2>&1
if not errorlevel 1 goto ready
set /a tries+=1
if %tries% lss 48 goto wait
echo Docker Desktop did not start in time.
goto alone

:ready
if not defined COS_SKIP_MEMORY_CHECK (
 powershell -NoProfile -Command "if([int64](docker info --format '{{.MemTotal}}') -lt 3500000000){exit 1}"
 if errorlevel 1 (
  echo Docker has less than about 4 GB of memory, which the full stack needs.
  goto alone
 )
)
if not exist data mkdir data
cd docker\local
if not exist providers.env copy providers.env.example providers.env >nul
if not exist .env (
 docker run --rm -i docker.io/library/node:22-bookworm-slim@sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e node - < generate-env.cjs > .env.new
 if errorlevel 1 goto failed
 move .env.new .env >nul
)
echo Starting. The first time downloads several GB and can take 10 minutes or more.
docker compose up -d --build --wait --wait-timeout 1200
if errorlevel 1 goto failed
echo App:    %URL%
echo Postiz: http://localhost:4007  - create your Postiz account there the first time
echo Stop with: stop.cmd

:open
if not defined COS_NO_BROWSER start "" %URL%
exit /b 0

:alone
cd /d "%~dp0"
where node >nul 2>&1
if errorlevel 1 (
 echo Node 22 or newer is needed. Install it from https://nodejs.org and run this again.
 goto failed
)
echo Opening the app alone. Keep this window open; closing it stops the app.
if not defined COS_NO_BROWSER start "" /b powershell -NoProfile -Command "for($i=0;$i -lt 30;$i++){try{Invoke-WebRequest -UseBasicParsing %URL% -TimeoutSec 2|Out-Null;Start-Process '%URL%';break}catch{Start-Sleep 1}}"
node scripts\start-local.mjs
goto failed

:failed
echo Stopped. Your data has not been touched.
pause
exit /b 1

:up
powershell -NoProfile -Command "try{Invoke-WebRequest -UseBasicParsing %URL% -TimeoutSec 3|Out-Null}catch{exit 1}"
exit /b %errorlevel%
