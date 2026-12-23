#!/bin/sh
# Starts the app, Postiz and WhatsApp on this computer. Needs Docker. For the app alone: sh start-local.sh
set -eu
cd "$(dirname "$0")"
COS_ROOT="$PWD"; COS_UID="$(id -u)"; COS_GID="$(id -g)"; export COS_ROOT COS_UID COS_GID
docker info >/dev/null 2>&1 || { echo 'Docker is not running. Start Docker Desktop (or the Docker service) and run this again.'; exit 1; }
memory="$(docker info --format '{{.MemTotal}}')"
if [ "$memory" -lt 3500000000 ] && [ -z "${COS_SKIP_MEMORY_CHECK:-}" ]; then
 echo "Docker has only $((memory/1048576)) MB of memory. The full stack needs about 4 GB."
 echo 'Raise it (Docker Desktop: Settings, Resources), or run the app alone: sh start-local.sh'
 exit 1
fi
mkdir -p data
cd docker/local
umask 077
[ -f providers.env ] || cp providers.env.example providers.env
if [ ! -f .env ]; then
 docker run --rm -i docker.io/library/node:22-bookworm-slim@sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e node - < generate-env.cjs > .env.new
 mv .env.new .env
fi
# Read by containers running as other users.
chmod 644 init-postgres.sh
echo 'Starting. The first time downloads several GB and can take 10 minutes or more.'
docker compose up -d --build --wait --wait-timeout 1200
echo 'App:    http://127.0.0.1:4600'
echo 'Postiz: http://localhost:4007  (create your Postiz account there the first time)'
echo 'Stop with: sh stop.sh'
[ -n "${CI:-}" ] || { command -v open >/dev/null && open http://127.0.0.1:4600; } || { command -v xdg-open >/dev/null && xdg-open http://127.0.0.1:4600; } || true
