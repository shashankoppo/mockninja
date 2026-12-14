#!/bin/sh
# Apply ALL Mock Ninja database migrations (schema, policies, seeds) to the
# self-hosted Supabase database, in filename order.
#
# Run from the repo root on the server AFTER the stack is up:
#   sh selfhost/apply-migrations.sh
#
# Works in two setups:
#   - plain docker compose from this repo (docker compose -f docker-compose.yml)
#   - Coolify deployments: compose project files live under /artifacts/<uuid>,
#     so by default we talk to the running "supabase-db" container directly.
# Override with: MN_DB_CONTAINER=<name> or MN_COMPOSE="docker compose -f ..."
#
# Safe to re-run: every migration file is idempotent (IF NOT EXISTS /
# DROP POLICY IF EXISTS), so re-applying never loses or duplicates data.
# New files added in a repo update are picked up automatically.

set -e

cd "$(dirname "$0")/.."

# Resolve how to reach the database.
if [ -n "$MN_DB_CONTAINER" ]; then
  DB_CMD="docker exec -i $MN_DB_CONTAINER psql -v ON_ERROR_STOP=1 -U postgres -d postgres"
elif [ -n "$MN_COMPOSE" ]; then
  DB_CMD="$MN_COMPOSE exec -T db psql -v ON_ERROR_STOP=1 -U postgres -d postgres"
elif docker compose -f docker-compose.yml ps db >/dev/null 2>&1 \
     && [ -n "$(docker compose -f docker-compose.yml ps -q db 2>/dev/null)" ]; then
  DB_CMD="docker compose -f docker-compose.yml exec -T db psql -v ON_ERROR_STOP=1 -U postgres -d postgres"
elif docker ps --format '{{.Names}}' | grep -q '^supabase-db'; then
  # Coolify renames services with a project prefix; supabase-db is the
  # container_name and stays stable across deploys.
  DB_CMD="docker exec -i supabase-db psql -v ON_ERROR_STOP=1 -U postgres -d postgres"
else
  echo "ERROR: no running database found."
  echo "Start the stack first, or point MN_DB_CONTAINER at the db container name."
  exit 1
fi

MIG_DIR="supabase/migrations"
COUNT=$(ls "$MIG_DIR"/*.sql 2>/dev/null | wc -l)
if [ "$COUNT" -eq 0 ]; then
  echo "ERROR: no migration files found in $MIG_DIR"
  exit 1
fi

echo "Applying $COUNT migration files to the self-hosted database..."
for f in "$MIG_DIR"/*.sql; do
  name=$(basename "$f")
  printf '  %-70s' "$name"
  if $DB_CMD < "$f" > /tmp/mn-mig.log 2>&1; then
    echo "ok"
  else
    echo "FAILED"
    echo "  ---- error (last 5 lines) ----"
    tail -5 /tmp/mn-mig.log | sed 's/^/  /'
    echo "  Migration: $name"
    exit 1
  fi
done

echo ""
echo "All migrations applied. Verifying key tables exist..."
$DB_CMD -tA -c \
  "SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_name IN ('profiles','questions','mock_tests','subscription_plans') ORDER BY 1;"
echo ""
echo "Done. If the four tables above are listed, the database is fully set up."
