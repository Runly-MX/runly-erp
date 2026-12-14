#!/usr/bin/env bash
# Disposable PostgreSQL lab for the MI02 scripts. Usage: lab-up.sh [name] [port]; tear down with: docker rm -f <name>
# Prints the lab URL to export as RUNLY_MI02A1_LAB_URL. Cached image only (no pull); 127.0.0.1 only.
set -e
N=${1:-mi02e-lab}; PORT=${2:-55435}; DB=runly_mi02a1_lab_e; PW=mi02lab
docker rm -f "$N" >/dev/null 2>&1 || true
docker run -d --name "$N" --rm --label owner=claude-mirai --label purpose=mi02-pg-lab --label expires=$(date -d '+2 days' +%F) \
  --memory 1g --log-opt max-size=10m --log-opt max-file=3 -p 127.0.0.1:$PORT:5432 -e POSTGRES_PASSWORD=$PW \
  public.ecr.aws/supabase/postgres:17.11.0.004 >/dev/null
for i in $(seq 1 30); do docker exec "$N" pg_isready -U postgres >/dev/null 2>&1 && break; sleep 2; done
sleep 5
P="docker exec -i $N psql -U supabase_admin -v ON_ERROR_STOP=1 -q"
$P -d postgres -c "DROP DATABASE IF EXISTS $DB WITH (FORCE)" -c "CREATE DATABASE $DB"
$P -d $DB <<'SQL'
CREATE PUBLICATION supabase_realtime;
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT NULL::uuid $$;
CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$ SELECT NULL::text $$;
CREATE TABLE auth.sessions(id uuid PRIMARY KEY, user_id uuid, not_after timestamptz);
CREATE SCHEMA realtime;
CREATE TABLE realtime.messages(id uuid DEFAULT gen_random_uuid(), topic text NOT NULL, extension text NOT NULL DEFAULT 'broadcast', payload jsonb, event text, private boolean DEFAULT false, updated_at timestamp NOT NULL DEFAULT now(), inserted_at timestamp NOT NULL DEFAULT now());
ALTER TABLE realtime.messages ENABLE ROW LEVEL SECURITY;
CREATE FUNCTION realtime.topic() RETURNS text LANGUAGE sql STABLE AS $$ SELECT NULL::text $$;
GRANT USAGE ON SCHEMA auth, realtime TO anon, authenticated;
CREATE ROLE runly_studio_socket NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
GRANT USAGE ON SCHEMA realtime TO runly_studio_socket;
SQL
U="postgresql://supabase_admin:$PW@127.0.0.1:$PORT/$DB"
DATABASE_URL=$U DIRECT_URL=$U node node_modules/prisma/build/index.js migrate deploy 2>&1 | tail -3 >&2
DATABASE_URL=$U DIRECT_URL=$U node prisma/seed.js >&2 2>&1 || echo "seed warning" >&2
echo "$U"
