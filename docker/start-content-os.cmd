@echo off
setlocal
cd /d "%~dp0"
docker info --format "{{.ServerVersion}}" >nul 2>&1
if errorlevel 1 (
  echo Start Docker Desktop or Docker Engine, then open this file again.
  pause
  exit /b 1
)
if not exist "content-os-workspace-preview.tar.gz" (
  echo Image archive missing. Extract the entire download first.
  pause
  exit /b 1
)
docker load -i "content-os-workspace-preview.tar.gz"
if errorlevel 1 goto failed
set "CONTENT_OS_IMAGE=ghcr.io/spideyyy-man/content-os-workspace:preview-0.1"
docker compose up -d --pull never --wait
if errorlevel 1 goto failed
start "" "http://127.0.0.1:4517/"
exit /b 0
:failed
echo Content OS could not start. Existing data has not been deleted.
pause
exit /b 1
