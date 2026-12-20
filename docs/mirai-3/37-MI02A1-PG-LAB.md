# MI02-A1 PostgreSQL authorization lab

Estado vigente, 19 de diciembre de 2026. **Ejecutado y aprobado** en PostgreSQL 18.6, con 355 migraciones. La primera resolución usó 11 consultas y el segundo descubrimiento dentro de la misma solicitud usó cero adicionales. Cuatro solicitudes concurrentes usaron 41 consultas y conservaron sus ámbitos. También pasó la revocación de membresía, permiso y módulo. [Evidencia actual](evidence/mi02a1-postgres-current.json).

Reproducción en Windows con reserva de laboratorio disponible e imagen cacheada: `node scripts/mirai-mi02a1/postgres.mjs`. El runner prepara PostgreSQL aislado, aplica las migraciones, ejecuta las aserciones y verifica la retirada del contenedor. Los objetos mínimos de esquemas administrados se crean como fixtures. GoTrue, Storage y Realtime quedan fuera del ensayo.

Test: `apps/api/src/mcp/__tests__/capability-discovery.postgres.test.js` (skipped unless the variable below is valid).

## What it proves when run
Two companies, one user with different roles per company, one outsider; permissions through role grants; modules enabled/disabled per company; no cross-company discovery; membership rejection; SQL statements per request measured through Prisma query events (second discovery in the same request must add 0); revocation of a role permission and of a company module visible on the next request; teardown of every created row.

## Run (only with authorization and a free lab slot)
1. Start a disposable PostgreSQL on 127.0.0.1 with a database named `runly_mi02a1_lab_<suffix>` (never a shared or production database).
2. Apply the migrations to it: `DATABASE_URL=<lab url> DIRECT_URL=<lab url> pnpm db:migrate`.
3. `RUNLY_MI02A1_LAB_URL=<lab url> node --test apps/api/src/mcp/__tests__/capability-discovery.postgres.test.js`.
4. Record the printed `sqlPerRequest`, the run date and the PostgreSQL version in separate evidence for the new run.

La concurrencia verifica aislamiento y número de consultas en cuatro solicitudes. La carga sostenida y la persistencia de ResultSets pertenecen a sus propios laboratorios.
