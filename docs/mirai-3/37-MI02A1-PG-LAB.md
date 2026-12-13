# MI02-A1 PostgreSQL authorization lab

Status: **PREPARED, NOT EXECUTED.** Written while Docker did not answer and RC2 owned the lab reservation. The file has only passed `node --check` and its skip guard; its assertions have never run.

Test: `apps/api/src/mcp/__tests__/capability-discovery.postgres.test.js` (skipped unless the variable below is valid).

## What it proves when run
Two companies, one user with different roles per company, one outsider; permissions through role grants; modules enabled/disabled per company; no cross-company discovery; membership rejection; SQL statements per request measured through Prisma query events (second discovery in the same request must add 0); revocation of a role permission and of a company module visible on the next request; teardown of every created row.

## Run (only with authorization and a free lab slot)
1. Start a disposable PostgreSQL on 127.0.0.1 with a database named `runly_mi02a1_lab_<suffix>` (never a shared or production database).
2. Apply the migrations to it: `DATABASE_URL=<lab url> DIRECT_URL=<lab url> pnpm db:migrate`.
3. `RUNLY_MI02A1_LAB_URL=<lab url> node --test apps/api/src/mcp/__tests__/capability-discovery.postgres.test.js`.
4. Record the printed `sqlPerRequest`, the run date and the PostgreSQL version here. Until then SQL certification is a pending gate.

Not covered even then: persistent ResultSets and concurrent real-SQL load; add them to this test before certifying.
