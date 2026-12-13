#!/bin/sh
# Apply ALL Mock Ninja database migrations (schema, policies, seeds) to the
# self-hosted Supabase database, in filename order.
#
# Run from the repo root on the server AFTER the stack is up:
#   sh selfhost/apply-migrations.sh
# (uses the repo-root docker-compose.yml — the same file Coolify deploys)
#
# Safe to re-run: every migration file is idempotent (IF NOT EXISTS /
# DROP POLICY IF EXISTS), so re-applying never loses or duplicates data.
# New files added in a repo update are picked up automatically.

set -e

cd "$(dirname "$0")/.."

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
  if docker compose -f docker-compose.yml exec -T db \
      psql -v ON_ERROR_STOP=1 -U postgres -d postgres < "$f" > /tmp/mn-mig.log 2>&1; then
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
docker compose -f selfhost/docker-compose.yml exec -T db psql -U postgres -d postgres -tA -c \
  "SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_name IN ('profiles','questions','mocks','subscription_plans') ORDER BY 1;"
echo ""
echo "Done. If the four tables above are listed, the database is fully set up."
