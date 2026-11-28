# Content Intelligence V1: informe de certificación (etapa 5)

Candidato: `f5cf7f228704c1ed0d7d7bb9f4900ae87173f5ba` (HEAD al iniciar; cambios de etapa 5 en el commit que sigue a este SHA, ver §22).
Entorno: laboratorio aislado en una laptop Windows (16 hilos, 31.6 GB), Docker con 4 CPU / 4.8 GB compartido con la pila de otro proyecto (inactiva).
Esto **no** es un host dedicado: ver §5. Evidencia en `docs/audits/content-intelligence-stage5/`.

## Clasificaciones independientes

| Eje | Estado | Por qué |
|---|---|---|
| Funcional | Completo en laboratorio | Sin cambios de alcance. 5 flujos encadenados del driver, aislamiento 32/32, Standard evaluado |
| Seguridad | Evaluada para las capacidades habilitadas por defecto; no cerrada | PostgREST/RLS, aislamiento con identidades reales, HEIC apagado y topología de red verificados. Quedan escenarios sin ejecutar (§4) y una ventana de plataforma |
| Certificación | **No certificado** | No se ejecutaron rendimiento por perfil, Resource Governor bajo presión, histórico grande, soak, instalación/actualización/reversión con dos versiones ni Extended |
| Operativo | **Apto para pruebas aisladas** (sin cambio). No se declara APTO PARA STAGING | Faltan tres condiciones concretas del §N: regresión completa del ERP (`run-gates release` y suite), ensayo de actualización con dos versiones publicadas, y los escenarios de seguridad de §4 |

No se clasifica nada como APTO PARA PRODUCCIÓN. La autorización de despliegue es del propietario.

## 1. SHA y estado de Git

HEAD `f5cf7f228`. Árbol limpio al iniciar. Commits de Content Intelligence: `995c4713c`, `59ece41bc`, `be480a22e`, `1acf59de2`; los commits `263ae081a`, `eac4cb53e`, `81e6d0056`, `f5cf7f228` son de otras sesiones (rehearsal/RC1) y no se tocaron.
Identidad del candidato en el laboratorio:

- Worker: imagen `runly-content-stage4c:candidate` (`sha256:ee760a3b05a2…`, creada 00:00 -06 del 2026-11-27). Su `worker.py` tiene el mismo SHA-256 que el del árbol (`8e884758…`), por lo que la imagen contiene el código del candidato. Pillow 13.0.0, pillow-heif 1.9.0, Python 3.13 (musl). La imagen no se reconstruyó en esta etapa. `image-id.txt` de 4D (`1fd9d884…`) ya no existe localmente; el digest vigente es el anterior.
- API: contenedor `runly-content-stage2-api-1` sobre la imagen `runly-content-erp:stage2` con `apps/api/src` montado desde el árbol. **Defecto de laboratorio encontrado**: el contenedor llevaba corriendo desde antes de `be480a22e` (04:30 UTC frente a 06:00 UTC) y rechazaba el latido del worker con 400 porque desconocía el campo `heif`. Con ese estado, ninguna evidencia de 4D posterior a ese commit era del candidato. Se reinició el contenedor y todo lo de esta etapa corre sobre el código vigente.
- Frontend: servidor Vite de desarrollo en :5188 (código del árbol, no una compilación de producción). La accesibilidad se midió así; una compilación de producción no se auditó.
- Migraciones de la capacidad: `20270115000000` a `20270119000000` (5).
- SBOM: `docs/audits/content-intelligence-stage4d/worker-image.spdx.json`. Se redactaron las direcciones de correo de mantenedores de terceros porque la compuerta de privacidad del repositorio las rechazaba (único fallo de compuertas de la etapa; corregido, ver §6).

## 2. Matriz de certificación (§10 del RC) y resultado

| # | Escenario | Estado |
|---|---|---|
| 1 | A/B de rendimiento 2x4/4x8/8x16 | **No ejecutado** (bloqueado, §5) |
| 2 | Corpus Extended | **No ejecutado** (bloqueado) |
| 3 | Fotografías reales autorizadas | **No ejecutado**: no hay directorio autorizado. Todo resultado OCR es sintético |
| 4 | Histórico ≥ 50 000 | **No ejecutado** |
| 5 | Soak | **No ejecutado** |
| 6 | Reinicios encadenados | **Pasa** (5/5 en una sola ejecución) |
| 7 | Instalación nueva sin OCR / con worker | Parcial: el compose base no contiene worker de contenido; con el overlay exige token de 32+ caracteres. No se instaló una instancia nueva completa |
| 8 | Actualización | **No ejecutado** (requiere dos versiones publicadas) |
| 9 | Reversión | **No ejecutado** |
| 10 | Regresión del ERP | Parcial: compuertas rápidas en verde; no se corrió `run-gates release` ni la suite completa |
| 11 | HEIC | Apagado verificado (§8). Habilitar sigue prohibido |
| 12 | RLS directo en PostgREST | **Pasa** (18/18, §8) |

## 3. Pruebas ejecutadas

- Compuertas rápidas (`run-gates fast`): lint, privacidad, alcance por empresa, política de dependencias, UUID, propiedad del esquema, guardias de rendimiento, pruebas de contrato: todas en verde tras el arreglo de la SBOM.
- API (`node --test apps/api/src/services/content-intelligence/*.test.js` contra PostgreSQL de prueba): 20 pruebas, 19 pasan, 1 omitida (no investigada), 0 fallan. Nota de instrumento: pasar el directorio a `node --test` falla en Windows; la matriz del RC debe usar el patrón de archivos.
- Worker (unidad, dentro de la imagen, sin red): 32 pruebas, OK.
- `vertical-postgrest.mjs` (nuevo): 18/18.
- `vertical-isolation.mjs` sobre el candidato: 32/32 (dos empresas, ACL, invitaciones, reemplazo de versión, borrado/restauración, URL firmadas, cierre de sesión, purga concurrente, registros sin texto).
- Driver encadenado `worker-restart, postgres-restart, storage-interrupt, backfill-pause-resume, corpus-smoke` perfil 2x4: 5/5 en una ejecución.
- Corpus Smoke (19 archivos) y Standard (160 archivos) sintéticos.
- Auditoría de accesibilidad axe-core 4.10.2 más comprobaciones guionizadas: 24 pantallas (4 pantallas × 3 anchos × 2 temas).
- Verificación de HEIC apagado en la imagen (20 combinaciones MIME/extensión).
- Topología de red del worker (§8).

## 4. Pruebas omitidas del Bloque B (seguridad) y por qué

Cubiertas: 1 y 2 (PostgREST y RLS, §7), 7 (purga concurrente con derivados), 10 (URL vencida rechazada; una URL válida funciona 60 s, residual documentado) y 4 solo en el servidor (el token de actualización se revoca al salir; el de acceso vive hasta expirar).
**No ejecutadas**: 3 y 4 en el navegador (que una respuesta antigua no actualice la interfaz tras cambiar de empresa o cerrar sesión; solo se verificó el servidor), 5 (agotamiento controlado de tmpfs), 6 (Storage caído durante el borrado de derivados; solo se ejerció `storage-interrupt` durante procesamiento), 8 (revocación de permisos durante el procesamiento; se probó revocar después de indexar), 9 (sustitución de versión durante el reconocimiento; se probó sustitución tras terminar). Son los candidatos para la siguiente sesión.

Ventanas residuales (sin cambio): URL firmada 60 s; token de acceso hasta 3600 s. El segundo es política de autenticación de la plataforma, no de Content Intelligence: severidad media, exposición limitada a quien ya posee un token válido, mitigación necesaria (decisión de plataforma, no tomada aquí) = acortar el TTL del token o validar sesión en cada lectura de contenido.

## 5. Bloqueos de infraestructura (Grupo B)

El Docker del laboratorio tiene 4 CPU y 4.8 GB compartidos con la pila `runly-studio-e2e-*` de otro proyecto y con el resto de contenedores `runly-content-*`; el host dedicado de 8 vCPU / 16 GB del runbook no existe. Sin eso, los perfiles 4x8 y 8x16 no pueden simularse (el propio driver omite escenarios cuando falta memoria) y el 2x4 comparte host con cargas ajenas, lo que contaminaría una comparación A/B. No se cerraron contenedores de otros proyectos. Por eso no se ejecutaron los bloques F, G, I (más allá del descubrimiento SQL de 4A/4D), J, K (mediciones nuevas) ni L. No se declara certificado ningún escenario omitido.
El runbook (`CONTENT_INTELLIGENCE_CERTIFICATION_RUNBOOK.md`) ya contiene el procedimiento de preparación del host y los comandos de `run.mjs`; para el soak: `SOAK_MINUTES=120 node scripts/content-certification/run.mjs --only soak --profile 8x16` (corto) y `SOAK_MINUTES=1440` (24 h), con criterios del §10 fila 5.

## 6. Defectos encontrados y correcciones

| Hallazgo | Clase | Acción |
|---|---|---|
| SBOM de 4D contenía correos de mantenedores y rompía la compuerta de privacidad | Repositorio | Correos redactados (`email-omitted`), JSON válido, compuerta en verde |
| API del laboratorio con código anterior a `be480a22e` rechazaba el latido (400) y dejaba sin procesar a todo | Laboratorio / identidad | Contenedor reiniciado. **Recomendación**: que `lab.mjs` compare la hora de arranque del API con el último commit de `apps/api/src` y se niegue a correr |
| El worker de laboratorio llevaba `RUNLY_CONTENT_HEIC=on` en su env; el lab no ejercía la configuración por defecto | Laboratorio | Respaldo en `worker.env.heic-on` (fuera de Git); el lab queda con HEIC apagado |
| El worker del laboratorio corre en la red compartida: alcanza DB, Storage, Kong e Internet. **No** es la topología del producto | Laboratorio | Medido, §8. Las pruebas "worker sin red" de etapas previas deben leerse con esa salvedad |
| `aria-progressbar-name`: la barra de avance del histórico no tenía nombre accesible | Producto (CI) | Corregido: `aria-label="Avance de la indexación histórica"` en `ContentIntelligenceSettings.jsx`; reverificado, desaparece del informe axe |
| Pruebas de tema oscuro de esta etapa eran claras (el tema es un store persistido, no `prefers-color-scheme`) | Instrumento | Corregido en `a11y-audit.mjs` |
| El veredicto "passed" del escenario `corpus-*` del driver solo significa "evaluado", sin umbrales | Instrumento | Documentado; la calidad se juzga leyendo las tablas (§11) |
| Funciones `runly_content.*` (4) tienen EXECUTE para PUBLIC y son SECURITY INVOKER | Endurecimiento | No explotable hoy: el esquema no está en `PGRST_DB_SCHEMAS`, anon/authenticated no tienen USAGE ni permisos de tabla, RLS activo en las 10 tablas. No se cambió la migración: revocar EXECUTE puede romper el rol de aplicación de otras instalaciones sin ensayo; recomendado como migración futura probada |
| La API admite en cola HEIC aunque el worker lo tenga apagado; termina en `UNSUPPORTED` | Producto, menor | Aceptado; el latido ya informa `heif:false`. Mejora opcional: no admitir cuando ningún worker lo anuncia |

Sin defectos P0 o P1 nuevos de producto.

## 7. Resultados de seguridad

- Tokens reales de dos empresas y anon sobre PostgREST (Kong del laboratorio): las 10 relaciones de `runly_content` no se sirven (HTTP 406, esquema no expuesto) ni con `Accept-Profile`, no hay sombras en `public`, las 4 funciones no son llamables, no se puede escribir; `file_asset` da 403; las tablas de tiempo real devuelven 0 filas ajenas; anon/authenticated no omiten RLS. 18/18.
- Aislamiento por API con identidades reales: 32/32 (ver §3).
- Ninguna línea de los registros de la API del flujo contiene texto reconocido (verificado en el flujo).

## 8. Dependencias, HEIC y red del worker

- Alcanzabilidad de giflib: `libgif` está enlazada por leptonica (Tesseract). Tesseract solo recibe PNG que escribe Pillow (`image.save` a `.png`), no el original. Los originales llegan a Pillow con `Image.open(..., formats=['JPEG','PNG','WEBP','TIFF'])`, que excluye GIF y AVIF; el GIF de Pillow es código propio, no giflib. Poppler no enlaza giflib. Conclusión: no hay ruta desde un original hasta giflib; se apoya en la lista de formatos y en el PNG intermedio, no solo en que Tesseract reciba PNG. No se reproduce aquí el análisis SARIF de CVE (el de 4C/4D sigue siendo el vigente); musl/giflib/HEIC no se re-escanearon.
- HEIC apagado por defecto: 20 combinaciones (MIME `image/heic`, `octet-stream`, `png`, `jpeg`, `text/plain` × extensiones `.heic .png .jpg .bin`) terminan `UNSUPPORTED`; `pillow_heif` no se carga (`sys.modules`), el original no cambia. OCR manual, reprocesamiento y el histórico entran por la misma función de extracción, por lo que no hay otra ruta; `AVIF` también se rechaza. Archivos HEIC previos: intactos. **No cubierto**: la vista previa de HEIC en el navegador usa la transformación de imágenes de Storage (imgproxy), un componente de plataforma independiente de este indicador; su exposición a libheif es una decisión de plataforma. Variantes HEIC pendientes: irot, HDR y archivos con varias imágenes.
- Separar HEIC en otra imagen daría más aislamiento (las bibliotecas nativas no estarían presentes en la imagen por defecto): recomendado antes de habilitarlo.
- Red del worker: en el laboratorio el worker corre en la red compartida y **alcanza la base de datos (5432), Storage, Kong e Internet**. Con la topología del producto (`content-private` interna, solo el API con alias `api`), medido en esta etapa: alcanza `api:4010` y nada más (Kong/DB no resuelven, Internet falla). Con `--network none` no hay ninguna salida. Por tanto "sin red" y "solo API" son dos configuraciones distintas; la del producto es la segunda.

## 9. SBOM

`worker-image.spdx.json` (4D, sin correos), inventario `worker-image-inventory.txt`, SARIF de 4C. No se regeneraron.

## 10. Benchmarks A/B

No ejecutados en esta etapa. Los registros de etapas previas (`ab-2x4.log`, `ab-4x8.log`) no se reutilizan como certificación: los perfiles 4x8 eran simulaciones en un Docker más pequeño y con carga ajena.

## 11. Resultados OCR (sintético, sin fotografías reales)

Semilla 20261126, perfil 2x4, sin red. Denominadores: Smoke 19 generados, 17 puntuados por modo + 1 error (HEIC rechazado por política); Standard 160 generados, 144 puntuados por modo + 8 errores (HEIC rechazado por política); los restantes no los puntúa el evaluador (no investigado).

| Modo | Corpus | CER | WER | Ids exactos | Recall | Precisión | s medio | s p95 | RSS máx |
|---|---|---|---|---|---|---|---|---|---|
| fast | Smoke | 0.109 | 0.118 | 0.900 | 0.842 | 0.727 | 0.45 | 1.17 | 125 MiB |
| balanced | Smoke | 0.041 | 0.050 | 0.950 | 0.895 | 0.739 | 0.87 | 2.25 | 137 MiB |
| accurate | Smoke | 0.042 | 0.059 | 0.950 | 0.895 | 0.739 | 1.03 | 2.35 | 137 MiB |
| fast | Standard | 0.149 | 0.196 | 0.798 | 0.738 | 0.797 | 0.45 | 1.17 | 126 MiB |
| balanced | Standard | 0.072 | 0.099 | 0.887 | 0.831 | 0.811 | 0.87 | 2.25 | 137 MiB |
| accurate | Standard | 0.069 | 0.091 | 0.917 | 0.863 | 0.807 | 1.06 | 2.35 | 137 MiB |

Segundas pasadas Standard: balanced 24, accurate 40. Punto débil confirmado: `glare-shadow` (CER 0.72, identificadores 0.125 en los tres modos). No hay conjunto *held-out* ni Extended ni fotografías reales: el corpus es sintético con fuentes limpias y sobrestima la precisión. **No se afirma precisión universal ni equivalencia con otros servicios.** Equilibrado se mantiene como configuración recomendada (accurate mejora identificadores 3 puntos a costa de 22 % más tiempo y 67 % más segundas pasadas).

## 12–14. Resource Governor, histórico, pruebas prolongadas

No ejecutados con presión real ni a escala (§5). Lo que sí está evidenciado de etapas previas: pruebas unitarias del gobernador (32 pruebas de worker incluyen `test_governor`), `backfill-pause-resume` y descubrimiento con índice (4D). No se certifica el Resource Governor "bajo presión real", ni la proporción justa entre empresas, ni la tasa por tipo de documento a escala.

## 15. Accesibilidad

axe-core 4.10.2 (reglas WCAG 2.0/2.1/2.2 A y AA), Chromium, 1440/390/320 px, claro y oscuro, pantallas: administración (instancia y empresa), búsqueda en Archivos, visor de imagen y modo texto. Sin desbordamiento horizontal en ninguna. Sin controles sin nombre accesible.
Pendiente y fuera de Content Intelligence (plataforma o Archivos), con severidad axe:

| Hallazgo | Dónde | Propietario |
|---|---|---|
| `meta-viewport` impide ampliar (maximum-scale), crítico, en todas las pantallas | `apps/desktop/index.html` | Plataforma. WCAG 1.4.4. No se tocó: afecta al gesto de pellizco de toda la app |
| Contraste 2.14 (blanco sobre ámbar `#f59e0b`) y 3.96 (blanco sobre `#0a7bff`) | Color de módulo / primario | Plataforma (tokens) |
| Texto gris `#7a899f` sobre `#2d3037` (3.71) en oscuro | Barra lateral | Plataforma |
| `listbox` de la cuadrícula sin nombre, hijos no permitidos, falta fila padre | Cuadrícula de Archivos | Archivos |
| Botones "Limpiar búsqueda" / "Quitar filtro" de 20×20 px (WCAG 2.5.8 pide 24) y casilla de selección de 16×16 | Componentes compartidos `@runly/ui` y Archivos | Plataforma/Archivos |
| Botón de chat flotante solapa controles a 320 px; `scrollable-region-focusable` en el carrusel móvil | Plataforma | Plataforma |
| `drop-shadow` blanco sobre fondo claro en el visor a 320 px (contraste 1.04) | Visor | Posible falso positivo de axe sobre un icono con sombra; requiere revisión manual |
| Elementos con foco sin indicador por anillo (4 a 5 por pantalla: botones de la barra de la plataforma) | Plataforma | Plataforma |

**No se declara conformidad WCAG 2.2 AA.** No se hizo auditoría con lector de pantalla, ni de la pantalla de usuario sin permisos, ni de los estados de "worker ausente" y "procesamiento desactivado" en esta etapa (4A los capturó sin medición axe). Capturas de 4C y 4D siguen siendo la matriz visual; no se capturaron de nuevo.

## 16–18. Instalación, actualización, reversión

- Nueva instalación sin OCR: el compose base (`api`, `web-preview`, `worker`) no define el worker de contenido; el overlay lo agrega y exige `RUNLY_CONTENT_WORKER_TOKEN` (32+). No se desplegó una instancia nueva.
- Actualización: análisis estático de las 5 migraciones: fuera de `runly_content` solo agregan dos disparadores en `file_asset` (invalidación y cola) y el índice `file_asset_entity_enabled_id_idx`; no alteran ni borran datos existentes. El ensayo en base desechable con las 300 migraciones previas se intentó y se abandonó (la base de Supabase de laboratorio necesita los esquemas `auth` y `realtime`); no hay evidencia dinámica de "sin trabajos tras actualizar". **No ejecutado.**
- Reversión: sin cambios respecto al RC (conservadora verificada: guardar OFF y detener el worker).

## 19. Configuraciones recomendadas

No se definen perfiles definitivos: no hay mediciones A/B ni de presión. Se mantienen, como provisionales y **no certificadas**: calidad `balanced`; instancia de recursos limitados sin OCR o conservadora; 0.5 CPU / 512 MiB para el worker por defecto (RSS máximo medido 137 MiB en el corpus sintético, sin imágenes grandes reales). No se sobrescriben políticas existentes en actualizaciones.

## 20. Limitaciones

Corpus solo sintético; sin fotografías reales; HEIC apagado; vista previa HEIC fuera del control de este indicador; ventana de token 3600 s; URL firmada 60 s; contenedor del API del laboratorio debe reiniciarse cuando cambia el código; frontend medido en Vite de desarrollo; sin medición de rendimiento del visor nuevas; WCAG no certificado.

## 21. Comandos exactos de esta etapa

```sh
source .artifacts/content-intelligence/stage4c-env.sh
export CI_CONTENT_SUPPORT_CONTAINERS=runly-content-ci-supabase-db,runly-content-ci-supabase-storage,runly-content-ci-supabase-kong,runly-content-ci-supabase-rest,runly-content-ci-supabase-auth,runly-content-stage2-api-1
node scripts/ci/run-gates.mjs fast
node scripts/content-certification/vertical-postgrest.mjs
node scripts/content-certification/vertical-isolation.mjs
node scripts/content-certification/run.mjs --only worker-restart,postgres-restart,storage-interrupt,backfill-pause-resume,corpus-smoke --profile 2x4 --out docs/audits/content-intelligence-stage5/driver-chain
node scripts/content-certification/run.mjs --only corpus-standard --profile 2x4 --out docs/audits/content-intelligence-stage5/corpus-standard
AXE_PATH=<ruta a axe.min.js 4.10.2> node scripts/content-certification/a11y-audit.mjs
CI_CONTENT_DATABASE_URL=postgresql://postgres@127.0.0.1:55439/content_intelligence_test node --test apps/api/src/services/content-intelligence/*.test.js
```

## 22. Commits

Sin push ni despliegues. Los cambios de esta etapa se confirman localmente en un solo commit (`docs(content): stage 5 certification report ...`); el SHA final queda en `git log`.

## 23. Estado final de Git

Rama `main`, adelantada respecto de `origin/main` por los commits locales no publicados. El árbol queda limpio salvo archivos de otras sesiones, que no se tocaron.

## 24. Clasificación por capacidad y entorno

| Capacidad | Laboratorio aislado | Staging | Producción |
|---|---|---|---|
| OCR de imágenes (JPEG/PNG/WEBP/TIFF) | Funciona, calidad medida en sintético | No declarado | No |
| PDF digital / escaneado / buscable | Funciona (flujos 4C/4D) | No declarado | No |
| Office (DOCX/XLSX/PPTX) | Funciona | No declarado | No |
| HEIC | **Apagado**; no habilitar | No | No |
| Indexación histórica | Funciona a escala pequeña | No declarado | No |
| Resource Governor | Unidad y pausas; sin presión real | No certificado | No |

## Recomendación de siguiente paso

1. Reproducir en un host dedicado: tres condiciones de staging (regresión completa del ERP, actualización con dos versiones, escenarios de §4), luego rendimiento por perfil y soak.
2. Revisar los hallazgos de accesibilidad de plataforma con su propietario (viewport, tokens de color, tamaño de controles compartidos).
3. Decidir si la vista previa HEIC de Storage queda aceptada mientras HEIC de Content Intelligence esté apagado.
