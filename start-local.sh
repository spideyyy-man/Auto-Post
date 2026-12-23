#!/bin/sh
# The app alone, without Docker. Needs Node 22 or newer.
cd "$(dirname "$0")" && exec node scripts/start-local.mjs
