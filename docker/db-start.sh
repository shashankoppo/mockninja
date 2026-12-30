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
  if psql -U postgres -h 127.0.0.1 -d postgres -v ON_ERROR_STOP=1 -v pass="$POSTGRES_PASSWORD" -f /db-repair.sql; then
    echo "database roles repaired"
    touch /tmp/mockninja-db-ready
  else
    echo "database role repair failed"
  fi
  exists=$(psql -U postgres -h 127.0.0.1 -d postgres -tAc "SELECT 1 FROM pg_database WHERE datname = '_supabase'" || true)
  exists=$(printf '%s' "$exists" | tr -d '[:space:]')
  if [ "$exists" != "1" ]; then
    psql -U postgres -h 127.0.0.1 -d postgres -c "CREATE DATABASE _supabase WITH OWNER postgres" || true
  fi
  psql -U postgres -h 127.0.0.1 -d postgres -c "CREATE SCHEMA IF NOT EXISTS _realtime AUTHORIZATION postgres" || true
  psql -U postgres -h 127.0.0.1 -d _supabase -c "CREATE SCHEMA IF NOT EXISTS _supavisor AUTHORIZATION postgres" || true
fi

# App SQL needs the auth schema, which GoTrue creates after this database
# is healthy. Apply files in the background so login can start first.
if [ -n "${POSTGRES_PASSWORD:-}" ] && [ -d /migrations ]; then
  (
    i=0
    ok=""
    while [ "$i" -lt 90 ]; do
      ok=$(psql -U postgres -h 127.0.0.1 -d postgres -tAc "SELECT 1 FROM information_schema.schemata WHERE schema_name = 'auth'" 2>/dev/null || true)
      ok=$(printf '%s' "$ok" | tr -d '[:space:]')
      if [ "$ok" = "1" ]; then
        break
      fi
      i=$((i + 1))
      sleep 2
    done
    if [ "$ok" != "1" ]; then
      echo "app migrations skipped: auth schema is not ready"
      psql -U postgres -h 127.0.0.1 -d postgres -c "CREATE TABLE IF NOT EXISTS public.mockninja_schema_failures (filename text PRIMARY KEY, error text NOT NULL, failed_at timestamptz NOT NULL DEFAULT now()); INSERT INTO public.mockninja_schema_failures (filename, error) VALUES ('db-start', 'Auth schema was not ready, so migrations did not run') ON CONFLICT (filename) DO UPDATE SET error = EXCLUDED.error, failed_at = now();" >/dev/null 2>&1 || true
      exit 0
    fi
    psql -U postgres -h 127.0.0.1 -d postgres -c "CREATE TABLE IF NOT EXISTS public.mockninja_schema_migrations (filename text PRIMARY KEY, applied_at timestamptz DEFAULT now())" || exit 0
    psql -U postgres -h 127.0.0.1 -d postgres -c "
      ALTER TABLE public.mockninja_schema_migrations ADD COLUMN IF NOT EXISTS note text;
      CREATE TABLE IF NOT EXISTS public.mockninja_schema_failures (
        filename text PRIMARY KEY, error text NOT NULL, failed_at timestamptz NOT NULL DEFAULT now());
      ALTER TABLE public.mockninja_schema_migrations ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.mockninja_schema_failures ENABLE ROW LEVEL SECURITY;
      REVOKE ALL ON public.mockninja_schema_migrations FROM PUBLIC, anon, authenticated;
      REVOKE ALL ON public.mockninja_schema_failures FROM PUBLIC, anon, authenticated;" >/dev/null || true

    latest=$(psql -U postgres -h 127.0.0.1 -d postgres -tAc "SELECT COALESCE(max(filename COLLATE \"C\"), '') FROM public.mockninja_schema_migrations" 2>/dev/null | tr -d '[:space:]' || true)
    mig_failed=0
    for f in /migrations/*.sql; do
      [ -f "$f" ] || continue
      name=$(basename "$f")
      applied=$(psql -U postgres -h 127.0.0.1 -d postgres -tAc "SELECT 1 FROM public.mockninja_schema_migrations WHERE filename = '$name'" 2>/dev/null || true)
      applied=$(printf '%s' "$applied" | tr -d '[:space:]')
      if [ "$applied" = "1" ]; then
        continue
      fi
      # An older file that never succeeded while later files did is superseded.
      # Re-running it now would overwrite newer policies and functions.
      if [ -n "$latest" ] && [ "$(printf '%s\n%s\n' "$name" "$latest" | LC_ALL=C sort | head -1)" = "$name" ] && [ "$name" != "$latest" ]; then
        psql -U postgres -h 127.0.0.1 -d postgres -c "INSERT INTO public.mockninja_schema_migrations (filename, note) VALUES ('$name', 'superseded') ON CONFLICT DO NOTHING" >/dev/null
        echo "migration superseded: $name"
        continue
      fi
      if psql -U postgres -h 127.0.0.1 -d postgres -v ON_ERROR_STOP=1 -f "$f" >/tmp/mn-mig.log 2>&1; then
        psql -U postgres -h 127.0.0.1 -d postgres -c "INSERT INTO public.mockninja_schema_migrations (filename) VALUES ('$name') ON CONFLICT DO NOTHING" >/dev/null
        psql -U postgres -h 127.0.0.1 -d postgres -c "DELETE FROM public.mockninja_schema_failures WHERE filename = '$name'" >/dev/null || true
        echo "migration ok: $name"
      else
        echo "migration failed: $name"
        tail -20 /tmp/mn-mig.log
        detail=$(grep -E 'ERROR|FATAL|DETAIL|CONTEXT' /tmp/mn-mig.log | head -8 | cut -c1-400 || true)
        [ -n "$detail" ] || detail=$(tail -5 /tmp/mn-mig.log | cut -c1-400)
        echo "INSERT INTO public.mockninja_schema_failures (filename, error) VALUES (:'name', :'detail') ON CONFLICT (filename) DO UPDATE SET error = EXCLUDED.error, failed_at = now();" \
          | psql -U postgres -h 127.0.0.1 -d postgres -v name="$name" -v detail="$detail" >/dev/null 2>&1 || true
        mig_failed=1
        break
      fi
    done
    if [ "$mig_failed" = "1" ]; then
      echo "app migrations stopped after a failure"
    else
      psql -U postgres -h 127.0.0.1 -d postgres -c "DELETE FROM public.mockninja_schema_failures WHERE filename IN (SELECT filename FROM public.mockninja_schema_migrations)" >/dev/null || true
    fi
    # Schema inspection is installed on every boot, even when a migration failed.
    if [ -f /db-inspect.sql ]; then
      psql -U postgres -h 127.0.0.1 -d postgres -v ON_ERROR_STOP=1 -f /db-inspect.sql >/tmp/mn-inspect.log 2>&1 \
        || { echo "schema inspection setup failed"; tail -10 /tmp/mn-inspect.log; }
    fi
    psql -U postgres -h 127.0.0.1 -d postgres -c "NOTIFY pgrst, 'reload schema'" >/dev/null 2>&1 || true
    if psql -U postgres -h 127.0.0.1 -d postgres -v ON_ERROR_STOP=1 -f /ensure-admin.sql; then
      echo "first account is admin"
    else
      echo "could not promote the first account"
    fi
    echo "app migrations complete"
  ) &
fi

wait "$pid"
