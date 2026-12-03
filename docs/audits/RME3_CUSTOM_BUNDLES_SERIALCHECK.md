# Diagnóstico de bundles CUSTOM — 2026-12-03

## Resultado y alcance

Se inspeccionó el ZIP original de `custom.serialcheck` 0.1.1, revisión 12,
de 47 963 bytes. SHA-256:
`d3cf8cb8044f30630e346a46816208be1373df10d1302b3d990f3a9d1c9da770`.
La revisión 13 posterior del Hub no se modificó. No hubo despliegue, push ni
publicación de imágenes.

**El error histórico `Failed to fetch dynamically imported module` no se
reprodujo. No se ha demostrado su causa ni se declara corregido.** Las dos
URLs proporcionadas respondieron correctamente durante el diagnóstico. Se
encontró y corrigió un fallo independiente y reproducible del host de preview.

## Evidencia HTTP y empaquetado

Se omiten hosts, identificadores operativos y datos privados deliberadamente.

| Recurso observado | Estado | Content-Type | Caché |
| --- | --- | --- | --- |
| `/api/modules/custom.serialcheck/bundle.js` | 200 | application/javascript | public, max-age=3600 |
| `/api/modules/custom.serialcheck/preview/<id>/bundle.js` original | 200 | application/javascript | no-store |
| 18 entradas del import map publicado, incluidos aliases | 200 | application/javascript | shims con no-cache |
| HTML `/app/` | 200 | text/html | no-store/no-cache |

Ambos bundles originales tienen 58 573 bytes y se importaron en Chromium,
ejecutando `register()` y registrando Station y Admin como funciones. El
ETag instalado es `32313d5f849695373247a48499e5504895cfe6770552ab2688821c04853a00bc`,
que coincide con el hash de fuentes calculado al compilar el ZIP con el ERP local.
Este ETag es un hash de fuentes, no el SHA-256 de los bytes HTTP.

El ZIP conserva `components/index.js`, `Station.jsx`, `Admin.jsx`, ambas
declaraciones `views/*.custom.js` y sus referencias en el manifiesto. Las claves
`custom.serialcheck:Station` y `custom.serialcheck:Admin` coinciden. Los imports
dinámicos relativos de `register()` quedan incorporados por esbuild, sin
necesitar servir los JSX por separado.

## Causa demostrada y corrección

`CustomViewPreview` montaba directamente `<View ... />`. Station llama
`useEntityList` y `useEntityMutations`; Admin usa `EntityTable` y `EntityDetail`.
Todos necesitan `ModuleRuntimeProvider`. Se reprodujo en Chromium el error
`useModuleRuntime debe usarse dentro de una pantalla de módulo (ModuleRuntimeProvider)`
con el código anterior y el bundle real del ZIP.

El preview ahora utiliza `CustomViewHost`, igual que `BlueprintCrudScreen`.
`upload/check` devuelve además los blueprints del ZIP para resolver entidad,
API path y campos antes de instalar, y `ModuleUpdateReview` los pasa al host.
Las consultas continúan usando la API instalada, sesión y empresa activa;
el preview no instala ni sustituye el backend del ZIP. Se conserva el boundary
de errores, el registro temporal y el ámbito CSS.

Esto corrige la ejecución del preview después de una importación correcta.
Un error de render por falta de provider **no explica por sí mismo** un fallo
de descarga/importación anterior a `register()`.

## Compiladores, dependencias y seguridad

- Hub: VFS y política de imports, exports de UI fijados por toolchain,
  `platform: browser`, `target: es2022`, `keepNames`, sin ejecutar fuentes.
  El build ZIP reporta evidencia estática, no ejecución del backend o CUSTOM.
- ERP: compila desde el directorio staged/instalado, con `components/index.js`,
  ESM, JSX automático y loaders compartidos con preview-runtime. Resuelve las
  bibliotecas incorporadas desde las dependencias de la API. Comparte externals
  y el contrato de registro; no incorpora el bundle del Playground dentro del ZIP.
- Este módulo importa únicamente React, JSX runtime, `@runly/ui` y Lucide;
  sus exports publicados resolvieron correctamente. No se detectó una
  incompatibilidad de compilador para este ZIP.
- El CSP observado del HTML limita frame-ancestors; no bloqueó los imports.
  Las respuestas de bundle incluyen ACAO `*`; las cargas probadas no requieren
  credenciales cross-origin. No se atribuye el incidente a CORS o CSP sin evidencia.
- El service worker de notificaciones solo intercepta navegación. Los shims
  estables revalidan; los chunks con hash usan caché immutable. No se purgaron
  cachés del usuario ni se cambiaron estos controles.
- La instalación del laboratorio pasó por la autoridad normal de propietario y
  quedó `trusted`. No se desactivaron firmas, cuarentena, autorización o aislamiento.
  Los tests de confianza verificaron bloqueo sin trust record, cambios de bytes,
  revocación y orden de configuración en API/worker.
- `ModuleBundleLoader` y la reparación de `BlueprintCrudScreen` se revisaron,
  sin introducir reintentos ciegos ni cambiar sus políticas de carga.

## Icono

La revisión 12 declara `icon: 'Box'`, color `#2563EB` y PWA Serial Check,
`startPath: '/recepcion'`. `Box` es un export Lucide válido y el resolvedor
compartido lo admite. Las entradas de navegación declaran Box y ClipboardList;
la pantalla Station usa Barcode como icono de su encabezado. Son declaraciones
distintas, no evidencia de un fallo al resolver el manifiesto. No se cambió la
identidad del proyecto para imponer otro icono.

## Verificación

- Laboratorio con Supabase desechable y API real del árbol local, sin web build:
  `upload/check` 200, upload 200, instalación 201, trust 200 (`trusted`).
- CRUD por HTTP: crear 201, actualizar 200, releer 200 con valor persistido,
  desactivar lógicamente 200. No se eliminaron datos empresariales existentes.
- Preview real del ZIP: reproducción del provider ausente antes del cambio;
  Station y Admin después del cambio, claro/oscuro, 1280 y 360 px, sin errores
  de JavaScript ni desbordamiento horizontal. Capturas inspeccionadas.
- Bundle instalado: ambos componentes registrados y montados por el host real,
  en las mismas cuatro combinaciones y al abrir una nueva página.
- Flujo UI instalado: crear remisión, recargar y encontrarla persistida, editar
  observaciones y confirmar el valor guardado mediante API. Aprobado en Chromium.
- Tests dirigidos: 6 de update-report, 9 de preview-runtime, 22 de bundler/ruta/
  confianza y 1 del contrato import map/shims de producción, todos aprobados.
  La regresión incluye el fixture CUSTOM goldenpath
  y las bibliotecas incorporadas del catálogo, no módulos privados de producción.
- `pnpm check:privacy`: sin hallazgos. `git diff --check`: aprobado.
- React Doctor: 77/100; cinco advertencias en archivos Builder ajenos a este
  cambio, ninguna en los dos componentes modificados.

## Límites pendientes

No se inspeccionó el shell completo de catálogo/navegación/ficha ni aplicaciones
Windows/Android. La comprobación visual cubre el host CUSTOM y el preview en
Chromium. El CRUD backend se probó por HTTP y creación/edición por UI. No se certifica una regresión de
todos los módulos CUSTOM de una instancia empresarial.

Para cerrar el incidente histórico hace falta reproducir la petición fallida
con su estado HTTP, respuesta y dependencia fallida, o disponer de una captura
de red/logs del momento original. El texto genérico aportado no distingue 404,
410, 423, 503, un chunk externo ausente o un fallo de red. No se oculta ni se
reclasifica como éxito. Esta corrección local necesita el proceso normal de
release/despliegue para llegar a una instancia publicada.

## Recursos y cierre operativo

Se reutilizaron imágenes existentes. No se construyeron imágenes. Hubo tres
arranques secuenciales del laboratorio: los dos primeros terminaron por errores
del arnés (ruta de instalación incorrecta y expectativa HTTP 200 en lugar de
201), con limpieza Docker en `finally`; el tercero completó las pruebas.
Se eliminaron los 18 contenedores, 9 volúmenes y 3 redes de esos tres intentos.
La API local y los navegadores de prueba terminaron. La última base ocupaba
100 MiB, el almacenamiento 84 KiB y las capas escribibles de contenedores menos
de 1 MiB; sus imágenes base compartidas preexistentes se conservaron.

La revisión automática rechazó borrar las carpetas temporales, incluso con
autorización explícita posterior del usuario: `blocked by policy`, sin otro
motivo proporcionado. También rechazó eliminar un archivo individual. Quedan
aproximadamente 1.40 MB de archivos del laboratorio y 0.87 MB de evidencia,
copias y arnés privado. ZIP, capturas, informes y fuentes de verificación se
conservan como evidencia; los demás archivos requieren limpieza manual. Los
archivos de acceso temporal y test.env se vaciaron sin eliminarse.

Espacio libre Windows medido: inicialmente C: 189 825 613 824 bytes y D:
235 539 763 200 bytes; al cierre de las pruebas C: 189 442 314 240 bytes y D:
235 535 986 688 bytes. Las diferencias incluyen actividad concurrente y no
representan bytes exclusivos del laboratorio. El VHDX de Docker está en C:;
eliminar volúmenes libera espacio interno, no acredita recuperación equivalente
en Windows. No se compactó ni reinició Docker/WSL.
