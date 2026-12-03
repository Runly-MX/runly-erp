# Runly Home 2.0 — H0: línea base de rendimiento del Home

Fecha: 2026-12-02. Código medido: `00ac4ff4c` (main). Sin cambios funcionales.
Arnés: `docs/audits/home2/scripts/home-measure.mjs` (derivado de
`docs/audits/perf-f3/scripts/measure.mjs`). Clasificación: **APTO** como línea
base para comparar H1, con las limitaciones de la sección 2.

## 1. De dónde salen los "34 s"

| Pregunta | Respuesta |
| --- | --- |
| Informe | `docs/audits/RUNLY_PERFORMANCE_F3_BASELINE.md` §1.3 (F3.0, 2026-11-23, código `0ff88dc90`) |
| Dispositivo | Ninguno físico. Chromium (Playwright) con viewport 390x844, DPR 2, touch |
| CPU y red | Perfil `mid`: CPU x4, 1.6 Mbps, 150 ms de latencia. Aproximación de laboratorio |
| Arranque | "Sesión existente": contexto nuevo con la sesión guardada y caché HTTP **fría** |
| "Mostrar contenido" | LCP (Largest Contentful Paint) de `/app/`, que acaba en el Home |
| Home vs. plataforma | F3.0 no lo separaba |
| ¿Sigue vigente? | **No.** F3.1 (imágenes, compresión) y F3.2 (shell en lazy, `sideEffects` en `@runly/ui`) se aplicaron después. Hoy, mismo perfil: **LCP 24.2 s** y Home visible a 23.7 s |

## 2. Método

- Build de producción (`apps/desktop/scripts/build-web.mjs`, `VITE_BASE_PATH=/app/`)
  en un directorio temporal. Servido con `perf-f3/scripts/serve.mjs` (réplica de
  nginx: gzip nivel 6, `assets/` inmutables, **HTTP/1.1**), con proxy al API de
  desarrollo ya en marcha (no se arrancó ni se detuvo ningún servidor del usuario).
- API de desarrollo contra la **base de datos remota** (~84 ms por consulta).
  **Los tiempos de API no representan producción.**
- Escenario por corrida: contexto nuevo con sesión existente (una sola UI login
  previa), caché HTTP fría, navegación a `/app/`. Empresa de pruebas E2E.
- "Home visible": aparece el saludo (`main h1`). "Home utilizable": además está el
  campo de búsqueda y no queda ningún skeleton en `main`.
- INP no es medible sin interacción real; se reporta la mayor duración de evento
  observada (`inpLab`), que fue 0 porque no hubo interacción.
- Perfiles `desktop` (1440x900, sin throttling) y `mid`. n=3 por perfil, mediana
  (mín..máx). Diferencias < 15 % se consideran ruido.

## 3. Resultados

| Métrica | desktop | mid |
| --- | --- | --- |
| Home visible | 4 926 ms (4 512..5 463) | 23 684 ms (23 598..24 270) |
| Home utilizable | 4 942 ms (4 527..5 476) | 23 723 ms (23 647..24 306) |
| FCP | 144 ms | 500 ms |
| LCP | 5 008 ms (5 000..5 724) | 24 208 ms (23 884..24 404) |
| CLS | 0.128 | 0.251 |
| TBT | 2 ms | 802 ms (694..817) |
| Long tasks (n / máx.) | 1 / 52 ms | 6 / 368 ms |
| Solicitudes totales | 551 | 549 |
| Archivos JS / KB transferidos | 496 / 1 661 KB | 496 / 1 661 KB |
| Total transferido | 2 557 KB | 2 206 KB |
| Llamadas a la API / KB | 29 / 262 KB | 29 / 262 KB |
| Duplicadas | `/instance/status` x2, `/user/me` x2, `/help/resolve` x2 | igual |
| WebSockets (Realtime) | 1 | 1 |
| Heap JS tras GC | 17.2 MB | 17.3 MB |
| Nodos DOM / listeners | 1 813 / 477 | 1 813 / 492 |
| Script / tareas del hilo principal | 0.26 s / 0.70 s | 1.56 s / 5.88 s |
| Errores de página | 0 | 0 |

### 3.1 Cascada (desktop, ms desde la primera solicitud, inicio + duración)

```
   0  GET /instance/status          +549
1007  GET /user/me                  +752   (sin empresa: 0.7 KB)
2095  GET /memberships/me           +1158
3253  GET /user/me                  +~480  (con empresa y permisos: 8.9 KB)
3744  GET /runtime/modules          +1180  (+ 15 llamadas del shell en paralelo)
~4900 Home visible
5186  GET /profile/me/preferences/home.widgets  +517
5187  GET /home-widgets             +1010
7771  GET /sync/pull                +877   (diferido 4 s, 199 KB)
```

En `mid` la cascada es la misma, pero hay un hueco de **13.2 s** entre el fin de
la primera `/user/me` (6.9 s) y el inicio de `/memberships/me` (20.1 s): es la
descarga y ejecución del shell autenticado (496 archivos JS, 1.66 MB) a 1.6 Mbps
por HTTP/1.1.

## 4. Qué parte es del Home y qué parte del arranque

| Parte | desktop | mid | Peso |
| --- | --- | --- | --- |
| Arranque general (shell JS + cadena `instance/status` -> `user/me` -> `memberships/me` -> `user/me` -> `runtime/modules`) | ~4.9 s | ~23.6 s | **≈ 99 %** |
| Chunk de `HomeScreen` | 29 KB raw / 8.9 KB gzip | igual | < 1 % del JS |
| Llamadas propias del Home (`home.widgets`, `/home-widgets`, `/automation-approvals/mine`) | después de pintar | después de pintar | No bloquean el saludo |
| CLS | 0.128 | 0.251 | **Del Home**: los widgets aparecen ~1 s después, encima del catálogo, y lo empujan hacia abajo |

Conclusión: **el Home no es el cuello de botella del tiempo de arranque**. Lo que
sí le pertenece es el salto de diseño (CLS) cuando llegan los widgets.

## 5. Problemas del arranque (fuera del alcance de H1)

1. **Cadena serial de 5 viajes antes de pintar.** La segunda `/user/me` no es un
   duplicado accidental: `AuthProvider` pide el perfil sin empresa y después lo
   vuelve a pedir con la empresa activa para traer los permisos
   (`profileCompanyId`). Quitarla exige rediseñar el arranque (por ejemplo, que
   `/memberships/me` devuelva el perfil con los permisos de la empresa elegida).
   **No es una corrección pequeña.** Se propone como fase de plataforma aparte.
2. **496 archivos JS en el camino del shell.** Por HTTP/1.1 (6 conexiones) y
   150 ms de latencia, el número de archivos pesa tanto como los bytes. No se
   encontró `http2` en `infra/nginx/`; si la terminación TLS de producción usa
   HTTP/2 el efecto es menor. **No verificado.**
3. `/help/resolve` x2 (rutas `/` y `/home` por la redirección del índice) y
   `/instance/status` x2: menores, documentados en F3.1/F3.4.

Ninguno bloquea H1: el Home nuevo no depende de ellos ni los empeora si respeta
el presupuesto de la sección 6.

## 6. Presupuesto para H1

| Métrica | Límite |
| --- | --- |
| Llamadas a la API en el arranque | <= 29, ninguna nueva antes de pintar |
| JS transferido | <= 1 661 KB + 15 KB |
| Home visible / LCP | Sin regresión > 15 % |
| CLS | Mejorar: objetivo <= 0.1 en ambos perfiles |
| TBT `mid` | Sin regresión > 15 % |
| WebSockets | 1 |

## 7. No verificado

Dispositivos físicos, Safari/WebKit, HTTP/2 real, latencia con la base de datos
co-ubicada de producción, INP con interacción real, uso prolongado de memoria.

## 8. Reproducir

```bash
MSYS_NO_PATHCONV=1 VITE_BASE_PATH=/app/ node apps/desktop/scripts/build-web.mjs --outDir <tmp>/dist --emptyOutDir
PERF_IMMUTABLE=1 node docs/audits/perf-f3/scripts/serve.mjs <tmp>/dist 4183 4010 1
PERF_BASE=http://localhost:4183 PERF_COMPANY_ID=<empresa de pruebas> PERF_OUT=<tmp>/res \
  node --env-file=.env docs/audits/home2/scripts/home-measure.mjs desktop 3 h0
```
