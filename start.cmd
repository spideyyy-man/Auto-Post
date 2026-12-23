@echo off
rem Starts the app, Postiz and WhatsApp on this computer. Needs Docker Desktop. For the app alone: start-local.cmd
setlocal
cd /d "%~dp0"
set "COS_ROOT=%CD:\=/%"
docker info >nul 2>&1
if errorlevel 1 (
 echo Docker is not running. Start Docker Desktop and run this again.
 goto failed
)
if not defined COS_SKIP_MEMORY_CHECK (
 powershell -NoProfile -Command "if([int64](docker info --format '{{.MemTotal}}') -lt 3500000000){exit 1}"
 if errorlevel 1 (
  echo Docker has less than about 4 GB of memory, which the full stack needs.
  echo Raise it in Docker Desktop or .wslconfig, or run the app alone with start-local.cmd
  goto failed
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
echo App:    http://127.0.0.1:4600
echo Postiz: http://localhost:4007  (create your Postiz account there the first time)
echo Stop with: stop.cmd
start "" http://127.0.0.1:4600
pause
exit /b 0
:failed
echo Not started. Your data has not been touched.
pause
exit /b 1
