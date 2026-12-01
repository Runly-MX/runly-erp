# Content Intelligence: procedimiento para el laboratorio externo (host Linux dedicado)

Cubre exactamente lo que la laptop de desarrollo no puede certificar. Reutiliza los drivers existentes (`scripts/content-certification/run.mjs`,
`vertical-*.mjs`, `lab.mjs`); no hay infraestructura nueva. Todo lo que ejecuta usa datos sintéticos y cuentas `*.example.test`. Nada de este
procedimiento toca una instancia de producción ni requiere sus credenciales.

## 1. Host

| Recurso | Mínimo | Para soak de 24 h |
|---|---|---|
| CPU | 8 vCPU físicos dedicados (sin otras cargas) | igual |
| Memoria | 16 GB, sin swap activo | igual |
| Disco | 60 GB libres en SSD/NVMe, sistema de archivos ext4 o xfs | 100 GB |
| SO | Linux x86_64 con kernel 6.x, cgroup v2 | igual |
| Red | Salida solo durante la preparación (pull de imágenes y paquetes) | igual |

Un host con 8 vCPU / 16 GB sin otros contenedores es la condición del perfil `8x16`. Los perfiles `2x4` y `4x8` se simulan limitando el worker
(`--cpus`/`--memory`), pero solo valen si el host no tiene otra carga: el driver lo mide y registra `skipped` con el motivo exacto si no se cumple.

## 2. Dependencias

```sh
sudo apt-get update && sudo apt-get install -y git curl ca-certificates python3 jq postgresql-client
# Docker Engine 27+ con Compose v2
curl -fsSL https://get.docker.com | sh && sudo usermod -aG docker "$USER" && newgrp docker
# Node 22 y pnpm 9.15.0
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash - && sudo apt-get install -y nodejs
corepack enable && corepack prepare pnpm@9.15.0 --activate
docker version && docker compose version && node -v && pnpm -v
```

## 3. Obtener el candidato exacto

```sh
git clone <url-del-repositorio> runly && cd runly
git checkout <SHA-del-candidato>
export CI_CONTENT_EXPECTED_SHA=$(git rev-parse HEAD)
pnpm install --frozen-lockfile --ignore-scripts && pnpm db:generate
```

`CI_CONTENT_EXPECTED_SHA` activa la comprobación de fidelidad de `lab.mjs`: se rechaza cualquier ejecución si HEAD, la imagen del API, la imagen
del worker o las migraciones aplicadas no son el candidato (ver §6).

## 4. Imágenes y laboratorio

```sh
# Worker: el nombre de la imagen es el artefacto que se certifica; guardar el digest.
docker build -f infra/docker/content-worker.Dockerfile -t runly-content-cert:candidate .
docker image inspect runly-content-cert:candidate --format '{{.Id}}' | tee cert-worker-image-id.txt

# API/web: construir desde el mismo SHA (no montar el árbol de trabajo)
docker compose -f docker-compose.yml build api web-preview
```

Pila desechable de Supabase + API del laboratorio, con el prefijo de contenedor que exige `labEnv()` (`runly-content-*`):

```sh
export RUNLY_CONTAINER_PREFIX=runly-content-lab
cp infra/installer/.env.external.example .env.lab    # completar solo con secretos generados para este laboratorio
docker compose -p runly-content-lab -f infra/installer/supabase/docker-compose.supabase.yml --env-file .env.lab up -d
```

Aplicar migraciones con el procedimiento oficial (no con SQL manual: así el laboratorio reproduce lo que hace el instalador):

```sh
DATABASE_URL=<url-de-la-base-del-laboratorio> DIRECT_URL=<igual> pnpm exec prisma migrate deploy
```

Para que la API sirva exactamente el commit y no un árbol con cambios sin confirmar, congelar el código en un snapshot y montar eso:

```sh
node scripts/content-certification/lab-api-snapshot.mjs      # git archive de HEAD -> .artifacts/content-intelligence/candidate/<sha>/
```

El snapshot escribe el SHA en `candidate/<sha>/SHA`; el verificador lo compara con `HEAD` y se niega a continuar si no coinciden.

## 5. Configuración del driver

```sh
export CI_CONTENT_API_URL=http://127.0.0.1:<puerto-api>
export CI_CONTENT_KONG_URL=http://127.0.0.1:<puerto-kong>
export CI_CONTENT_ENV_FILE=$PWD/.env.lab
export CI_CONTENT_API_CONTAINER=runly-content-lab-api-1
export CI_CONTENT_DB_CONTAINER=runly-content-lab-supabase-db-1
export CI_CONTENT_STORAGE_CONTAINER=runly-content-lab-supabase-storage-1
export CI_CONTENT_DOCKER_NETWORK=runly-content-lab_default
export CI_CONTENT_WORKER_IMAGE=runly-content-cert:candidate
export CI_CONTENT_SUPPORT_CONTAINERS=<seis-contenedores-de-soporte-separados-por-coma>
```

El worker del laboratorio se levanta sobre la topología del producto (red interna `runly-content-lab-private` compartida solo con el API, alias `api`).
Tras arrancarlo, `startWorker` ejecuta una sonda dentro del worker y aborta si alcanza la base de datos, Storage, Kong, Internet o un nombre público.

## 6. Verificación previa obligatoria

```sh
node -e "import('./scripts/content-certification/lab-fidelity.mjs').then(async m=>{const r=await m.verifyLabFidelity();console.log(r.checks.map(c=>c.name+': '+c.detail).join('\n'))})"
```

Debe imprimir cinco líneas (`git`, `api`, `worker`, `contract`, `migrations`). Cualquier error es una discrepancia real: no se certifica contra ese laboratorio.
`CI_CONTENT_SKIP_FIDELITY=1` existe solo para exploración; los resultados así obtenidos no son evidencia.

## 7. Escenarios (en este orden)

```sh
OUT=.artifacts/content-intelligence/cert-$(date +%Y%m%d)
node scripts/ci/run-gates.mjs release --full-suite                      # regresión completa del ERP en este mismo host

# Seguridad e integridad (rápidos, deterministas)
node scripts/content-certification/vertical-postgrest.mjs
node scripts/content-certification/vertical-isolation.mjs
node scripts/content-certification/vertical-concurrency.mjs
# fixtures ruidosas del agotamiento de temporal (una sola vez)
mkdir -p .artifacts/content-intelligence/stage51
docker run --rm --network none --user 0 -v "$PWD/.artifacts/content-intelligence/stage51:/out" -v "$PWD/scripts/content-certification/fixtures-noisy.py:/mk.py:ro" --entrypoint python3 "$CI_CONTENT_WORKER_IMAGE" /mk.py
node scripts/content-certification/vertical-tmpfs.mjs
node scripts/content-certification/vertical-browser-isolation.mjs        # requiere el servidor web del laboratorio (CI_CONTENT_UI_URL, por defecto http://localhost:5188) y Playwright

# Corpus por perfil de recursos
for P in 2x4 4x8 8x16; do node scripts/content-certification/run.mjs --only corpus-standard --profile $P --out $OUT/$P; done
node scripts/content-certification/run.mjs --only corpus-extended --profile 8x16 --out $OUT/extended

# Rendimiento del ERP con y sin OCR (A/B), un perfil por vez: el host no debe tener otra carga
for P in 2x4 4x8 8x16; do node scripts/content-certification/run.mjs --only erp-ab --profile $P --out $OUT/ab-$P; done

# Resource Governor bajo presión: el brazo "pressure" de erp-ab aplica carga concurrente mientras el worker procesa; verificar en
# cert-<perfil>.md que el gobernador pausó (governor=paused en los latidos) y reanudó sin pérdidas.

# Histórico grande (>= 50 000 archivos): el escenario genera y sube el volumen sintético; ajustar HISTORIC_FILES si se quiere más.
HISTORIC_FILES=50000 node scripts/content-certification/run.mjs --only historical --profile 8x16 --out $OUT/historic

# Reinicios encadenados
node scripts/content-certification/run.mjs --only worker-restart,postgres-restart,storage-interrupt,backfill-pause-resume --profile 4x8 --out $OUT/chain

# Soak: 2 horas y 24 horas (criterios: cola acotada, /tmp del worker sin crecimiento, RSS estable, sin trabajos huérfanos)
SOAK_MINUTES=120  node scripts/content-certification/run.mjs --only soak --profile 8x16 --out $OUT/soak-2h
SOAK_MINUTES=1440 node scripts/content-certification/run.mjs --only soak --profile 8x16 --out $OUT/soak-24h

# Navegador real (vistas, accesibilidad)
node scripts/content-certification/run.mjs --only e2e-browser --profile 4x8 --out $OUT/browser
```

Cada ejecución escribe `cert-<perfil>.json` y `.md` con versiones, host y estado por escenario (`passed`, `failed`, `error`, `skipped` + motivo).
Un escenario omitido nunca se cuenta como superado.

## 8. Instalación, actualización y reversión con dos commits

No hace falta una publicación comercial: se construyen dos artefactos identificables desde dos commits.

```sh
PREV=<sha-anterior-a-content-intelligence>      # p. ej. el padre del primer commit de Content Intelligence
CAND=<sha-del-candidato>
node scripts/content-certification/upgrade-rehearsal.mjs --previous $PREV --candidate $CAND --out $OUT/upgrade
```

El ensayo ejecuta: (1) instalar PREV en una instancia nueva, (2) crear archivos y permisos de prueba, (3) actualizar a CAND, (4) comprobar originales,
checksums y permisos, (5) confirmar que OCR queda apagado y la cola vacía, (6) instalar el worker opcional, (7) activar OCR desde la API de administración,
(8) procesar histórico, (9) revertir (guardar OFF, detener el worker; el código nuevo permanece compatible con el esquema), (10) verificar integridad.
Los pasos 1 y 3 usan `prisma migrate deploy` real contra un Postgres de Supabase desechable.

## 9. Exportar resultados y limpieza

```sh
tar -czf cert-$(git rev-parse --short HEAD).tgz $OUT docs/audits/content-intelligence-stage5* cert-worker-image-id.txt
sha256sum cert-*.tgz > cert-$(git rev-parse --short HEAD).sha256
```

Limpieza (solo recursos del laboratorio; los nombres empiezan por `runly-content-`):

```sh
docker ps -a --format '{{.Names}}' | grep '^runly-content-' | xargs -r docker rm -f
docker network ls --format '{{.Name}}' | grep '^runly-content-' | xargs -r docker network rm
docker volume ls --format '{{.Name}}' | grep '^runly-content-' | xargs -r docker volume rm
```

## 10. Criterios de aceptación (resumen)

| Escenario | Criterio |
|---|---|
| Regresión ERP | `run-gates release --full-suite` sin fallos nuevos frente a la línea base registrada |
| Aislamiento / PostgREST / concurrencia / tmpfs | todos los controles `PASS` |
| A/B | latencia p95 de las rutas del ERP con OCR dentro del objetivo provisional (< 10 % sobre la línea sin OCR) |
| Governor | pausa y reanuda; ningún trabajo perdido ni duplicado |
| Histórico | contadores exactos, sin duplicados, reanudable |
| Soak 2 h / 24 h | cola y `/tmp` acotados, RSS sin tendencia ascendente, 0 trabajos huérfanos |
| Actualización / reversión | originales y permisos idénticos, OCR apagado tras actualizar, rollback sin pérdida |
