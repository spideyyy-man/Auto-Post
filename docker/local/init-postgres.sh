#!/bin/sh
set -eu
# Runs only during first initialization of this dedicated PostgreSQL volume.
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres \
  -v app_password="$POSTIZ_DB_PASSWORD" -v temporal_password="$TEMPORAL_DB_PASSWORD" <<'SQL'
CREATE ROLE cos_postiz LOGIN PASSWORD :'app_password';
CREATE DATABASE cos_postiz OWNER cos_postiz;
REVOKE CONNECT ON DATABASE cos_postiz FROM PUBLIC;
CREATE ROLE cos_temporal LOGIN PASSWORD :'temporal_password';
CREATE DATABASE cos_temporal OWNER cos_temporal;
CREATE DATABASE cos_visibility OWNER cos_temporal;
REVOKE CONNECT ON DATABASE cos_temporal FROM PUBLIC;
REVOKE CONNECT ON DATABASE cos_visibility FROM PUBLIC;
SQL
touch "$PGDATA/content-os-initialized"