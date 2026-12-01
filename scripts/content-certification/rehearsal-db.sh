#!/bin/sh
# Usage: rehearsal-db.sh <container> <database>   Recreates a disposable rehearsal database with the Supabase stand-ins.
set -e
docker exec "$1" psql -U postgres -q -c "DROP DATABASE IF EXISTS $2 WITH (FORCE)" -c "CREATE DATABASE $2" 2>/dev/null
docker exec -i "$1" psql -U postgres -q -d "$2" -v ON_ERROR_STOP=1 < "$(dirname "$0")/rehearsal-stubs.sql" 2>&1 | grep -v "wal_level\|HINT" || true
