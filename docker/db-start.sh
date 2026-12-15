#!/bin/sh
# Re-apply role passwords on every boot. Init SQL runs only on an empty data
# directory, so a database created before POSTGRES_PASSWORD was set keeps
# NULL passwords and auth, REST, storage, and realtime crash-loop.
set -eu

docker-entrypoint.sh postgres \
  -c config_file=/etc/postgresql/postgresql.conf \
  -c log_min_messages=fatal &
pid=$!

term() {
  kill "$pid" 2>/dev/null || true
  wait "$pid" 2>/dev/null || true
  exit 0
}
trap term TERM INT

i=0
while [ "$i" -lt 120 ]; do
  if pg_isready -U postgres -h 127.0.0.1 >/dev/null 2>&1; then
    break
  fi
  i=$((i + 1))
  sleep 1
done

if [ -n "${POSTGRES_PASSWORD:-}" ]; then
  export PGPASSWORD="$POSTGRES_PASSWORD"
  psql -U postgres -h 127.0.0.1 -d postgres -v pass="$POSTGRES_PASSWORD" <<'SQL' || true
ALTER USER authenticator WITH PASSWORD :'pass';
ALTER USER pgbouncer WITH PASSWORD :'pass';
ALTER USER supabase_auth_admin WITH PASSWORD :'pass';
ALTER USER supabase_functions_admin WITH PASSWORD :'pass';
ALTER USER supabase_storage_admin WITH PASSWORD :'pass';
ALTER USER supabase_admin WITH PASSWORD :'pass';
SQL
  exists=$(psql -U postgres -h 127.0.0.1 -d postgres -tAc "SELECT 1 FROM pg_database WHERE datname = '_supabase'" || true)
  if [ "$exists" != "1" ]; then
    psql -U postgres -h 127.0.0.1 -d postgres -c "CREATE DATABASE _supabase WITH OWNER postgres" || true
  fi
fi

wait "$pid"
