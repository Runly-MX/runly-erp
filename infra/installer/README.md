# Runly ERP Docker Installer

El Installer usa un manifiesto versionado, descarga desde un commit fijado y
verifica todos los hashes antes de sustituir archivos. Conserva entornos,
secretos y overrides; si un archivo distribuido fue personalizado, detiene la
actualización antes de sobrescribirlo. API/Worker/Web deben declarar un contrato
compatible. Publicar imágenes Docker no publica estos scripts.

Procedimientos y matriz actual de instalación, actualización, publicación y
recuperación: [cierre de Studio Realtime](../../docs/deployment/STUDIO_INSTALLER_CLOSURE_LOCAL.md).

## Recuperación y cobertura del respaldo

La guía actual de recuperación está en
[`docs/deployment/backup-recovery.md`](../../docs/deployment/backup-recovery.md).
El respaldo `complete` incluye base, todos los buckets inventariados, fuentes de
módulos y configuración. En modo externo requiere `BACKUP_STORAGE_S3_*`;
`database-only` debe elegirse explícitamente y no recupera una instalación completa.
El instalador conserva la contraseña existente de Restic. Guarda el material de
recuperación fuera del servidor: acceso a B2, contraseña de cifrado, identificador
original y versiones de las imágenes. No pegues esos valores en el repositorio.

La antigüedad máxima usa `BACKUP_MAX_AGE_HOURS` (36 por defecto para un job diario)
y no depende de `BACKUP_RETENTION_DAYS`. Los respaldos pendientes y parciales no
renuevan la vigencia de uno completo. Configura un monitor independiente para
detectar la ausencia del job. Una restauración de prueba debe utilizar un destino
aislado y mantener detenidos API/worker hasta recuperar base y archivos.

Actualización desde un backup anterior: revisa las credenciales de Storage y el
montaje de `custom-modules` antes de habilitar `complete`. Los snapshots heredados
no se borran automáticamente por la nueva política de retención. La herramienta
de extracción puede evaluarlos como cobertura desconocida o incompleta.

Los comandos `runly:*` son los nombres principales; los atajos `atlas:*` siguen disponibles.
Las instalaciones nuevas usan `custom-modules/_runly-devkit/`. Si ya existe `_atlas-devkit/`, el instalador lo reutiliza; si existen ambas carpetas, prefiere `_runly-devkit/`.

Migración Atlas → Runly: las imágenes predeterminadas y las fuentes de descarga usan Runly.
Los paquetes internos usan `@runly/*` con alias `@atlas/*`. Se conservan los overrides anteriores como respaldo y los nombres del proyecto, servicios y volúmenes Compose.
Publicar las tres imágenes Runly antes de desplegar estos cambios del instalador.
Las instalaciones con overrides explícitos de imágenes conservan su selección;
actualizarlos al cambiar a las imágenes publicadas de Runly.

Variables nuevas: `RUNLY_*` y `VITE_RUNLY_*`. Las equivalentes `ATLAS_*` y
`VITE_ATLAS_*` siguen funcionando cuando no se define el nombre Runly. Dentro de
una misma fuente, Runly tiene prioridad; en la preparacion del instalador, el entorno
del proceso prevalece sobre el archivo guardado incluso si usa el nombre anterior.
Los valores vacios son explicitos y pasan por las validaciones/defaults existentes.

Ejemplos: `RUNLY_API_URL`, `RUNLY_API_IMAGE`, `RUNLY_API_LOCAL_IMAGE`,
`RUNLY_WORKER_IMAGE`, `RUNLY_WEB_EXTERNAL_IMAGE`, `RUNLY_DOCS_REPO_REF`,
`RUNLY_SUPABASE_PUBLIC_URL`, `RUNLY_OFFICE_ENABLED` y `RUNLY_WOPI_SECRET`.
Los servicios/volumenes Compose mantienen sus identidades actuales. Instala las
imagenes Runly compatibles antes de usar configuracion con los nombres nuevos.

Repositorio oficial:
- GitHub: `https://github.com/Runly-MX/runly-erp`
- Docker Hub: `https://hub.docker.com/r/raulbellosom/runlyerp`

Imágenes de distribución (requieren publicación):
- API: `raulbellosom/runlyerp:api-latest`
- Worker: `raulbellosom/runlyerp:worker-latest`
- Web: `raulbellosom/runlyerp:web-latest`

La imagen web no lleva credenciales. Al arrancar el container, `web-entrypoint.sh`
inyecta `SUPABASE_URL`, `SUPABASE_ANON_KEY` y `ATLAS_API_URL` desde las variables
de entorno del container en `/runtime-config.js`.

---

## Modos de instalacion

| Modo | Para que | Script |
|------|----------|--------|
| `local` | Runly + Supabase, ambos en esta misma maquina (sirve para desarrollo **y** para una instalacion de produccion en un solo VPS) | `setup-local.mjs` |
| `external` | Produccion contra Supabase externo/self-hosted en otra maquina | `setup-external.mjs` |

Dentro del modo `local`, `RUNLY_SUPABASE_MODE` decide como se levanta Supabase:

| `RUNLY_SUPABASE_MODE` | Que es | Para que sirve |
|---|---|---|
| `selfhosted` (**por defecto en instalaciones nuevas**) | Stack Supabase self-hosted real via Docker Compose (`infra/installer/supabase/docker-compose.supabase.yml`): Postgres, Auth, REST, Realtime, Storage, Meta y Studio, con secretos unicos por instancia y sin puertos administrativos publicos. | Instalacion de produccion en una sola maquina (VPS o equipo de desarrollo). |
| `cli-dev` | El flujo antiguo basado en Supabase CLI (`supabase start`). Publica Postgres y Studio en el host sin autenticacion — pensado solo para conveniencia de desarrollo. | Desarrollo local rapido cuando no importa la postura de seguridad. Actívalo con `--dev-supabase-cli` en una instalacion nueva. |

Una vez que una instalacion queda en un modo, las re-ejecuciones de
`setup-local.mjs` se quedan en ese mismo modo aunque cambies la bandera —
cambiar de modo en una instalacion existente es una migracion deliberada,
ver [Migrar de `cli-dev` a `selfhosted`](#migrar-de-cli-dev-a-selfhosted) mas abajo.

---

## Modo `local` — Supabase self-hosted (produccion en una sola maquina)

Requiere: Docker Desktop (o Docker Engine + Compose v2), Node.js 20+, npx.

### Windows (PowerShell)

```powershell
# Desde la carpeta donde quieras instalar Runly ERP:
Invoke-WebRequest -Uri "https://raw.githubusercontent.com/Runly-MX/runly-erp/main/infra/installer/bootstrap-local.ps1" -OutFile ".\bootstrap-local.ps1"
powershell -ExecutionPolicy Bypass -File .\bootstrap-local.ps1
```

### Linux / macOS / Git Bash

```bash
# Desde la carpeta donde quieras instalar Runly ERP:
curl -fsSLo bootstrap-local.sh https://raw.githubusercontent.com/Runly-MX/runly-erp/main/infra/installer/bootstrap-local.sh
chmod +x bootstrap-local.sh
./bootstrap-local.sh
```

> `docker-compose.linux.yml` es requerido en Linux: Docker Engine no inyecta
> `host.docker.internal` automaticamente y este override lo resuelve via `host-gateway`.
> En Windows y macOS Docker Desktop lo inyecta solo y este archivo se ignora.

### Que hace `setup-local.mjs` (modo `selfhosted`, por defecto)

1. Genera (o reutiliza, si ya existen) los secretos de Supabase — password de
   Postgres, JWT secret, `SUPABASE_ANON_KEY`/`SUPABASE_SERVICE_ROLE_KEY`
   firmados localmente, claves de Realtime/Meta — y elige los puertos de
   Kong/Studio una sola vez por instancia. Nunca se regeneran en
   reejecuciones.
2. Levanta `supabase-db`, `supabase-auth`, `supabase-rest`, `supabase-realtime`,
   `supabase-storage` y `supabase-kong` (mas `supabase-meta`/`supabase-studio`,
   sin bloquear el resto si tardan) y espera a que pasen su healthcheck.
   Postgres nunca se publica al host; Studio solo en `127.0.0.1`.
3. Ejecuta `pnpm db:migrate` y `pnpm db:seed` dentro de un container
   `docker run --network <proyecto>_default`, contra `supabase-db` por su
   nombre de servicio Docker.
4. Descarga el Dev Kit RME3 exportado a `custom-modules/_runly-devkit/` (siempre actualizado
   desde main) usando un `manifest.json` versionado. Incluye `AGENTS.md`,
   guias RME3, `capabilities.runtime.json`, `prompt-starter.txt`,
   `troubleshooting.md` y `golden-path-module/`.
5. Hace `docker pull` de API, worker, web y de las imagenes de Supabase (y de
   LiveKit + Redis cuando `LIVEKIT_MODE=embedded`). Luego ejecuta
   `docker image prune -f` para eliminar layers huerfanos.
6. Levanta `docker compose --profile local up -d` (agrega el perfil `livekit`
   automaticamente cuando se usa el modo integrado).
7. Imprime un reporte de "production readiness": si detecta una
   configuracion critica insegura (por ejemplo, modo `cli-dev`, secretos
   invalidos), **no** imprime el mensaje de "listo para produccion".

### Modo `cli-dev` (desarrollo, Supabase CLI — no usar en produccion)

```bash
node ./setup-local.mjs --dev-supabase-cli   # solo en una instalacion NUEVA
```

Mismo flujo que antes: `supabase init`/`supabase start -x logflare -x vector`
en `.supabase-local/`, credenciales leidas de `supabase status -o env`.
Publica Postgres (`54322`) y Studio (`54323`) en el host sin autenticacion —
por eso el reporte final siempre marca esta instalacion como no apta para
produccion.

### Opciones utiles

```bash
npm run runly:local       # instalacion / actualizacion completa (modo actual de la instalacion)
npm run runly:local:docs  # solo descarga/refresca el Dev Kit
npm run runly:local:quick # salta docker pull y reutiliza imagenes locales
node ./setup-local.mjs --skip-compose-up  # solo prepara secretos/env, no levanta contenedores
```

### Migrar de `cli-dev` a `selfhosted`

No hay migracion automatica de datos (son dos Postgres distintos). Para
sustituir una instalacion `cli-dev` existente por una `selfhosted` nueva:

```bash
# 1. Respalda tus datos si los necesitas (pg_dump contra el Postgres del CLI).
# 2. Detiene y borra la instalacion cli-dev por completo:
node ./stop-local.mjs --reset
# 3. Instala en modo selfhosted (el default):
node ./setup-local.mjs
# 4. Si tenias datos, restaura el dump contra el nuevo Postgres:
#    docker exec -i <prefijo>-supabase-db psql -U postgres -d postgres < backup.sql
```

En PowerShell, si `npm` falla por `ExecutionPolicy`, usa `npm.cmd`:

```powershell
npm.cmd run runly:local
npm.cmd run runly:local:docs
npm.cmd run runly:stop:local
```

### Comandos simples recomendados

```bash
npm run runly:local
npm run runly:local:docs
npm run runly:stop:local
```

### Actualizar todo en un solo comando

```bash
bash ./update-local.sh
# o: npm run runly:update:local
```

Encadena los dos pasos de arriba: refresca los scripts del instalador
(equivalente a re-correr `bootstrap-local.sh`, que nunca toca `.env.local` ni
`custom-modules/`) y luego corre `npm run runly:local` (pull + migrate + recreate).
Es seguro re-ejecutarlo. Este archivo se distribuye via `bootstrap-local.sh`
igual que el resto del instalador, asi que una instalacion existente lo recibe
sola en el siguiente refresco.

---

## Modo `external` — Produccion (servidor Linux)

Para un servidor Linux con Supabase self-hosted o Supabase Cloud ya configurado.
**No requiere npx ni Supabase CLI** — solo Docker y Node.js 20+.

### Instalacion en servidor nuevo (Linux)

```bash
curl -fsSLo bootstrap-external.sh https://raw.githubusercontent.com/Runly-MX/runly-erp/main/infra/installer/bootstrap-external.sh
chmod +x bootstrap-external.sh
./bootstrap-external.sh

nano .env.external
npm run runly:external
```

### Windows (PowerShell)

```powershell
# Desde la carpeta donde quieras instalar Runly ERP:
Invoke-WebRequest -Uri "https://raw.githubusercontent.com/Runly-MX/runly-erp/main/infra/installer/bootstrap-external.ps1" -OutFile ".\bootstrap-external.ps1"
powershell -ExecutionPolicy Bypass -File .\bootstrap-external.ps1

notepad .\.env.external
npm.cmd run runly:external
```

### Que hace `setup-external.mjs`

1. Valida que `.env.external` existe y tiene las credenciales.
2. Valida que Docker Compose esta disponible.
3. Descarga el Dev Kit RME3 exportado a `custom-modules/_runly-devkit/` (siempre actualizado
   desde main) usando un `manifest.json` versionado. Incluye `AGENTS.md`,
   guias RME3, `capabilities.runtime.json`, `prompt-starter.txt`,
   `troubleshooting.md` y `golden-path-module/`.
4. Hace `docker pull` de API, worker y web (y de LiveKit + Redis cuando
   `LIVEKIT_MODE=embedded`). Luego ejecuta `docker image prune -f`
   para eliminar layers huerfanos de versiones anteriores y liberar espacio en disco.
5. Ejecuta `pnpm db:migrate` y `pnpm db:seed` dentro del container API.
6. Levanta `docker compose --profile external up -d`; agrega el perfil `livekit`
   automaticamente cuando se usa el modo integrado.

### Opciones utiles

```bash
npm run runly:external        # instalacion / actualizacion completa
npm run runly:external:docs   # solo descarga/refresca el Dev Kit
npm run runly:external:quick  # reinicio rapido sin pull ni migraciones
node ./setup-external.mjs --skip-dev-kit       # omite descarga del Dev Kit RME3
```

### Comandos simples recomendados

```bash
npm run runly:external
npm run runly:external:docs
npm run runly:stop:external
```

### Actualizar todo en un solo comando

```bash
bash ./update-external.sh
# o: npm run runly:update:external
```

Encadena los dos pasos de una actualizacion: refresca los scripts del
instalador (equivalente a re-correr `bootstrap-external.sh`, que nunca toca
`.env.external` ni `custom-modules/`) y luego corre `npm run runly:external`
(pull + migrate + recreate). Se niega a correr si `.env.external` todavia no
existe (eso es una instalacion nueva, no una actualizacion) — usa
`bootstrap-external.sh` directamente para ese caso, porque necesita tus
credenciales de Supabase antes de poder arrancar nada. Este archivo se
distribuye via `bootstrap-external.sh` igual que el resto del instalador, asi
que una instalacion existente lo recibe sola en el siguiente refresco.

### Variables en `.env.external`

```bash
# Ejemplo con Supabase self-hosted
SUPABASE_URL=https://supabase.tudominio.com
SUPABASE_ANON_KEY=<anon_key>
SUPABASE_SERVICE_ROLE_KEY=<service_role_key>
SUPABASE_JWT_SECRET=<jwt_secret>
JWT_SECRET=<jwt_secret>                          # mismo valor que SUPABASE_JWT_SECRET
DATABASE_URL=postgresql://postgres:<pass>@<host>:5432/postgres
DIRECT_URL=postgresql://postgres:<pass>@<host>:5432/postgres
VITE_SUPABASE_URL=https://supabase.tudominio.com
VITE_SUPABASE_ANON_KEY=<anon_key>
VITE_ATLAS_API_URL=http://localhost:4010
CORS_ORIGIN=http://localhost:5173
```

> Si la base de datos esta en el mismo servidor Linux, usa `host.docker.internal`
> en lugar de `localhost` en `DATABASE_URL` y `DIRECT_URL`.

---

## Runly Calls / LiveKit

> Checklist completo de subdominios (RTC, Office, Supabase, app principal) en
> [docs/deployment/dns-subdomains.md](../../docs/deployment/dns-subdomains.md).

La configuración principal vive en `.env.local` o `.env.external`. Los scripts no
solicitan datos que ya estén definidos ahí y persisten las claves generadas para
que una actualización no invalide instalaciones existentes:

```bash
LIVEKIT_MODE=embedded
LIVEKIT_DOMAIN=
LIVEKIT_NODE_IP=
LIVEKIT_TLS_MODE=managed
LIVEKIT_URL=
LIVEKIT_INTERNAL_URL=
LIVEKIT_API_KEY=
LIVEKIT_API_SECRET=
```

| Modo | Comportamiento |
|------|----------------|
| `embedded` | Valor predeterminado. Genera credenciales, configuración y levanta LiveKit + Redis. |
| `external` | Runly usa un servidor LiveKit existente; URL interna y credenciales deben corresponder a ese servidor. |
| `disabled` | Opción explícita que oculta los controles y desactiva la API de llamadas. |

En desarrollo local no se requiere dominio: `setup-local.mjs` genera
`LIVEKIT_URL=ws://localhost:7880`. En Linux la URL interna se deriva como
`http://host.docker.internal:7880`; en Docker Desktop se usa la red privada de
Compose. Hono siempre usa `LIVEKIT_INTERNAL_URL`, mientras el navegador recibe
únicamente `LIVEKIT_URL` y un token temporal.

En producción embedded el único dato RTC público obligatorio es el dominio:

```bash
LIVEKIT_MODE=embedded
LIVEKIT_DOMAIN=rtc.example.com
LIVEKIT_TLS_MODE=managed
```

El instalador deriva `LIVEKIT_URL=wss://rtc.example.com`, genera y persiste las
claves, configura `host-gateway`, inicia Caddy y espera un certificado público
válido antes de continuar. El DNS debe apuntar previamente a la VPS y los puertos
`80/tcp`, `443/tcp`, `443/udp`, `7881/tcp` y `7882/udp` deben estar permitidos.

Con `LIVEKIT_TLS_MODE=external` Runly no inicia Caddy, no modifica Nginx, no emite
certificados y no asume rutas de archivos TLS. El administrador conserva por
completo la configuración del proxy existente y debe dirigir el dominio de
LiveKit a `http://127.0.0.1:7880` con soporte WebSocket. El instalador únicamente
exige que `wss://LIVEKIT_DOMAIN` tenga TLS válido antes de declarar la instalación
lista.

En Linux, LiveKit usa `network_mode: host`; Redis escucha exclusivamente en
`127.0.0.1:6380` y no se expone públicamente. Antes de imprimir `ready`, el
instalador valida DNS, TLS, Redis, el endpoint de LiveKit y la conexión desde Hono,
y crea y elimina una sala temporal. Redes muy restrictivas pueden requerir TURN.

Si un firewall del host (por ejemplo `ufw`) bloquea el tráfico del contenedor de
la API hacia `host.docker.internal:7880`, la prueba de conexión falla con un
timeout. El instalador **no ejecuta cambios de firewall por sí mismo** (requeriría
root y asume `ufw`, que no todas las VPS usan); en su lugar, cuando detecta ese
patrón de fallo con `ufw` activo, inspecciona las redes de Docker e imprime la
regla exacta a copiar y ejecutar, por ejemplo:

```bash
sudo ufw allow proto tcp from 192.0.2.0/24 to 192.0.2.1 port 7880 comment 'Runly API to LiveKit'
```

Para llamadas desde fuera de la VPS, además hay que permitir el tráfico RTC:

```bash
sudo ufw allow 7881/tcp comment 'Runly LiveKit RTC TCP'
sudo ufw allow 7882/udp comment 'Runly LiveKit RTC UDP'
```

### Servidor detras de un modem sin NAT loopback

Cuando el servidor esta en una red privada (IP publica en el modem + port
forwarding), muchos modems de proveedor no hacen *NAT loopback*: una peticion
desde la LAN hacia la IP publica la contesta el propio modem con el certificado
autofirmado de su panel (`self-signed certificate` en la prueba API -> LiveKit).

El instalador lo detecta solo, en cada ejecucion: si la URL publica de un
dominio (`LIVEKIT_URL`, `RUNLY_APP_URL`, `RUNLY_API_URL`,
`RUNLY_SUPABASE_PUBLIC_URL`) falla por TLS/red y el mismo dominio servido por el
proxy local (`127.0.0.1`, SNI del dominio) tiene certificado valido, genera
`docker-compose.hairpin.yml` con `extra_hosts: <dominio>:host-gateway` para la
API, el worker y Collabora, y valida el TLS publico contra el proxy local. En
instancias sin el problema no se genera nada, y el archivo se elimina en cuanto
el loopback vuelve a funcionar. El proxy del host debe escuchar en todas las
interfaces (no solo en la IP publica) para que los contenedores lo alcancen.

Esto solo cubre los contenedores. Los navegadores de la LAN siguen necesitando
un DNS local (modem, Pi-hole, AdGuard Home) que resuelva esos dominios a la IP
privada del servidor, o un router que si haga NAT loopback.

Nunca expongas `LIVEKIT_API_SECRET` al frontend. Runly solo entrega tokens de
sala de corta duracion desde la API.

### Dirección anunciada para audio y video

Las direcciones de señalización y de transporte tienen funciones distintas:

| Variable | Uso |
|---|---|
| `LIVEKIT_URL` | WebSocket público al que se conecta el navegador. |
| `LIVEKIT_INTERNAL_URL` | Endpoint HTTP que usa la API para administrar salas. |
| `LIVEKIT_NODE_IP` | IP literal anunciada para RTC por el LiveKit integrado. |

Con `LIVEKIT_NODE_IP=` vacío, Runly conserva el descubrimiento automático
(`rtc.use_external_ip: true`). Para indicar una dirección alcanzable por los
participantes en una instalación con NAT, una VPN o una red privada, configura
una única IPv4 o IPv6 en `.env.local` o `.env.external`. Por ejemplo, usando una
IP de documentación que debes sustituir por la de tu instalación:

```dotenv
LIVEKIT_NODE_IP=203.0.113.10
```

El instalador valida el literal y genera `rtc.node_ip` con
`rtc.use_external_ip: false`. Se aceptan direcciones privadas; no se admiten
dominios, URLs, CIDR, puertos, listas, corchetes ni zonas IPv6 (`%interfaz`).
No se deduce la IP del dominio ni del proxy TLS. La opción funciona con TLS
`managed` y `external`; únicamente se aplica con `LIVEKIT_MODE=embedded`.
En modo `external` o `disabled` se conserva el valor sin configurar un SFU local.

El valor del archivo prevalece, incluso si está vacío. Solo si la clave está
ausente se toma `LIVEKIT_NODE_IP` del entorno del proceso; en otro caso se usa
automático. El instalador persiste el resultado y lo conserva al actualizar.
Para volver a automático, deja `LIVEKIT_NODE_IP=` vacío en el archivo y vuelve
a ejecutar el instalador. Programa la regeneración y el reinicio de LiveKit
fuera de llamadas activas.

La única variable nueva de esta funcionalidad es `LIVEKIT_NODE_IP`. Su creación
y conservación funcionan así:

| Situación | Resultado al ejecutar el instalador actualizado |
|---|---|
| Instalación nueva usando los ejemplos incluidos | La clave ya viene vacía: modo automático. |
| Instalación existente sin la clave | Se añade automáticamente; toma el valor del proceso si existe, o queda vacía. |
| Actualización con una IP guardada en el archivo | Se conserva esa IP; no se sustituye por el valor vacío del ejemplo ni por el del proceso. |
| Archivo con la clave vacía | Se conserva vacía, aunque el proceso tenga otra IP. |

No se genera una IP fija automáticamente: el operador proporciona el literal
cuando necesita ese modo. En modo automático, LiveKit descubre la dirección
al arrancar. `setup-local.mjs` regenera el archivo de entorno recuperando esta
opción guardada; `setup-external.mjs` actualiza el archivo existente conservando
su valor. Ambos regeneran el YAML a partir de esa configuración. Edita la opción
en el archivo env, no en `livekit/livekit.yaml`, porque el YAML es un artefacto
generado y sus ediciones manuales sí se reemplazan. Descargar imágenes Docker
o reiniciar contenedores por sí solo no ejecuta esta actualización del entorno.

Para mantenimiento por desarrolladores y agentes IA, el contrato completo está
en la [especificación de dirección RTC](../../docs/superpowers/specs/2026-09-26-livekit-rtc-addressing-design.md)
y la evidencia de pruebas en el [plan de implementación](../../docs/superpowers/plans/2026-09-26-livekit-rtc-addressing.md).

Esta opción controla el anuncio, no la accesibilidad. Firewall y port forwarding
deben permitir los puertos RTC efectivos: por defecto `7881/tcp` y `7882/udp`.
Linux usa los puertos configurados en la red del host; Docker Desktop conserva
los puertos internos. Traducir a un puerto externo distinto del anunciado puede
seguir impidiendo la conexión, aunque la IP sea correcta. El proxy HTTPS de
señalización no sustituye la ruta de tráfico RTC.

Una IP pública puede seguir siendo inaccesible desde la LAN si el router no
soporta hairpin NAT. CGNAT o redes restrictivas pueden requerir otra ruta de red
o TURN. Si la IP cambia, actualiza el literal y regenera/reinicia: cambiar
únicamente DDNS no actualiza esta configuración y no hay fallback automático
mientras la IP explícita esté definida.

El smoke test crea y elimina salas y comprueba servicios de control; **no prueba
audio/video ni ICE de extremo a extremo**. Para validar medios, realiza una
llamada con dos participantes en redes distintas, comprueba el par ICE
seleccionado y audio/video bidireccional, y repite desde LAN/VPN si esas redes
también deben funcionar. Un log de STUN o un health check correcto no reemplaza
esta comprobación.

---

## Runly Transcription (faster-whisper, opcional)

> Diseno completo en [docs/TRANSCRIPTION_SPEC.md](../../docs/TRANSCRIPTION_SPEC.md);
> evidencia de la Etapa 1 (medida en un VPS 4 vCPU/16GB real) en
> [scripts/poc-transcription/RESULTS.md](../../scripts/poc-transcription/RESULTS.md).

Transcribe llamadas ya grabadas (requiere que la grabacion de LiveKit Egress
este activada y una grabacion en estado `READY` — ver la seccion de LiveKit
arriba) usando faster-whisper en CPU, en un contenedor propio (`runly-transcriber`).
No requiere GPU ni ningun servicio externo de pago (el motor externo de abajo es opcional).

```bash
TRANSCRIPTION_MODE=disabled
WHISPER_MODEL=small
WHISPER_COMPUTE_TYPE=int8
WHISPER_CPU_THREADS=2
TRANSCRIBER_DB_PASSWORD=
TRANSCRIBER_DATABASE_URL=
```

| Modo | Comportamiento |
|------|----------------|
| `local` | Instala y ejecuta `runly-transcriber` en esta VPS; aprovisiona un rol de PostgreSQL de minimo privilegio (`runly_transcriber`) con acceso de escritura solo a las tablas de transcripcion. |
| `disabled` (default) | No se instala ni activa ningun contenedor ni UI de transcripcion — ninguna instalacion existente se ve afectada al actualizar. |

`TRANSCRIBER_DB_PASSWORD`/`TRANSCRIBER_DATABASE_URL` son **autogenerados y
persistidos** por el instalador (mismo patron que `LIVEKIT_API_KEY`/`_SECRET`)
— no se editan a mano. `WHISPER_CPU_THREADS` **si** debe revisarse a mano en
una VPS con un numero de nucleos distinto al recomendado (2): un hallazgo real
de la Etapa 1 mostro que dejar este valor en automatico puede inflar el uso de
RAM y el tiempo de procesamiento cuando el numero de nucleos visibles dentro
del contenedor no coincide con el limite real de CPU asignado
(`TRANSCRIBER_CPU_LIMIT`, `docker-compose.yml`).

### Motor externo opcional (Groq Whisper) y vocabulario

No hay ningun modo nuevo ni variable obligatoria: el flujo por defecto sigue
siendo el modelo local. Para ofrecer el motor externo basta con tener
`GROQ_API_KEY` en `.env.local`/`.env.external` (el instalador ya genera esa
linea vacia; es la misma llave de MirAI y del OCR de recibos). El contenedor
`runly-transcriber` la recibe por el mismo `env_file`, asi que hay que
recrear `api` y `runly-transcriber` despues de definirla (por ejemplo con el
script de actualizacion o `docker compose up -d`). Las variables `GROQ_WHISPER_MODEL`,
`TRANSCRIBER_GROQ_CHUNK_SECONDS`, `TRANSCRIBER_GROQ_BITRATE` y
`TRANSCRIBER_GROQ_MAX_RATE_WAIT_S` son opcionales y el instalador/actualizador
las agrega con su valor por defecto si faltan (`setup-local.mjs` al regenerar
`.env.local`, `setup-external.mjs` al completar `.env.external`); no hay que
editarlas salvo para cambiar el modelo o el tamano de fragmento.

Con la llave presente, cada empresa decide en la app (permiso
`chat.calls.transcript.manage`): el boton **Vocabulario** del visor de una transcripcion, seccion Motor.
Elegir "Servicio externo" exige un consentimiento que queda registrado (quien y
cuando), porque el audio de las reuniones sale a Groq. Si Groq no responde o
llega al limite de la capa gratuita, cada fragmento se transcribe con el
modelo local. En esa misma pantalla cada empresa mantiene su glosario de
siglas, marcas y terminos (se envia como pista al motor, local o externo).
La migracion `20261217120000_call_transcript_engine_vocabulary` es aditiva.
Diseno: `docs/superpowers/specs/2026-11-01-transcription-engine-vocabulary-design.md`.

### Activar en una instalacion `local` ya existente

No es una instalacion nueva — es una actualizacion sobre la instancia viva,
usando el mismo mecanismo que ya tienes (`update-local.sh`/`runly:update:local`):

1. Edita `.env.local` a mano: agrega `TRANSCRIPTION_MODE=local` (y ajusta
   `WHISPER_CPU_THREADS` si tu VPS no tiene ~2 nucleos disponibles para este
   contenedor). El script de actualizacion nunca edita `.env.local` por si
   solo — este paso es siempre manual.
2. Ejecuta `pnpm runly:update:local` (o `node setup-local.mjs` directamente).
   El script: aplica la migracion aditiva nueva, aprovisiona el rol de
   PostgreSQL de forma idempotente (segura de re-ejecutar), descarga la
   imagen de `runly-transcriber`, y la agrega al `docker compose up` sin
   reiniciar los servicios que no cambiaron (API, worker, LiveKit, Egress,
   Supabase, Collabora siguen corriendo sin interrupcion).
3. La primera vez que se solicita una transcripcion real, el contenedor
   descarga el modelo de Whisper (`WHISPER_MODEL`) y lo cachea en el volumen
   con nombre `whisper-model-cache` — las actualizaciones posteriores no
   vuelven a descargarlo.

### Desactivar

Poner `TRANSCRIPTION_MODE=disabled` en `.env.local`/`.env.external` y volver a
correr el instalador detiene y elimina el contenedor `runly-transcriber`
automaticamente (mismo patron que LiveKit Egress al desactivar grabacion). El
rol de PostgreSQL `runly_transcriber` **no** se elimina automaticamente al
desactivar — es una accion deliberada, separada:

```bash
docker run --rm --env-file .env.local <imagen-api> pnpm db:provision-transcriber-role --drop
```

## MirAI Text-to-Speech (Piper, opcional)

> Evidencia de validacion (medida en el mismo VPS 4 vCPU real que la
> transcripcion) en
> [scripts/poc-piper/RESULTS.md](../../scripts/poc-piper/RESULTS.md).

Agrega un boton "leer en voz alta" a las respuestas de MirAI en el panel
lateral del asistente, usando Piper TTS en CPU en un contenedor propio
(`runly-tts`). A diferencia de `runly-transcriber`, es **sin estado** — no
toca Postgres ni Supabase Storage, no hay rol de base de datos que
aprovisionar ni credencial que generar, y el audio se genera de nuevo en
cada clic (toma ~0.5s de CPU real, no vale la pena cachearlo).

```bash
MIRAI_TTS_MODE=disabled
TTS_CPU_THREADS=2
MIRAI_TTS_URL=
```

| Modo | Comportamiento |
|------|----------------|
| `local` | Instala y ejecuta `runly-tts` en esta VPS; deriva `MIRAI_TTS_URL` automaticamente (`http://runly-tts:8090`, DNS interno de Compose). |
| `disabled` (default) | No se instala ni activa ningun contenedor ni boton en la UI — ninguna instalacion existente se ve afectada al actualizar. |

`MIRAI_TTS_URL` es **derivada automaticamente** por el instalador — no se
edita a mano. `TTS_CPU_THREADS` casi nunca necesita ajustarse: a diferencia
de Whisper, la sesion por defecto de Piper ya rinde muy por debajo de tiempo
real en el KVM4 real sin ningun ajuste (ver RESULTS.md, "Tercera ronda").

### Activar en una instalacion `local` ya existente

1. Edita `.env.local` a mano: agrega `MIRAI_TTS_MODE=local`. El script de
   actualizacion nunca edita `.env.local` por si solo — este paso es siempre
   manual.
2. Ejecuta `pnpm runly:update:local` (o `node setup-local.mjs` directamente).
   El script descarga la imagen de `runly-tts` (la voz ya viene horneada en
   la imagen, sin descarga adicional en el primer arranque) y la agrega al
   `docker compose up` sin reiniciar los servicios que no cambiaron.

### Desactivar

Poner `MIRAI_TTS_MODE=disabled` en `.env.local`/`.env.external` y volver a
correr el instalador detiene y elimina el contenedor `runly-tts`
automaticamente. No hay ningun rol de base de datos ni credencial que limpiar
por separado — a diferencia de la transcripcion, no se creo ninguno.

---

## Backup y Recovery (restic, opcional)

> Runbook completo de restore en
> [docs/deployment/backup-recovery.md](../../docs/deployment/backup-recovery.md)
> y diseno completo en
> [docs/superpowers/specs/2026-09-26-backup-recovery-system-design.md](../../docs/superpowers/specs/2026-09-26-backup-recovery-system-design.md).

Respaldo diario cifrado de Postgres + Supabase Storage + config de la
instancia a un bucket S3-compatible (Backblaze B2, AWS S3, MinIO, etc), en un
contenedor propio (`runly-backup-local`/`runly-backup-external`) via
`restic`. En modo `local` requiere `RUNLY_SUPABASE_MODE=selfhosted` (el
volumen de Storage que monta no existe en modo `cli-dev`).

```bash
BACKUP_MODE=disabled
BACKUP_SCHEDULE_CRON=0 3 * * *
BACKUP_RETENTION_DAYS=14
BACKUP_S3_ENDPOINT=
BACKUP_S3_BUCKET=
BACKUP_S3_REGION=us-east-1
BACKUP_S3_ACCESS_KEY_ID=
BACKUP_S3_SECRET_ACCESS_KEY=
RESTIC_PASSWORD=
BACKUP_STORAGE_S3_ENDPOINT=
BACKUP_STORAGE_S3_ACCESS_KEY_ID=
BACKUP_STORAGE_S3_SECRET_ACCESS_KEY=
```

| Modo | Comportamiento |
|------|----------------|
| `enabled` | Instala y ejecuta `runly-backup-*`; respalda cada noche y poda snapshots mas viejos que `BACKUP_RETENTION_DAYS`. |
| `disabled` (default) | No se instala ningun contenedor de backup — ninguna instalacion existente se ve afectada al actualizar. |

`RESTIC_PASSWORD` se **autogenera una sola vez** y nunca se regenera —
guardala fuera de esta VPS de inmediato (gestor de contrasenas). Perderla
vuelve irrecuperables todos los backups remotos ya subidos: restic no puede
recuperar snapshots cifrados sin ella.

`BACKUP_STORAGE_S3_*` solo aplica a modo `external`: modo `local` respalda
Storage montando el volumen `supabase-storage-data` directamente, sin
necesitar estas credenciales.

### Activar en una instalacion ya existente

1. Edita `.env.local`/`.env.external` a mano: agrega `BACKUP_MODE=enabled` y
   las credenciales `BACKUP_S3_*` de tu proveedor. El script de actualizacion
   nunca edita el archivo de entorno por si solo — este paso es siempre
   manual.
2. Ejecuta `pnpm runly:update:local` (o `pnpm runly:update:external`). El
   script genera `RESTIC_PASSWORD` la primera vez, descarga la imagen de
   `runly-backup`, y la agrega al `docker compose up` sin reiniciar los
   servicios que no cambiaron.

### Verificar que los backups funcionan

`docker compose` por si solo no conoce el volumen `supabase-storage-data`
(modo `local`) — esta declarado en `supabase/docker-compose.supabase.yml`, un
archivo distinto que el instalador siempre pasa junto con los demas. Un
`docker compose --profile ...` sin esos mismos `-f` falla con
`refers to undefined volume supabase-storage-data: invalid compose project`.
Usa los mismos archivos que usa el instalador (agrega `docker-compose.linux.yml`
solo si existe en tu instalacion, que es el caso en Linux):

```bash
# modo local
docker compose -f docker-compose.yml -f docker-compose.linux.yml -f supabase/docker-compose.supabase.yml \
  --profile backup-local run --rm runly-backup-local ./verify-backup.sh

# modo external
docker compose -f docker-compose.yml -f docker-compose.linux.yml \
  --profile backup-external run --rm runly-backup-external ./verify-backup.sh
```

### Desactivar

Poner `BACKUP_MODE=disabled` y volver a correr el instalador detiene y
elimina el contenedor de backup automaticamente. Los backups remotos ya
subidos al bucket **no** se borran al desactivar — quedan disponibles para
un restore o una reactivacion futura.

---

## Multiples instancias de Runly en el mismo host

Cada carpeta de instalador (copia de `infra/installer`) es **una instancia**
independiente: su propio `docker-compose.yml`, `.env.local`/`.env.external`,
`custom-modules/`, y (en modo `local`) su propio `.supabase-local/`.

En la primera ejecucion, `setup-local.mjs`/`setup-external.mjs` generan y
persisten `RUNLY_INSTANCE_ID` en el archivo `.env.*` — un identificador
aleatorio estable que nunca se regenera en ejecuciones posteriores. A partir
de el se derivan:

- `RUNLY_COMPOSE_PROJECT_NAME` — nombre de proyecto de Docker Compose (aisla
  la red por defecto y todos los volumenes con nombre, que Compose prefija
  con el nombre del proyecto).
- `RUNLY_CONTAINER_PREFIX` — prefijo de `container_name` para cada servicio
  (los nombres de contenedor son literales y Compose no los aisla por si
  solo).
- En modo `local` con `RUNLY_SUPABASE_MODE=selfhosted`, los servicios
  `supabase-*` viven en el mismo proyecto Compose (mismo `RUNLY_COMPOSE_PROJECT_NAME`),
  asi que heredan el mismo aislamiento de red/volumenes; sus puertos propios
  (`RUNLY_SUPABASE_KONG_HOST_PORT`, `RUNLY_SUPABASE_STUDIO_HOST_PORT`) se
  eligen automaticamente la primera vez, evitando colisiones con otra
  instancia en el mismo host.
- En modo `local` con `RUNLY_SUPABASE_MODE=cli-dev`, el `project_id` de
  Supabase CLI en `.supabase-local/supabase/config.toml` (evita que dos
  instancias locales colisionen en los contenedores/volumenes que administra
  Supabase CLI) — pero sus puertos fijos (`54321-54329`) **no** se derivan de
  `RUNLY_INSTANCE_ID`, asi que dos instancias `cli-dev` en el mismo host si
  pueden colisionar entre si (una razon mas para preferir `selfhosted`).

Una instalacion **ya existente** (archivo `.env.*` presente sin
`RUNLY_INSTANCE_ID`) conserva el nombre de proyecto/prefijo heredado
(`runlyerp` / `runly-*`) al actualizar el instalador — nunca se renombra
automaticamente, para no huerfanar contenedores, redes o volumenes ya en uso.

Para instalar una **segunda instancia** en el mismo host: copia el
instalador a otra carpeta y ejecuta el setup normalmente — la identidad se
genera sola y ya queda aislada del resto. Los puertos publicados tambien son
configurables por instancia (ver `RUNLY_API_HOST_PORT`, `RUNLY_WEB_HOST_PORT`,
`RUNLY_COLLABORA_HOST_PORT`, `RUNLY_PUBLIC_BIND_ADDR`, y las variables
`LIVEKIT_*_PORT` en `.env.local.example`/`.env.external.example`) por si el
puerto por defecto ya esta en uso en ese host.

**Limitacion conocida — LiveKit embebido en Linux:** por requisitos de UDP,
LiveKit corre con `network_mode: host` en Linux (ver
`docker-compose.linux.yml`), lo que evita por completo el aislamiento de
proyecto de Compose para esos contenedores. Una segunda instancia con
LiveKit embebido en el mismo host Linux debe usar puertos distintos
(`LIVEKIT_HTTP_HOST_PORT`, `LIVEKIT_RTC_TCP_PORT`, `LIVEKIT_RTC_UDP_PORT`,
`LIVEKIT_REDIS_PORT`) explicitamente. El TLS gestionado de Caddy
(`LIVEKIT_TLS_MODE=managed`) usa los puertos 80/443 estandar de ACME y no es
practico remapear — para una segunda instancia con dominio propio, usa
`LIVEKIT_TLS_MODE=external` con un proxy inverso compartido delante.

**Cubierto desde esta version:** Supabase self-hosted vía Docker Compose
(`RUNLY_SUPABASE_MODE=selfhosted`) como alternativa de produccion a la
Supabase CLI en modo `local` — ver la seccion de arriba.

**Runly Games (juego en linea):** el socket `/api/games/ws` necesita Upgrade en
el proxy del host. El instalador no edita tu `server { }`: es dueño de un solo
archivo, `/etc/nginx/snippets/runly-games-ws-<prefijo>.conf`, que tu sitio
incluye. Al terminar cada instalacion o actualizacion imprime una linea de
diagnostico (solo lectura).

| Accion | Comando |
|--------|---------|
| Ver la configuracion efectiva | `node ./games-proxy.mjs status` |
| Imprimir el bloque para un proxy propio | `node ./games-proxy.mjs snippet` |
| Escribir el snippet (`nginx -t`, recarga, restaura si falla) | `sudo node ./games-proxy.mjs install` |
| Probar el upgrade de punta a punta | `node ./games-proxy.mjs probe` |
| Quitar el snippet (sin includes activos) | `sudo node ./games-proxy.mjs remove` |

Para desactivar el juego en linea no hace falta tocar el proxy:
`RUNLY_GAMES_REALTIME=off` en `.env.<modo>` y actualizar. El modo individual
sigue funcionando. Mantén una sola replica de la API mientras el juego en linea
este activo.

**No cubierto por esta version del instalador:** generacion automatica de
configuracion para Nginx/Caddy/Traefik existentes (el administrador sigue
configurando su propio proxy hacia `RUNLY_API_HOST_PORT` / `RUNLY_WEB_HOST_PORT`
/ `RUNLY_SUPABASE_KONG_HOST_PORT`, igual que hoy). Los puertos de Kong/Studio
de Supabase se escanean y asignan automaticamente **una sola vez** por
instancia nueva (ver `lib/supabase-selfhosted-config.mjs`); los puertos de
Runly/LiveKit/Collabora siguen sin escaneo automatico — el instalador valida
y usa los que le indiques, pero no escanea el host por ti para esos.

---

## Iniciar / detener / resetear

Los scripts de stop ejecutan `docker image prune -f` automaticamente al terminar
para eliminar layers huerfanos sin tocar imagenes de otros proyectos en el mismo host.

### Local

| Accion | Comando |
|--------|---------|
| Primera instalacion o tras reset | `node ./setup-local.mjs` (o `./setup-local.sh`) |
| Actualizar todo (instalador + app) | `bash ./update-local.sh` |
| Detener (conserva datos) | `node ./stop-local.mjs` (o `./stop-local.sh`) |
| Reiniciar sin reinstalar (`selfhosted`) | `docker compose -f docker-compose.yml -f supabase/docker-compose.supabase.yml --profile local --profile livekit --profile livekit-tls up -d` |
| Reiniciar sin reinstalar (`cli-dev`) | `docker compose --profile local --profile livekit --profile livekit-tls up -d` |
| Reset total (borra todo) | `node ./stop-local.mjs --reset` |

### External / Produccion

| Accion | Comando |
|--------|---------|
| Primera instalacion | `node ./setup-external.mjs` (o `./setup-external.sh`) |
| Actualizar solo la app (imagenes + migraciones) | `./setup-external.sh` (pull + prune + recreate automatico) |
| Actualizar todo (instalador + app) | `bash ./update-external.sh` |
| Detener (conserva datos) | `node ./stop-external.mjs` (o `./stop-external.sh`) |
| Reiniciar rapido | `node ./setup-external.mjs --skip-pull --skip-migrate --up-only` |
| Reset (borra .env.external) | `node ./stop-external.mjs --reset` |

---

## Custom modules

Carpeta host: `custom-modules/`
Ruta en API/worker: `/app/modules/custom`

### Instalación aislada del código de módulos (opcional, solo Linux)

Con `RUNLY_MODULE_CODE_ISOLATION=installer` en `.env.local` / `.env.external`, el setup añade
`docker-compose.module-isolation.yml`:

- `custom-modules/` pasa a ser el árbol **activo**: dueño uid 10002, escrito solo por el servicio
  `runly-module-installer`, montado de solo lectura en el API y el worker. Ni sus procesos ni el código de
  los módulos pueden modificarlo, cambiarle permisos o dueño.
- `custom-modules-work/` es el árbol de trabajo del API (uid 10001). El API sigue publicando, actualizando y
  restaurando ahí; el instalador copia solo bytes cuyo hash la base registró como confiables a
  `.artifacts/<módulo>/<hash>` (inmutable) y cambia el enlace `<módulo>` de forma atómica.
- Al arrancar, el instalador adopta los directorios existentes como artefactos; el código que no estaba
  aprobado sigue en cuarentena hasta aprobarlo o republicarlo.
- Para volver al modo anterior: quitar la variable y ejecutar el setup; el código activo sigue en
  `custom-modules/` (enlaces a `.artifacts/`).

Diseño y verificación: `docs/superpowers/specs/2026-12-02-module-code-install-isolation-design.md` y
`node scripts/verify-module-isolation.mjs --image <imagen api>`.

### Workflow basico

```bash
# Obtener token de sesion primero desde la UI o via API

# Sincronizar manifests y blueprints
curl -X POST http://localhost:4010/modules/sync \
  -H "Authorization: Bearer $RUNLY_TOKEN"

# Instalar un modulo desde el catalogo
curl -X POST http://localhost:4010/modules/custom.mymodule/install \
  -H "Authorization: Bearer $RUNLY_TOKEN"
```

### Validacion rapida en la UI

Para validar que RME3 quedo bien actualizado en un workspace installer-mode:

1. Ejecuta `node .\setup-local.mjs` (o `node ./setup-external.mjs` en external mode).
2. Abre `http://localhost:5173`.
3. En la app, entra a Modulos y usa `Sincronizar modulos`.
4. Instala tu modulo custom desde el catalogo.
5. Si el modulo usa una vista `CUSTOM`, abre su ruta y confirma que no aparece `Componente de modulo no disponible`.
6. Si falla un import, revisa primero `custom-modules/_runly-devkit/troubleshooting.md` y `capabilities.runtime.json`.

### Componentes React en modulos (dynamic bundle)

Los modulos pueden incluir componentes React compilados en el momento de instalacion.
No se requiere reconstruir la imagen web cuando solo cambias archivos dentro de
`custom-modules/<moduleKey>/`.

Estructura:

```
custom-modules/
  custom.mymodule/
    components/
      index.js          <- entrada del bundle, exporta register()
      MyScreen.jsx
    views/
      my-screen.custom.js
    api/
      index.js
    module.manifest.js
```

Contrato de `components/index.js`:

```js
export async function register(registry) {
  if (typeof window === 'undefined') return
  const { default: MyScreen } = await import('./MyScreen.jsx')
  registry.register('custom.mymodule:MyScreen', MyScreen)
}
```

Reglas importantes:

- Usa el runtime JSX automatico normal del proyecto. No agregues
  `/** @jsxRuntime classic */`, `/** @jsx createElement */` ni
  `import { createElement } from 'react'` en componentes del modulo.
- Si cambias solo `custom-modules/<moduleKey>/components/*`, basta con sincronizar o
  reinstalar el modulo para regenerar el bundle.
- Si cambias el runtime compartido del host en `apps/desktop`
  (por ejemplo `src/shims/*`, importmap, externals) debes publicar una nueva imagen
  `web` y recrear `runly-web-local`.
- Si cambias CORS o autenticacion cross-origin en `apps/api`, debes publicar una nueva
  imagen `api` y recrear `runly-api-local`.

Forzar recompilacion del bundle tras editar componentes:

```bash
curl -X POST http://localhost:4010/modules/custom.mymodule/sync \
  -H "Authorization: Bearer $RUNLY_TOKEN"

# Verificar
curl http://localhost:4010/modules/custom.mymodule/bundle.js
```

### Troubleshooting rapido

- `The requested module 'react/jsx-runtime' does not provide an export named 'jsx'`
  - La imagen `web` publicada no trae el shim/runtime correcto.
  - Solucion: publicar nueva imagen `web`, hacer `docker compose pull runly-web-local`
    y recrear el contenedor.
- `Cannot read properties of null (reading 'useContext')`
  - El host esta resolviendo externals por rutas inconsistentes y termina cargando
    dos copias de React/React Query.
  - Solucion: publicar nueva imagen `web` con importmap/shims alineados al mismo
    base path del host y limpiar datos del sitio en el navegador.
- `blocked by CORS policy` con `credentials mode is 'include'`
  - La API responde sin `Access-Control-Allow-Credentials: true`.
  - Solucion: publicar nueva imagen `api`, hacer `docker compose pull runly-api-local`
    y recrear el contenedor.

Empieza aqui:
- `custom-modules/_runly-devkit/README.md`
- `custom-modules/_runly-devkit/docs/ai-context/rme3-modules.md`
- `custom-modules/_runly-devkit/docs/ai-context/rme3-runtime-capabilities.md`
- `custom-modules/_runly-devkit/capabilities.runtime.json`

---

## Publicar una nueva version

Desde la raiz del repositorio (requiere `docker login` y Docker Buildx):

```bash
# Publicar solo las imagenes que cambiaron desde su ultimo release (linux/amd64)
pnpm docker:release

# Ver que imagenes se publicarian y por que, sin construir nada
pnpm docker:release:check

# Publicar todas las imagenes aunque no hayan cambiado
pnpm docker:release:all

# Publicar todas para linux/amd64 + linux/arm64 (servidores ARM; lento, usa emulacion QEMU)
pnpm docker:release:arm64

# Publicar solo la imagen que cambio
pnpm docker:release:api
pnpm docker:release:worker
pnpm docker:release:web

# Build local sin push (para pruebas en tu maquina)
pnpm docker:build
pnpm docker:build --api
```

Los Dockerfiles usan multi-stage build: el stage `builder` hace el install completo
y genera el cliente Prisma; el stage `runner` solo instala dependencias de produccion
(`--prod`), lo que reduce el tamano final de las imagenes.

Despues de un build local (`pnpm docker:build`), el script elimina automaticamente
los layers huerfanos del build anterior con `docker image prune -f`.

Si el cambio solo afecta al runtime web compartido, publica solo `web`. Si el cambio
solo afecta CORS/autenticacion/rutas del API, publica solo `api`. No hace falta subir
`worker` para fixes exclusivos del frontend del modulo.

Forzar tags personalizados en setup:

```bash
export ATLAS_API_IMAGE=raulbellosom/runlyerp:api-latest
export ATLAS_WORKER_IMAGE=raulbellosom/runlyerp:worker-latest
export ATLAS_WEB_EXTERNAL_IMAGE=raulbellosom/runlyerp:web-latest
node ./setup-external.mjs --skip-pull
```
## Editor Office opcional (Collabora CODE)

### Actualizar una copia antigua del bootstrap

Ejecutar `bash ./bootstrap-external.sh` usa el archivo que ya existe en el VPS.
Las versiones antiguas no se actualizaban a sí mismas y podían omitir librerías
nuevas aunque el código ya estuviera publicado en `main`. Para renovar esa copia
una vez, desde la carpeta del instalador:

```bash
curl -fsSLo bootstrap-external.sh.next https://raw.githubusercontent.com/Runly-MX/runly-erp/main/infra/installer/bootstrap-external.sh && bash -n bootstrap-external.sh.next && mv bootstrap-external.sh.next bootstrap-external.sh
bash ./bootstrap-external.sh
```

Los wrappers de actualización external/local refrescan el bootstrap desde una
revisión fijada. El bootstrap verifica el downloader y este descarga el manifiesto
de esa misma revisión, comprueba todos los hashes y aplica el lote con journal.
Si falla la descarga o la integridad, conserva los archivos en uso. Conserva
entornos y `.secrets/`. Una copia anterior a la capacidad de refrescar el
bootstrap necesita la renovación manual anterior para adoptar este flujo.

El bootstrap descarga los scripts y Compose. El setup (`npm run runly:external`)
descarga las imágenes/Dev Kit y ejecuta la instalación. Para preparar únicamente
las variables y carpeta de Firebase después del bootstrap:

```bash
node lib/firebase-config.mjs .env.external
```

Ese comando no reinicia Runly ni genera la clave privada: el archivo Firebase
`service-account.json` debe provisionarse por separado.

Si un instalador anterior acumuló comentarios `# Optional Office` en el entorno,
la versión corregida los consolida automáticamente al configurar Office. Después
de publicar y descargar la corrección, también puedes reparar solo ese archivo,
sin iniciar servicios ni ejecutar migraciones:

```bash
node --input-type=module -e 'import { configureOffice } from "./lib/office-config.mjs"; await configureOffice({ envFile: ".env.external", environment: {} });'
```

Conserva los valores existentes de Office (incluida su clave) y las variables de
Firebase. Los comentarios personalizados se conservan; solo se retiran los
encabezados generados duplicados y se vuelve a escribir un único bloque Office.

Office viene desactivado. Para habilitarlo en el VPS, primero publica las nuevas
imagenes de Runly y los archivos del instalador. Desde la **carpeta existente del
instalador**, refresca los scripts y Compose con el bootstrap actualizado:

```bash
curl -fsSLo bootstrap-external.sh https://raw.githubusercontent.com/Runly-MX/runly-erp/main/infra/installer/bootstrap-external.sh
bash ./bootstrap-external.sh
```

Conserva `.env.external` y `custom-modules/`; actualiza los archivos distribuidos
solo si coinciden con una versión conocida o con el estado instalado. Si hay
personalizaciones, se detiene y las conserva; usa overrides para configuración
Compose. El comando `npm run runly:external` descarga imagenes y Dev Kit,
pero **no actualiza sus propios scripts ni Compose**.

Configura el DNS y proxy HTTPS/WebSocket de Office, y edita estas variables en
`.env.external` (sustituye los dominios por los reales):

```dotenv
RUNLY_OFFICE_ENABLED=true
COLLABORA_PUBLIC_URL=https://office.tudominio.com
RUNLY_OFFICE_HOST_ORIGIN=https://erp.tudominio.com
COLLABORA_INTERNAL_URL=http://collabora:9980
RUNLY_WOPI_URL=http://api:4010
```

Ejecuta `npm run runly:external`. La primera vez descarga la imagen fijada
`collabora/code:26.04.2.4.1`, crea el servicio `collabora` y genera/persiste la clave
WOPI. Requiere las nuevas imagenes de API y web y la migracion Office; no uses
`runly:external:quick` para esta primera activacion. El instalador no crea el DNS
ni configura el proxy/certificado de Office. El puerto 9980 escucha en loopback
para el proxy del host. Office no depende de LiveKit.

En actualizaciones posteriores usa el mismo comando, carpeta y proyecto Compose
(`runlyerp`). Hay **un editor compartido**, no un contenedor por archivo o usuario.
Collabora se conserva si no cambia su imagen/configuracion; Runly y los servicios
Calls integrados mantienen su recreacion habitual, reemplazando los contenedores
anteriores. Las tareas temporales de migracion/seed se eliminan con `--rm`.
Las imagenes antiguas pueden seguir ocupando disco aunque no haya contenedores
duplicados. Guarda y cierra los documentos antes de desplegar: la API se reinicia.

Para desarrollo local, configura `.env.local` y ejecuta `npm run runly:local`.
Para desactivar Office, cambia el indicador a `false` y ejecuta el setup; detiene
el editor y conserva los documentos y su clave para futuras activaciones.

Consulta la [guia completa de despliegue, actualizaciones, proxy y recuperacion](../../docs/deployment/office-collabora.md).

### Studio Realtime en bases existentes

En modo `selfhosted`, el setup prepara el rol y los permisos de Studio con
`supabase_admin` antes de ejecutar Prisma. Esta fase también se ejecuta cuando
el volumen de PostgreSQL ya existe; los scripts de inicialización del volumen
solo cubren bases nuevas. El bootstrap descarga el SQL y sus helpers. Si Docker
había creado un directorio vacío en lugar del SQL ausente, lo reemplaza por el
archivo; se detiene si el directorio contiene archivos.

Para diagnosticar un P3009 anterior sin modificar la base, desde la carpeta
del instalador actualizado:

```bash
node recover-studio-realtime.mjs
```

La recuperación y sus comprobaciones se describen en
[Studio: recuperación de migración](../../docs/deployment/STUDIO_REALTIME_MIGRATION_RECOVERY.md).

En modo `external`, el setup también verifica y prepara los permisos antes de
Prisma mediante la conexión `DIRECT_URL` (o `DATABASE_URL`). Si esa cuenta ya
tiene los permisos necesarios, no requiere configuración adicional. Si no los
tiene, se detiene antes de crear un intento fallido de migración e indica la
preparación que falta. Puede utilizar una conexión del propietario en
`.secrets/studio-admin.env`, exclusivamente durante la preparación; no se añade
a API ni worker. Esto no permite eludir las restricciones de Supabase alojado:
si el proveedor no permite otorgar esos privilegios, hace falta su intervención
o un diseño de transporte distinto para Studio.

# Bases compartidas y actualizaciones sin inicialización

La API aplica migraciones y seed al arrancar por defecto. `--skip-migrate` del
instalador external omite su paso one-shot, pero no basta para evitar esa
inicialización posterior. En imágenes que incluyen el soporte correspondiente,
`RUNLY_SKIP_DB_INIT=1` omite ambos pasos del entrypoint. El override opt-in
`docker-compose.no-db-init.yml` lo fija para API local y external; debe incluirse
explícitamente en todos los comandos Compose de esa actualización.

Este override no hace read-only a la aplicación ni a sus jobs. No usar los
wrappers de update sobre una base compartida sin revisar su inicialización,
backups y compatibilidad de ambos consumidores. Procedimiento completo:
[Runly Studio: despliegue de pruebas](../../docs/deployment/runly-studio-test-upgrade.md).


## Content Intelligence OCR opcional

Instalación nueva o existente: ejecuta el setup/bootstrap habitual con
`RUNLY_CONTENT_MODE=local`. Para una instalación local existente:

```bash
RUNLY_CONTENT_MODE=local ./update-local.sh
```

Para el modo externo: `RUNLY_CONTENT_MODE=local ./update-external.sh`.
El Installer descarga la imagen oficial `content-worker-latest`, añade el overlay
al proyecto existente y genera un token aleatorio de 48 bytes. El token se guarda
únicamente en los archivos privados `.env.local`/`.env.external` y `.env`, con modo
0600 en Linux. No hace falta copiar secretos ni descargar el monorepo. La imagen
puede fijarse mediante `RUNLY_CONTENT_WORKER_IMAGE=...@sha256:...`, igual que las
imágenes del ERP; conserva también esa selección en el archivo privado si deseas
mantener el pin. El Installer registra los IDs verificados en
`.runly-installer/images.json` antes de migrar. No publiques esos archivos privados.

Se conservan el modo OCR, token, imagen y límites en las siguientes actualizaciones.
Valores iniciales: 1 CPU, 1 GiB RAM, HEIC encendido (`RUNLY_CONTENT_HEIC=off` lo apaga y se conserva), red interna exclusiva con la API,
sin puertos publicados, sin acceso directo a DB/Storage ni salida a Internet.
El worker conserva su gobernador de recursos y ejecuta un trabajo a la vez.

Instalar no activa el procesamiento. En **Configuración → Archivos y OCR**
(`/app/m/runly.core/settings/ocr`), activa **Permitir OCR en la instancia** con el
alcance **Instancia** y después **Activar OCR en esta empresa** con el alcance
**Esta empresa**. El interruptor
guarda el cambio inmediatamente. Se selecciona SMART, calidad equilibrada,
español e inglés y concurrencia uno. Para detenerlo apaga el interruptor; los resultados
existentes siguen disponibles si la búsqueda continúa habilitada. La pantalla
muestra instalación configurada, conexión, estado operativo, pausas e incidencias.
El primer heartbeat puede tardar unos segundos; la pantalla actualiza cada 15 s.

El histórico nunca se inicia automáticamente: autorízalo en ambas políticas y usa
**Iniciar histórico** en Empresa. En **Archivos**, selecciona **Texto OCR** o
**Contenido del archivo** al buscar.

Mitigación persistente P-1 en Supabase administrado: Storage tiene
`ENABLE_IMAGE_TRANSFORMATION=false`, Runly firma originales
(`SUPABASE_IMAGE_TRANSFORMS=off`), el actualizador detiene el imgproxy antiguo y
su servicio queda en un perfil inactivo sin red. No se actualiza ni se certifica
el decoder antiguo. Las listas cargan imágenes originales, con mayor transferencia.
Una infraestructura Supabase externa no es modificada por el Installer.

## Clave de firma offline (dispositivos locales)

La API firma las concesiones de dispositivo (Runly Local Runtime) con una clave Ed25519. En produccion
`RUNLY_OFFLINE_SIGNING_KEY` (PKCS8 en base64) debe provenir del almacen de secretos del host y no se
escribe en el repositorio, en logs ni en la base. Sin ella la API no emite concesiones nuevas y el resto
del ERP no se ve afectado. `RUNLY_OFFLINE_SIGNING_KEY_RETIRING` solo se usa durante una rotacion.
`RUNLY_OFFLINE_ALLOW_DB_KEY=true` es exclusivo de laboratorio. Detalle: `docs/RUNLY_OFFLINE_F01D_NATIVE_RUNTIME.md`.
