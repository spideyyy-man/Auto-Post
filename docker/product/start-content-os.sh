#!/bin/sh
set -eu
cd "$(dirname "$0")"
umask 077
docker info --format '{{.ServerVersion}}' >/dev/null
test -f content-os-product-images.tar.gz
docker load -i content-os-product-images.tar.gz
if [ ! -f .env ]; then
 docker run --rm --entrypoint node -v "$PWD:/setup:ro" ghcr.io/spideyyy-man/content-os-workspace:preview-0.1 /setup/generate-env.cjs > .env.new
 mv .env.new .env
fi
docker compose up -d --pull never
printf '%s\n' 'Content OS: http://127.0.0.1:4517/' 'Postiz Lite: http://127.0.0.1:4017/' 'OpenWA health: http://127.0.0.1:8080/health'
