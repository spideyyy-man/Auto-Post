#!/bin/sh
set -eu
# Runs only during first initialization of this dedicated PostgreSQL volume.
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres \
  -v app_password="$POSTIZ_DB_PASSWORD" -v temporal_password="$TEMPORAL_DB_PASSWORD" <<'SQL'
CREATE ROLE lite_app LOGIN PASSWORD :'app_password';
CREATE DATABASE lite_postiz OWNER lite_app;
REVOKE CONNECT ON DATABASE lite_postiz FROM PUBLIC;
CREATE ROLE lite_temporal LOGIN PASSWORD :'temporal_password';
CREATE DATABASE lite_temporal OWNER lite_temporal;
CREATE DATABASE lite_visibility OWNER lite_temporal;
REVOKE CONNECT ON DATABASE lite_temporal FROM PUBLIC;
REVOKE CONNECT ON DATABASE lite_visibility FROM PUBLIC;
SQL
touch "$PGDATA/content-os-initialized"
