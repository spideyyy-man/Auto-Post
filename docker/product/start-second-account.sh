#!/bin/sh
set -eu
cd "$(dirname "$0")"
test -f .env || { echo 'Run the main product launcher first.' >&2; exit 1; }
grep -q '^WA_SECOND_API_KEY=.' .env || { echo 'Second-account credential missing. Use the documented upgrade procedure.' >&2; exit 1; }
docker compose --profile second-account up -d --pull never workspace openwa-second
echo 'Second WhatsApp dashboard: http://127.0.0.1:8081/dashboard/'
