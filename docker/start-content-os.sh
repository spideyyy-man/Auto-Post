#!/bin/sh
set -eu
cd "$(dirname "$0")"
if ! docker info --format '{{.ServerVersion}}' >/dev/null 2>&1; then
  echo 'Start your Docker engine before launching Content OS.' >&2
  exit 1
fi
test -f content-os-workspace-preview.tar.gz || { echo 'Extract the entire release first.' >&2; exit 1; }
docker load -i content-os-workspace-preview.tar.gz
CONTENT_OS_IMAGE=ghcr.io/spideyyy-man/content-os-workspace:preview-0.1 docker compose up -d --pull never --wait
echo 'Content OS is ready at http://127.0.0.1:4517/'
