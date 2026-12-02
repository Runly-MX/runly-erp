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
