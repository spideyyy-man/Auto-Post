#!/bin/sh
# Stops everything. Data is kept.
cd "$(dirname "$0")/docker/local" && docker compose stop
