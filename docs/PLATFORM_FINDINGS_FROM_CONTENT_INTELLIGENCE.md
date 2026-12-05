# Hallazgos de plataforma detectados durante Content Intelligence V1 (para la auditoría general de Runly)

Estos puntos **no son de Content Intelligence** y no se resolvieron en esa entrega para no ampliar su alcance. Cada uno es una tarea independiente.
La columna "Bloqueante compartido" indica si, mientras siga abierto, impide declarar APTO PARA STAGING una instancia que además activa
Content Intelligence (es decir, si es un riesgo de seguridad de la instancia, no solo una deuda de calidad).

| # | Hallazgo | Evidencia | Dónde | Severidad | Bloqueante compartido | Propietario |
|---|---|---|---|---|---|---|
| P-1 | El servicio de transformación de imágenes de Storage (`imgproxy` v3.8.0, imagen de octubre de 2022) trae bibliotecas nativas sin mantenimiento: libvips 8.13.2, libheif 1.13.0, libde265 1.0.8, libwebp 1.2.4, libtiff 4.4.0, librsvg 2.55.1, Debian 11, más 159 vulnerabilidades en módulos Go (stdlib 1.19.2 con 8 críticas). Procesa cualquier imagen subida (JPEG, PNG, WebP, HEIC, AVIF, TIFF, SVG) y detecta el formato por contenido: un HEIC renombrado `.jpg` también se decodifica | `docs/audits/content-intelligence-stage51/imgproxy-v3.8.0.sarif`; pruebas con muestras reales en `docs/CONTENT_INTELLIGENCE_V1_SECURITY_REVIEW.md` §3 bis; no existe ajuste por formato (ni `VIPS_BLOCK_UNTRUSTED` lo bloquea) | `infra/installer/supabase/docker-compose.supabase.yml` (servicio `supabase-imgproxy`) | Alta (superficie de decodificadores nativos antiguos alcanzable por cualquier usuario con permiso de subir imágenes) | **Sí**, para instancias que aceptan subidas de usuarios no confiables | Plataforma / infraestructura |
| P-2 | La ventana de vigencia del token de acceso tras cerrar sesión (hasta 3600 s) | El token de refresco se revoca al salir; el de acceso sigue respondiendo 200 hasta expirar (`vertical-isolation.mjs`, nota 11) | Política de autenticación de Runly | Media (exposición limitada a quien ya posee un token válido) | No, mientras la instancia acepte el riesgo documentado; sí para entornos con requisitos de revocación inmediata | Plataforma (autenticación) |
| P-3 | `meta viewport` con `maximum-scale` impide ampliar con pellizco | axe `meta-viewport`, crítico, en todas las pantallas (WCAG 1.4.4) | `apps/desktop/index.html` | Alta en accesibilidad | No (accesibilidad), sí para un compromiso de conformidad WCAG | Plataforma (UI) |
| P-4 | Contraste insuficiente de colores de módulo y primario (2.14 blanco sobre ámbar; 3.96 blanco sobre azul primario; 3.71 texto gris en barra lateral oscura) | axe `color-contrast`, 24 pantallas, claro y oscuro | Tokens de diseño / color de módulo | Media | No | Plataforma (diseño) |
| P-5 | Otros hallazgos de accesibilidad: `listbox` de la cuadrícula de Archivos sin nombre ni hijos permitidos; botones de 20×20 px y casilla de 16×16 (WCAG 2.5.8); botón de chat flotante solapa controles a 320 px; `scrollable-region-focusable`; elementos con foco sin indicador | Informe axe de la etapa 5 | `@runly/ui`, Archivos, barra de la plataforma | Media/baja | No | Plataforma + Archivos |
| P-6 | Vulnerabilidades de dependencias de Studio (`fabric`, `image-size`) que requieren salto mayor de versión | Docker Scout / auditoría de dependencias de etapas 4C-4D | `apps/desktop` (Studio) | Media | No para Content Intelligence (código distinto y sin ruta compartida); sí para la salida de Studio | Studio |
| P-7 | Regla de lint `no-restricted-syntax` falla en `packages/module-engine/src/expressions.js` (`toISOString()` en lugar de `toLocalIso()`) dentro de un commit local de otra sesión (`1a49865ee`) | `node scripts/ci/run-gates.mjs fast` | `packages/module-engine` | Baja, pero **rompe la compuerta rápida** y por tanto bloquea la publicación de esa serie | Sí, para publicar `main` con ese commit | Sesión dueña del motor de expresiones |

## Cómo se separan

- **Bloqueantes compartidos de seguridad** (resolver antes de declarar staging con subidas no confiables): P-1. P-2 es una decisión de política (aceptar el riesgo documentado o acortar el TTL / validar sesión en cada lectura sensible).
- **Gestionables de forma independiente**: P-3 a P-6 (accesibilidad y dependencias de Studio) tienen su propio ciclo y no dependen de Content Intelligence.
- **Bloqueante de publicación, no de seguridad**: P-7 (lint de otra sesión).

## Acciones recomendadas para P-1 (decisión del propietario)

1. Mecanismo ya soportado por la plataforma que lo neutraliza por completo: `SUPABASE_IMAGE_TRANSFORMS=off` (la API firma el original y deja de pedir transformaciones). Efecto: sin miniaturas reducidas (las listas cargan el original). Es todo o nada: imgproxy v3.8.0 no ofrece apagar solo HEIC.
2. Corrección de fondo: sustituir la imagen por una versión actual. Se verificó en el laboratorio que `darthsim/imgproxy` actual (4.0.26) conserva el mismo esquema de URL `plain/local://...@jpg`, decodifica las mismas muestras (JPEG, PNG, WebP, HEIC, AVIF, HEIC disfrazado) y trae bibliotecas compartidas mucho más recientes (`libheif.so.1.23.7`, `libde265.so.0.2.3`, `libwebp.so.7.2.0`, `libvips.so.42.20.8`, `libtiff.so.6.3.0`) sobre Ubuntu 26.04; el número de versión de cada biblioteca no se leyó del paquete y debe confirmarse con un escaneo. **No se probó de extremo a extremo con Storage ni se cambió el compose**: es un cambio de plataforma que afecta a todas las instalaciones y requiere su propia verificación (miniaturas por variante, firma, límites de resolución) antes de adoptarlo.
3. Hasta entonces, no exponer una instancia con subidas no confiables a staging sin una de las dos anteriores.

## Requisito HEIC/iPhone para P-1 y decodificadores nativos

La [revisión del pipeline de fotografías](audits/content-intelligence-heic-iphone.md)
confirma que no hay un JPEG persistido y vinculado al HEIC que Content Intelligence
pueda reutilizar. Las variantes de Storage son transformaciones al leer; no usar
imgproxy pendiente de evaluación para sortear la capacidad HEIC apagada del worker.
Actualizar/evaluar imgproxy o añadir soporte HEVC a Sharp/libvips es trabajo de
plataforma, al igual que certificar las bibliotecas HEIC del worker. Esta revisión
no autoriza activarlos ni confirma que las versiones propuestas anteriormente
sigan siendo la elección adecuada.

La aceptación debe incluir Storage de extremo a extremo si se cambia imgproxy
(firma, permisos, negociación de formato, variantes, límites y modo apagado), y
fotografías reales de iPhone con series y texto pequeño a resolución suficiente,
orientación y coordenadas verificadas. No aceptar las miniaturas de 256/640/1600 px
como sustituto universal del original para OCR. Preferir decodificación temporal
dentro de la cadena evaluada y conservar solo texto/coordenadas; una copia de
imagen persistida necesita una justificación adicional. Hasta cerrar esa evaluación,
la opción compatible es recibir JPEG del dispositivo y conservar intactos los HEIC
históricos, sin afirmar que ya son buscables por contenido.

## P-8. Soporte seguro de HEIC como capacidad transversal (diseño, sin cambios de código)

Fecha: 2026-12-01. Complementa P-1 y `docs/audits/content-intelligence-heic-iphone.md` (diagnóstico del comportamiento actual, no se repite). Solo documentación: no se habilitó ningún decodificador, no se actualizó imgproxy y no se tocó el worker OCR.

### Estado verificado

| Cadena | Decodifica HEIC/HEVC | Estado de seguridad | Se apaga con |
|---|---|---|---|
| imgproxy v3.8.0 (Storage; vistas previas y variantes) | Sí, por contenido (también HEIC renombrado) | P-1: libheif 1.13.0, libde265 1.0.8, libvips 8.13.2 sin mantenimiento | Solo `SUPABASE_IMAGE_TRANSFORMS=off` (todo o nada; no hay ajuste por formato) |
| sharp del API (`prepareVisionImage`: Inventarios, recibos, MirAI, importación de Ledger) | No: `format.heif` solo anuncia `.avif`; un HEIC real falla con "HEVC ... a suitable decoder plugin is libde265" (comprobado con un archivo generado en la imagen del worker) | Sin superficie añadida; la rueda precompilada excluye HEVC | No aplica |
| Worker de Content Intelligence (pillow-heif 1.9.0: libheif 1.23.7, libde265 1.1.3, x265 4.3) | Sí, encendido | **Resuelto 2026-12-04**: la rueda se sustituyó por libde265 1.1.3 + libheif 1.23.7 + pillow-heif 1.9.0 compilados solo para decodificar (sin x265); CVE-2026-62291 es del codificador, corregido y no compilado | Cadena verificada en la compilación; ver [MEDIA_COMPATIBILITY.md](audits/MEDIA_COMPATIBILITY.md) |

Consecuencia: Inventarios inteligentes y MirAI aceptan `image/heic` en formulario y API, pero fallan en `sharp` si reciben un HEIC real. Si llegan JPEG (selector de iOS) funcionan. No se comprobó con un iPhone físico y no se debe asumir que `accept` fuerza JPEG.

### Mecanismo común propuesto

Principio: **un solo decodificador servidor, el del worker de contenido, y solo para originales ya almacenados; ningún otro componente del servidor decodifica HEVC.**

1. **Archivos y Content Intelligence (originales).** El original se conserva intacto. El worker lo decodifica de forma efímera, a resolución original dentro de `maxPixels`, y guarda solo texto y coordenadas. Sin JPEG persistido, sin segundo `FileAsset`. Ya tiene: usuario sin privilegios, sin red salvo la API, sistema de archivos de solo lectura, `RLIMIT_AS`, plazo con muerte del grupo de procesos, píxeles comprobados en la cabecera, solo imagen principal, sin auxiliares. Esto cubre fotos nuevas y el histórico (el recorrido histórico ya filtra por `mime`).
2. **Inventarios, MirAI, recibos (visión por IA).** No añadir un decodificador al API. Para fotos nuevas, convertir en el navegador a JPEG a resolución completa solo para la llamada de IA cuando el archivo sea HEIC y el navegador lo decodifique (Safari/iOS lo hace con su propio decodificador del sistema; Chromium de escritorio no). El original sigue subiéndose sin cambios. Si el navegador no puede, mostrar un error claro en lugar de fallar en el servidor. Sin copias ni servicios nuevos. Pendiente de prueba física antes de implementar.
3. **Vista previa en el visor.** Depende de P-1: actualizar imgproxy o `SUPABASE_IMAGE_TRANSFORMS=off`. Con transformaciones apagadas un HEIC se sirve como original y solo Safari lo muestra; el texto reconocido sigue disponible en el panel.
4. **No** sustituir `sharp` por un libvips propio con HEVC (licencias y superficie nativa duplicada) ni crear un microservicio de conversión.

### Interruptor único y apagado efectivo

Un HEIC no debe entrar por rutas que no pueden decodificarlo ni por rutas apagadas. Rutas a cubrir al decidir: `RUNLY_CONTENT_HEIC` (worker), `SUPABASE_IMAGE_TRANSFORMS` (imgproxy), `supportedFile`/`SUPPORTED_SQL` y el disparador de la migración `20270117` (admisión de `image/heic|heif`), y el fallback por extensión de `files-service.js` (hoy sin HEIC). Hoy la admisión de Content Intelligence acepta HEIC aunque el worker esté apagado; esos trabajos terminan `unsupported` (visible, no perdido). Antes de habilitar, derivar la admisión de la capacidad anunciada por el worker (`capabilities.heif`) para que apagar el worker apague también la cola.

### Orden de trabajo recomendado

1. Plataforma: repetir la consulta de CVE-2026-62291, x265 y libde265 1.1.3; escanear las bibliotecas de la rueda (Scout no las ve); decidir compilar sin x265. Sin esto, HEIC sigue apagado.
2. Plataforma: P-1 (imgproxy 4.0.26 ya probado en laboratorio con las mismas muestras, no de extremo a extremo; verificar variantes, firma y límites, y escanear).
3. Content Intelligence (coordinar con su sesión, el worker es suyo): habilitar `RUNLY_CONTENT_HEIC=on` solo tras 1; derivar admisión de la capacidad del worker; aceptar `.heic` con MIME `octet-stream`; aceptación con fotos reales (series exactas, orientación, coordenadas).
4. Frontend: conversión efímera en navegador para las rutas de IA, tras prueba con iPhone físico.

Pendiente y no comprobado: iPhone físico (selector, cámara, galería), OCR de un HEIC real de iPhone, conteo de HEIC históricos en una instalación real, y evaluación de CVE actualizada.
