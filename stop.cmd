@echo off
rem Stops everything. Data is kept.
cd /d "%~dp0docker\local"
docker compose stop
