@echo off
setlocal
cd /d "%~dp0"
docker info --format "{{.ServerVersion}}" >nul 2>&1
if errorlevel 1 (
 echo Start Docker Desktop or Docker Engine first.
 pause
 exit /b 1
)
if not exist "content-os-product-images.tar.gz" (
 echo Extract the complete product package first.
 pause
 exit /b 1
)
docker load -i content-os-product-images.tar.gz
if errorlevel 1 goto failed
if not exist ".env" (
 docker run --rm --entrypoint node -v "%CD%:/setup:ro" ghcr.io/spideyyy-man/content-os-workspace:preview-0.1 /setup/generate-env.cjs > .env.new
 if errorlevel 1 goto failed
 move .env.new .env >nul
)
docker compose up -d --pull never
if errorlevel 1 goto failed
start "" "http://127.0.0.1:4517/"
exit /b 0
:failed
echo Startup failed. Your existing data has not been deleted.
pause
exit /b 1
