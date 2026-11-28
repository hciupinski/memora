#!/bin/sh
set -eu
case "$APP_DB_PASSWORD" in *[!a-fA-F0-9]* | '')
	echo 'APP_DB_PASSWORD must be hexadecimal' >&2
	exit 1
	;;
esac
[ "${#APP_DB_PASSWORD}" -ge 32 ] || {
	echo 'APP_DB_PASSWORD must contain at least 32 hex characters' >&2
	exit 1
}
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" --set=app_password="$APP_DB_PASSWORD" <<'SQL'
BEGIN;
CREATE ROLE memora_app LOGIN PASSWORD :'app_password';
ALTER DATABASE memora OWNER TO memora_app;
ALTER SCHEMA public OWNER TO memora_app;
COMMIT;
SQL
