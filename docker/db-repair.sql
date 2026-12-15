-- Repair roles and schemas that only get created on an empty data directory.
-- Auth and the pooler crash-loop when these are missing or have no password.

SELECT format('CREATE ROLE supabase_auth_admin NOINHERIT CREATEROLE LOGIN PASSWORD %L', :'pass')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'supabase_auth_admin')
\gexec

SELECT format('CREATE ROLE supabase_admin LOGIN SUPERUSER PASSWORD %L', :'pass')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'supabase_admin')
\gexec

SELECT format('CREATE ROLE pgbouncer LOGIN PASSWORD %L', :'pass')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pgbouncer')
\gexec

SELECT format('CREATE ROLE authenticator NOINHERIT LOGIN PASSWORD %L', :'pass')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticator')
\gexec

SELECT format('CREATE ROLE supabase_storage_admin NOINHERIT CREATEROLE LOGIN PASSWORD %L', :'pass')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'supabase_storage_admin')
\gexec

SELECT format('CREATE ROLE supabase_functions_admin NOINHERIT CREATEROLE LOGIN PASSWORD %L', :'pass')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'supabase_functions_admin')
\gexec

ALTER ROLE supabase_auth_admin WITH LOGIN PASSWORD :'pass';
ALTER ROLE supabase_admin WITH LOGIN SUPERUSER PASSWORD :'pass';
ALTER ROLE pgbouncer WITH LOGIN PASSWORD :'pass';
ALTER ROLE authenticator WITH LOGIN PASSWORD :'pass';
ALTER ROLE supabase_storage_admin WITH LOGIN PASSWORD :'pass';
ALTER ROLE supabase_functions_admin WITH LOGIN PASSWORD :'pass';

GRANT supabase_auth_admin TO postgres;

CREATE SCHEMA IF NOT EXISTS auth;
ALTER SCHEMA auth OWNER TO supabase_auth_admin;
GRANT ALL ON SCHEMA auth TO supabase_auth_admin;
GRANT CREATE ON DATABASE postgres TO supabase_auth_admin;
ALTER ROLE supabase_auth_admin SET search_path TO auth, public;

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE SCHEMA IF NOT EXISTS pgbouncer AUTHORIZATION postgres;
CREATE OR REPLACE FUNCTION pgbouncer.get_auth(p_usename text)
RETURNS TABLE(username text, password text)
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
  SELECT usename::text, passwd::text
  FROM pg_catalog.pg_shadow
  WHERE usename = p_usename
$$;
REVOKE ALL ON FUNCTION pgbouncer.get_auth(text) FROM PUBLIC;
GRANT USAGE ON SCHEMA pgbouncer TO pgbouncer;
GRANT EXECUTE ON FUNCTION pgbouncer.get_auth(text) TO pgbouncer;
