# Runly: rendimiento cotidiano F3.3/F3.4 — 2026-12-02

Actualización: el [cierre de la segunda intervención](#cierre-cotidiano-segunda-intervencion) añade la comparación móvil final, los componentes compartidos y la referencia nueva para publicación. Se conserva debajo la evidencia de la primera intervención.

Publicación oficial 2026-12-03: [versión distribuible, validación del Builder, paquetes, Hub y digests](../releases/RUNLY_PERFORMANCE_RELEASE_2026-12-03.md), desde `d7936207a89fa29710afb93349edfa9a48057795`. Sin despliegue ni promoción de `latest`; las referencias anteriores de este informe se conservan como histórico.

Files deja de montar miles de tarjetas: con 10.000 archivos, el DOM de escritorio baja de 136.084 a 1.607 elementos y el heap de 483,6 a 28,8 MiB. El desplazamiento pasa de 15,1 a 60,7 FPS en escritorio. En móvil mejora de 10,5 a 18,8 FPS, pero sigue siendo un pendiente real de fluidez.

Código: **`6cd13c448`** (`perf(files): bound explorer rendering and image preview work`). El commit de este informe contiene la evidencia y el cierre de recursos. Solo commits locales; sin push, publicación, despliegue, cambios de dependencias ni migraciones.

## Entorno y alcance de las mediciones

Comparación contra `3263772536f0a01343dd27c25cb85c68d2db98b7`, después de revisar los resultados F3 anteriores y los cambios posteriores. Un stack local desechable, Chromium **153.0.8010.12**, builds Vite de producción, escritorio 1440×1000 y móvil 390×844 con CPU emulada ×4. API: 2 CPU/1536 MiB; PostgreSQL: 1 CPU/768 MiB. Sin acceso a producción.

Corpus de 100, 1.000 y 10.000 filas, mitad imágenes y mitad documentos de texto. Se prepararon 24 imágenes sintéticas, 18.335.677 bytes físicos, con proporciones 1:2, 1:1 y 2:1. Hay objetos físicos repetidos entre filas: especialmente las transferencias dependen de esa caché. No representa 10.000 originales únicos ni documentos empresariales complejos.

Las modificaciones concurrentes de Home/chat se conservaron y se congelaron en su versión inicial dentro de los builds comparativos. Estos resultados **no certifican Home 2.0**. Se mantuvieron los cambios de login existentes.

Datos: [evidencia consolidada](perf-f3/data/daily-2026-12-02.json). API: 20 muestras por página; navegación: cinco ciclos por ruta; OCR: 30 muestras por fase, unos 16 segundos. p95 con cinco muestras equivale al máximo observado. Las cargas completas, scroll y Builder son observaciones individuales, no distribuciones de laboratorio repetidas.

## Causas confirmadas y cambios

- `items.map` montaba todos los archivos acumulados. Lista y cuadrícula ahora usan una ventana con margen; ese margen se conserva hasta acercarse a su borde para reducir renderizados. Se mantienen geometría de selección sobre elementos desmontados, navegación por teclado y el nodo original durante un arrastre nativo. El ref combina desplazamiento y zoom.
- Había precarga de 24 imágenes, cachés superpuestas y copias de toda la colección para el visor. Se elimina esa precarga, se comparten solicitudes en vuelo y se carga `FilesContentViewer` al abrirlo. El filmstrip solicita miniaturas de los vecinos en lugar de originales.
- `POST /files/batch-signed-urls` generaba `files.changed` pese a ser una lectura. Sus miniaturas provocaban invalidaciones y más listados. Se excluye esa ruta del evento; las mutaciones siguen notificando. No se redujeron indiscriminadamente las invalidaciones de escrituras.
- Con transformaciones de Storage apagadas, las variantes firmaban originales. La API ahora genera WebP acotado con Sharp ya instalado, después del control de acceso. El navegador recibe miniaturas reales de hasta 256 px en cuadrícula; se verificaron imágenes cargadas y ambas disposiciones visualmente.
- La búsqueda genérica ejecutaba búsquedas de cuatro columnas para `count` y `findMany`, y truncaba coincidencias a 5.000. Ahora hace una búsqueda parametrizada por empresa, conserva los filtros ACL y devuelve las 10.000 coincidencias correctas: diez consultas pasan a tres.
- Búsqueda con debounce de 300 ms; listado, carpetas y búsqueda OCR reciben cancelación. Las claves incluyen empresa e identidad. Cachés de URL limitadas a 512 entradas/50 minutos, separadas por resolver o contexto de sesión y empresa, con revisión y variante del archivo.

Se conserva la paginación y el total exacto. El listado ordinario ya costaba dos consultas y unos 11 ms SQL; un plan exploratorio de página profunda, simplificado por empresa y orden `updated_at`, costó 1,35 ms. No justificó añadir índices, cambiar el pool ni introducir cursores para todos los órdenes; no certifica todos los filtros posibles. Se omiten URLs firmadas mediante `signedUrls=0` en Files; el contrato anterior sigue siendo el predeterminado. En una página, el cuerpo pasó de 38.535 a 34.969 bytes. Se conservan los demás campos usados por menús y acciones.

## Files: antes y después

Tiempo de **acumular todo el corpus mediante Cargar más**, no TTI: incluye pausas del arnés de 80 ms por página y estabilización final. Heap después de GC; DOM cuenta elementos conectados.

| Perfil / archivos | Tiempo antes → después | Heap MiB | DOM |
|---|---:|---:|---:|
| Escritorio / 100 | 2,59 → 3,12 s | 24,4 → 21,9 | 2.434 → 1.607 |
| Escritorio / 1.000 | 6,05 → 4,69 s | 66,7 → 23,0 | 14.584 → 1.607 |
| Escritorio / 10.000 | 222,71 → 26,20 s | 483,6 → 28,8 | 136.084 → 1.607 |
| Móvil / 100 | 6,06 → 6,55 s | 24,4 → 20,7 | 3.140 → 1.531 |
| Móvil / 1.000 | 27,08 → 9,21 s | 70,6 → 22,1 | 22.490 → 1.531 |
| Móvil / 10.000 | control detenido → 40,49 s | sin resultado completo → 28,0 | sin resultado completo → 1.531 |

El control móvil de 10.000 se detuvo manualmente tras superar 2 GiB: working set del proceso 2.580.553.728 bytes y privados 2.519.969.792. No se presenta como un cierre natural del navegador ni se compara esa memoria de proceso con el heap JS.

En escritorio/10.000, las llamadas reales a las cuatro funciones React instrumentadas pasan de **2.010.414 a 15.663**; listeners de 40.534 a 630; tareas largas de 519/175.130 ms a 3/214 ms. Recursos de navegador: 1.109→1.055 y bytes transferidos 16.914.549→7.301.711. Ese contador de recursos incluye data URLs; no equivale a solicitudes HTTP.

Scroll separado: 120 frames reales, 24.000 px. Las páginas autorizadas se cargaron por API y se colocaron en la consulta existente para aislar el desplazamiento; la carga incremental anterior sí usó los controles reales.

| Métrica | Escritorio / 10.000 antes → después | Móvil / 1.000 antes → después |
|---|---:|---:|
| FPS | 15,1 → 60,7 | 10,5 → 18,8 |
| Frame p95 | 103,2 → 18,5 ms | 215,6 → 122,8 ms |
| Tareas largas: cantidad / duración total | 45 / 4.546 → 0 / 0 ms | 45 / 9.611 → 50 / 3.998 ms |
| Renderizados de las cuatro funciones | 20.004 → 2.737 | 3.007 → 2.213 |
| HTTP | 747 → 59 | 113 → 41 |
| Bytes HTTP | 33.705.201 → 1.653.602 | 3.873.448 → 5.363.055 |

**No todo mejora:** el corpus pequeño tarda algo más en frío; en el gesto móvil aumentan los bytes y la cantidad de tareas largas, aunque baja su duración total. La codificación nativa, JSON con data URLs y reutilización de objetos del corpus condicionan esa diferencia. No se atribuye una reducción universal de transferencias ni se da por resuelta la fluidez móvil. Las primeras muestras con un ref incorrecto se descartaron; una prueba real de desplazamiento y zoom impide aceptar una ventana que deje de actualizarse.

Búsqueda API, página 1 de 50 filas: p50/p95 **187,9/197,0 → 95,2/125,6 ms**; página 100: **174,7/205,8 → 97,3/105,3 ms**. La página 200 anterior estaba vacía por el límite erróneo; no es una comparación de cargas equivalentes. SQL agregado de la búsqueda: **338,4 → 42,1 ms**, diez→tres consultas, total 5.000→10.000.

## Navegación y recursos de plataforma

Tiempo de SPA hasta el marcador útil y dos frames; en la comprobación final se espera también que desaparezca la cubierta de carga. Archivos usa la carpeta de 100. Inventarios, Compras y Calendario prueban navegación y pantallas iniciales con datos vacíos, no flujos voluminosos de negocio.

| Ruta | Escritorio p50/p95, ms: antes → después | Móvil p50/p95, ms: antes → después |
|---|---:|---:|
| Home | 58/64 → 66/75 | 163/168 → 153/224 |
| Archivos | 154/349 → 116/229 | 758/1.635 → 373/1.089 |
| Inventarios | 141/288 → 122/170 | 533/1.986 → 400/634 |
| Compras | 85/231 → 85/153 | 357/1.005 → 370/555 |
| Calendario | 85/169 → 72/148 | 222/711 → 193/593 |
| Builder | 65/81 → 63/68 | 140/426 → 133/345 |

No hay una mejora general demostrada en todas las rutas. Tras cinco ciclos, Home conserva 1.199 listeners en escritorio y 1.211 en móvil; el heap final es 26,0/25,7 MiB. El crecimiento inicial de cachés no demuestra una fuga, y esta muestra corta tampoco certifica sesiones prolongadas. Cuatro cambios de empresa dieron respuestas en 370–401 ms y datos A=100/B=0; el registro real del cliente confirma cuatro canales activos y cero canales de la empresa anterior. Se verificó revocación de Object URLs al cerrar el visor.

No se tocaron animaciones decorativas, backdrop blur, arquitectura de React ni servicios generales: las mediciones no justificaron una eliminación global de efectos o un cambio de pool.

## OCR y Builder

OCR: 20 PNG de texto sintético, perfil SMART, concurrencia/hilos=1, memoria de política=512 MiB, cola máxima=20 y presupuesto CPU=80%; contenedor limitado a 1 CPU/768 MiB. Memoria es `memory.current` al final de cada fase, incluye el cgroup y no es un pico RSS. CPU es porcentaje de un núcleo durante la fase.

| Fase | Listado p50/p95 ms | API CPU / MiB | PostgreSQL CPU / MiB | Storage CPU / MiB | Worker CPU / MiB |
|---|---:|---:|---:|---:|---:|
| OFF | 11,1/13,1 | 1,8% / 341,7 | 1,4% / 254,2 | 0,4% / 198,3 | ausente |
| SMART sin trabajos | 10,5/16,6 | 3,2% / 341,1 | 1,4% / 259,5 | 0,4% / 198,2 | 0,5% / 28,2 |
| SMART histórico | 10,2/13,9 | 4,0% / 342,1 | 2,1% / 258,9 | 0,9% / 198,2 | 75,5% / 92,9 |

SQL observado sobre Files, contenido y objetos de Storage: 60/111/526 ejecuciones y 35,1/34,8/59,1 ms agregados. Storage envió 0/203/542.873 bytes durante las fases; en histórico recibió 67.444 bytes. Health p95: 2,81/2,25/2,66 ms. Histórico completó diez trabajos durante la muestra, dejó uno procesando y nueve pendientes; la búsqueda OCR devolvió seis coincidencias reales. Se apagó el perfil y se detuvo el worker al terminar; posteriormente se eliminó toda la pila. No se observó contención que justificara modificar los límites existentes. Es evidencia de esta carga corta, no de históricos masivos, PDF ni HEIC.

Builder: definición válida de 100 entidades/5.000 campos, unos 600 KB, mismo backend de Builder en ambos builds. Autosave se verificó con PATCH y lectura posterior; validación real válida en los cuatro recorridos. No hubo cambios en Builder ni contratos RME3.

| Medición | Escritorio antes → después | Móvil antes → después |
|---|---:|---:|
| Campo Nombre disponible | 1.031 → 1.566 ms | 3.255 → 3.415 ms |
| Autosave, incluido debounce | 1.339 → 1.340 ms | 1.388 → 1.368 ms |
| Cuatro serializaciones, total | 2,3 → 2,7 ms | 11,4 → 11,1 ms |
| Validación, acción y respuesta | 137 → 135 ms | 443 → 511 ms |
| Pestañas Datos / Vistas / Páginas / General | 139/96/382/64 → 137/96/383/66 ms | 824/390/463/109 → 634/353/499/110 ms |

No se reclama una mejora del editor; la apertura fue más lenta en la muestra final. En móvil, el botón flotante del shell intercepta «Más acciones» del footer: la validación se abrió con teclado para medirla. Ese click táctil **no está aprobado**; queda registrado para la intervención de interfaz independiente. Páginas espera a que el diseñador muestre Componentes.

## Verificación, transferencia y límites

Pasaron 16 pruebas unitarias dirigidas, 24 existentes de visibilidad, carpetas, compartición, enlaces públicos y edición/versiones, y la prueba Chromium de [scroll, teclado y zoom](../../scripts/fixtures/performance/files-browser.test.mjs), ejecutada contra el corpus de 1.000 sin skip. También pasaron las comprobaciones reales de selección múltiple, límite de 50, arrastre fuera de la ventana, menú contextual, lista, proporciones del mosaico, visor/siguiente, limpieza de Object URLs y debounce; API real de miniaturas autorizadas, aislamiento, búsqueda con acentos y comodines literales, descargas directas/ZIP y enlace público/revocación.

ESLint sobre los 26 archivos propios, `check:privacy`, `check:company-scope`, build de producción y guards fuente/bundle pasaron. Cierre estático del login: 522,4 KiB gzip dentro del presupuesto existente. React Doctor en cambios: cero errores nuevos; una advertencia propia de complejidad de `FilesExplorer`, más advertencias de archivos de otra sesión que no se modificaron. No se repitieron todas las suites históricas.

Transferencia para publicación posterior:

- **`@runly/ui`**: exports aditivos `cachedUrl`/`forgetUrl`; scope debe ser una función resolver estable u objeto de identidad/empresa, reemplazado al cambiar contexto. Incluir revisión y variante en la clave. `MediaThumb`, batching y visor mantienen sus props; `useMarqueeSelect` admite `hitTest` opcional para geometría virtual.
- **`@runly/sdk`**: `files.list(params, token, { signal })` y `files.folders.tree(token, signal)` son aditivos; llamadas anteriores siguen funcionando.
- **API/desktop**: `signedUrls=0` es optativo. Cuando las transformaciones están apagadas, variantes autorizadas pueden devolver una **data URL WebP**; consumidores deben admitirla como `src`. `full` y descarga conservan originales. La alternativa de Storage con transformaciones encendidas permanece. No se subieron versiones ni se publicaron paquetes.

La alternativa nativa usa Sharp ya disponible: JPEG/PNG/WebP/GIF, cabecera comprobada, máximo 10 MiB/16 MP, un decode activo, cola de 64, timeout de cinco segundos, caché de 512 entradas y 32 MiB/50 minutos separada por identidad, empresa, objeto, revisión y variante. Limita la concurrencia nativa de Sharp a un hilo en el proceso API. No genera derivados en disco ni Storage. API de límites: [constructor](https://sharp.pixelplumbing.com/api-constructor/) y [timeout](https://sharp.pixelplumbing.com/api-output/#timeout).

Pendientes acotados: mosaico mantiene sus columnas y proporciones, sin virtualización por alturas variables; scroll móvil y bytes del gesto descrito arriba; formatos no admitidos o por encima del presupuesto muestran icono de miniatura, conservando visor/descarga original; imágenes animadas conservan original para contenido. Búsquedas por encima de 10.000 coincidencias y sesiones prolongadas del visor necesitan otra medición antes de prometer escala mayor. No se cambian algoritmos globales ni se abre un rediseño.

## Cierre de recursos

Se reutilizaron ocho imágenes locales existentes: **cero builds o pulls Docker**. Retirados ocho contenedores, tres volúmenes y dos redes de la pila final; el intento inicial fallido también quedó retirado. Ningún servicio, volumen, red ni servidor web propio permanece. Producción, Docker/WSL y servicios de otras sesiones no se reiniciaron.

Eliminados 253.884.868 bytes de builds, scripts privados, estado de autenticación, credenciales, configuraciones, logs y temporales regenerables. Directorios del laboratorio: PostgreSQL 115.724.288 bytes, Storage 21.311.488; capas escribibles de contenedores 41.463.808 bytes, sin sumar capas compartidas de imágenes. Las imágenes preexistentes se conservan para sus otros usos. Solo quedan el código/pruebas y este informe con su JSON de evidencia.

Espacio Windows inicial→final: **C: 210.202.783.744→208.515.780.608 bytes; D: 236.685.918.208→236.674.822.144 bytes**. Son lecturas de las unidades, sujetas a actividad concurrente; retirar datos dentro de Docker no equivale a recuperar ese espacio del VHDX en Windows. No se compactó el VHDX.

<a id="cierre-cotidiano-segunda-intervencion"></a>

## Cierre cotidiano: segunda intervención — 2026-12-02

**Candidato de código nuevo: `f3ca5775a5b646d33a9ff8683b07e4ebcecf23d0`.** Files móvil alcanza 30,5 / 31,2 / 33,0 FPS en las tres repeticiones finales. Escritorio conserva 60,5 FPS. El código y las pruebas están en `f3ca5775a`; el commit que contiene esta ampliación conserva la evidencia y la transferencia. Sin push, publicación de paquetes, imágenes Docker nuevas ni despliegue.

Datos: [JSON completo](perf-f3/data/daily-close-2026-12-02.json), [traza móvil antes](perf-f3/data/daily-close-baseline-mobile.trace.json.gz), [traza móvil después](perf-f3/data/daily-close-candidate-mobile.trace.json.gz) y [cuadrícula móvil seleccionada](perf-f3/data/daily-close-files-mobile.png). Las trazas conservan tiempos, categorías y pistas; se retiraron argumentos, URLs, credenciales y rutas de máquina.

### Condiciones y límites

Comparación incremental contra `c8a399669b848c9d9e3365ce6451c8bd494cc1ca`, que ya contiene `6cd13c448` y `49e142b45`. No se volvió a ejecutar el corpus de 10.000 ni el histórico OCR de la primera intervención. Un único stack aislado, ocho imágenes locales reutilizadas, mismos límites de API/DB, Chromium 153.0.8010.12 y builds Vite de producción. Escritorio 1440×1000; móvil 390×844, DPR 1 y CPU ×4. Corpus: 1.000 archivos lógicos, mitad JPEG y mitad texto, doce originales sintéticos de 1280×960 repetidos entre filas. Inventarios: 1.000 activos y 1.000 medios; Catálogo: 1.000 productos; Compras y Calendario: 100 registros cada uno. No son documentos reales ni 1.000 fotografías únicas.

El scroll medido avanza 200 px por requestAnimationFrame durante 120 frames, con comprobaciones de desplazamiento real, tarjetas visibles e imágenes cargadas. La colección acumulada se inyecta desde páginas autorizadas para separar el scroll de la paginación; la carga incremental real se verifica aparte en Chromium. Se descartó un intento de gesto sintetizado que dejaba el scroll en cero: sus FPS de reposo no cuentan. Los gestos táctiles sí se probaron por separado mediante eventos táctiles reales de Chromium. Estas cifras describen la emulación, sin certificar un teléfono físico ni una sesión de horas. El p95 final de frame aún supera 33,3 ms: las tres medias superan 30 FPS, sin prometer 60 FPS móvil ni ausencia de frames lentos.

Los builds comparativos congelan Home y otros cambios ajenos en `c8a399669` para atribuir la mejora. Después se construyó y comprobó la composición del candidato `f3ca5775a`: frontend con las fuentes fijadas a ese SHA y API/Prisma/paquetes de servidor desde su archivo Git, montados sobre la imagen existente. Incluye Home H2/H3 ya commiteado; no incluye Home H3.1 (`18a4b7284`) ni el trabajo posterior de Mirai. No equivale a certificar las imágenes oficiales que Codex construirá.

### Files: perfil y corrección móvil

| Medida | Antes | Después |
|---|---:|---:|
| FPS móvil, tres repeticiones sin profiler | 19,4 / 17,0 / 15,8 | 30,5 / 31,2 / 33,0 |
| p95 de frame móvil, mismas repeticiones | 111,8 / 119,4 / 128,6 ms | 45,7 / 45,2 / 40,2 ms |
| FPS escritorio, sin profiler | 60,50 | 60,51 |
| p95 de frame escritorio | 20,1 ms | 17,7 ms |
| Tarjetas montadas al final del scroll móvil | 54 | 42 |
| Renderizados de FilesExplorer durante la traza | 41 | 0 |
| Renderizados de FilesTile durante la traza | 2.172 | 609 |
| Tareas largas durante la traza | 39 | 0 |

La traza con profiler da 20,5→29,5 FPS; su sobrecoste no se mezcla con las muestras sin profiler. Son invocaciones instrumentadas de componentes, no tiempos de React Profiler. Tiempos inclusivos de todo el gesto, solapados entre pistas: **Layerize 767→305 ms; Paint 514→470; RasterTask 428→412; UpdateLayoutTree 498→553; Layout 223→242; EventDispatch 78→67**. No mejoraron todos los subsistemas: la reducción principal está en composición y en evitar renderizados repetidos. Decode Image suma 2 ms en la traza inicial y no aparece como evento con duración en la final; IntersectionObserver compute 32,5→25,3 ms y notificación de ResizeObserver 2,5→1,1 ms. No fueron el coste dominante de esta muestra.

Quitar solo el blur en la ablación inicial dio 21,5 FPS; eliminar indiscriminadamente sombras, filtros, transiciones y animaciones dio 25,3. Esa evidencia no justificaba degradar todos los efectos. La corrección concreta:

- Un único menú contextual para la cuadrícula/mosaico, creado al abrirse; se mantienen los menús de lista y sus acciones.
- Estado del scroll dentro de `WindowedCollection`, celdas retenidas memoizadas y margen móvil de 350 px. El scroll deja de renderizar todo FilesExplorer.
- Contención de layout/pintura por celda y margen de recorte de 4 px para el foco. Se conserva el nodo de origen durante arrastre nativo o táctil fuera de la ventana.
- Solo en puntero táctil: controles casi opacos sin backdrop blur y miniaturas sin transición de opacidad. Se conservan dimensiones/calidad de miniaturas, sombras/captions de escritorio y todas las acciones.

Pasan selección, selección por área sobre filas desmontadas, teclado, pinch zoom, pulsación larga, arrastre táctil, menú, lista, zoom por rueda y visores. El mosaico conserva su geometría y no recibe una ventana de altura uniforme.

### Reutilización comprobada

`@runly/ui` incorpora `WindowedCollection` y aloja el hook/geometría antes locales de Files. `MediaGallery` usa la ventana solo en cuadrícula uniforme y **más de 200 elementos por grupo**; las colecciones pequeñas no añaden observadores de viewport. Tarjetas, tabla y masonry mantienen su disposición. `MediaThumb` conserva API y resolución; el visor de MediaGallery e ImageAssetCell se monta al abrirse y usa resolutores estables, con variantes para los vecinos.

Consumidores revisados: MediaGallery en InventoryMediaScreen; MediaThumb en FilesTile y FilesListRow; ImageAssetCell en RunlyTable, RunlyListView y RunlyCardView; utilidades de caché/lotes en FilesExplorer, FilesContentViewer y Catálogo. RunlyTable ya pagina: no se añadió virtualización a sus páginas pequeñas. Inventarios incorpora empresa y revisión de contenido en la identidad de sus miniaturas.

| Galería de Inventarios, 1.000 medios acumulados | Escritorio antes→después | Móvil antes→después |
|---|---:|---:|
| Tarjetas montadas | 1.000→42 | 1.000→27 |
| Elementos DOM de la página | 12.887→1.433 | 12.909→1.262 |
| Heap después de GC | 37,9→20,8 MiB | 40,1→20,9 MiB |
| Acumulación con Cargar más, incluida espera del driver | 2.633→1.831 ms | 13.612→2.991 ms |

Catálogo descargaba originales de 1280×960 para celdas pequeñas. Ahora utiliza ImageAssetCell, variantes de 96×96 y lotes acotados. Se mantienen `image_url` para consumidores existentes y las firmas/visores de tamaño completo. La normalización de columnas conserva las nuevas opciones opcionales de resolución y revisión.

La autorización permanece en **`catalog.products.read`**, sin exigir `files.assets.read`: los nuevos endpoints de imágenes solo resuelven portadas de productos habilitados, con producto y archivo habilitados en la empresa activa. IDs validados, lotes de 1–50 y variantes enumeradas. Un lector exclusivo de Catálogo ve sus portadas/visor, recibe 403 de Files y no obtiene archivos sin producto ni portadas de otra empresa. Files y Catálogo comparten una sola fábrica de previews por cliente Storage: caché máxima de 32 MiB/512 entradas y cola/decodificación acotadas; identidad, empresa, archivo, revisión y variante siguen separados, con autorización antes de consultar la caché.

En contextos nuevos, con las diez imágenes de la página cargadas: originales HTTP **4.074.915 bytes→0** en ambos dispositivos; respuestas de miniaturas por lotes **4.798 bytes escritorio / 5.218 móvil**. El móvil se desplazó hasta cargar también las filas inicialmente fuera de vista. Son transferencias de imágenes/lotes, no de toda la aplicación. El ahorro extremo depende de este corpus sintético y repetido; no se extrapola a fotografías únicas. La prueba comprueba diez miniaturas reales de 96 px y que el original solo se solicita al abrir el visor.

### Apertura, navegación repetida y recursos al salir

Un contexto nuevo por recorrido, ocho aperturas por recarga y 20 vueltas SPA por dispositivo, 168 observaciones: unos 4,3 minutos en escritorio y 5,5 en móvil para el candidato, incluido un minuto final en Home. Las recargas conservan la caché HTTP del recorrido; no son ocho navegadores con caché vacía. Files usa la carpeta de 100; Galería mide su página inicial en las transiciones y la acumulación de 1.000 por separado. Cada transición espera el contenido objetivo y dos frames; la espera posterior de 0,5/1 s no forma parte de «disponible». p50/p95 usan rango más próximo sobre 20 transiciones calientes. Recarga es una observación por módulo; no se atribuye causalidad a variaciones de módulos sin cambios.

Escritorio, milisegundos:

| Módulo | Recarga antes→después | Navegación p50 antes→después | p95 antes→después |
|---|---:|---:|---:|
| Home | 1200→1144 | 63→49 | 76→66 |
| Files (100) | 1070→1086 | 135→114 | 166→141 |
| Inventarios | 1062→1022 | 126→125 | 149→139 |
| Galería Inventarios | 999→984 | 86→80 | 107→86 |
| Compras | 1199→967 | 90→91 | 111→100 |
| Calendario | 1015→944 | 80→74 | 107→105 |
| Catálogo | 1007→996 | 88→80 | 130→122 |
| Module Builder | 1485→1590 | 52→50 | 65→56 |

Móvil CPU ×4, milisegundos:

| Módulo | Recarga antes→después | Navegación p50 antes→después | p95 antes→después |
|---|---:|---:|---:|
| Home | 4165→2942 | 147→150 | 325→222 |
| Files (100) | 4467→3513 | 503→419 | 731→504 |
| Inventarios | 4407→3610 | 546→476 | 803→737 |
| Galería Inventarios | 3910→2792 | 479→475 | 783→573 |
| Compras | 3330→2812 | 389→391 | 677→483 |
| Calendario | 2893→2811 | 296→277 | 512→380 |
| Catálogo | 3289→2806 | 501→340 | 806→454 |
| Module Builder | 3026→2721 | 197→168 | 307→203 |

API, p50/p95 en ms, 20 respuestas 200 por endpoint. «Después» corresponde también al código API fijado al SHA candidato; Home mide la proyección de módulos del runtime, no todo su renderizado.

| Proyección | Antes p50/p95 | Candidato p50/p95 |
|---|---:|---:|
| Home | 9,8/13,5 | 9,3/11,8 |
| Inventarios | 13,9/19,3 | 14,6/20,4 |
| Galería Inventarios | 10,4/20,5 | 9,2/10,6 |
| Catálogo | 15,1/17,8 | 14,5/16,0 |
| Compras | 11,7/21,0 | 12,2/23,7 |
| Calendario | 9,9/12,2 | 10,7/13,1 |
| Module Builder | 18,1/29,7 | 18,4/26,1 |

Se revisaron familias SQL y sus llamadas mediante pg_stat_statements. Los listados y la firma de portadas trabajan por lote; no se reprodujo un N+1 por fila en estos recorridos. Hay lecturas repetidas de permisos por petición —por ejemplo, 13 pares de consultas en la apertura de Inventarios, unos 6 ms agregados—; se conservan porque no dominan el coste y sirven a la autorización. No se cambió indiscriminadamente la caché, las suscripciones ni los algoritmos de otros módulos.

Al volver a Home y esperar 60 s: heap escritorio 29,2→28,8 MiB y móvil 28,9→28,6 MiB; listeners finales 1.357/1.356 en ambos builds, un WorkerGlobalScope y cero Object URLs pendientes. Durante el calentamiento el heap aumenta aproximadamente 25→29 MiB y después crece más lentamente; no se presenta como memoria completamente liberada ni como prueba de ausencia de fugas durante horas. El pico transitorio móvil de 1.376 listeners vuelve a 1.356 tras reposo. Los cuatro canales de usuario/empresa del shell permanecen, sin canales acumulados por cada módulo.

La composición exacta de `f3ca5775a` añade 8 aperturas y 8 transiciones por dispositivo, sin errores de página. Cuatro cambios A↔B por dispositivo pasan por los controles reales de escritorio y menú/diálogo móvil: 483–583 ms escritorio y 870–1.082 ms móvil, sin filas/imágenes de A en B y sin canales de la empresa anterior al volver a Home. Estas comprobaciones funcionales no sustituyen las comparaciones controladas de rendimiento ni certifican funcionalidades nuevas de Home H3.

### Module Builder y Module Trust

Builder: 100 entidades, 5.000 campos, cinco páginas con 50 componentes cada una; definición válida de unos 527 KB. Se midieron tres autosaves por recorrido, tres vueltas por Datos/Vistas/Páginas/General, serialización, commits React, carga del diseñador y validación real. Apertura móvil se repitió tres veces al resultar más lenta.

| Medida | Escritorio antes→después | Móvil antes→después |
|---|---:|---:|
| Nombre disponible, mediana (móvil n=3) | 1590→1588 ms | 3943→4492 ms |
| Autosave incluido debounce, mediana | 1344→1331 ms | 1459→1444 ms |
| Validación, acción y respuesta | 133→133 ms | 490→572 ms |

Serialización individual de la muestra principal: máximo 0,8→0,8 ms escritorio y 4,5→4,3 ms móvil; once serializaciones por recorrido. Commits React agregados 119→114 escritorio y 129→133 móvil. Pestañas calientes Datos/Vistas/Páginas/General: 115/97/82/65→116/97/83/63 ms escritorio; 559/351/231/171→529/351/242/174 ms móvil (medianas de tres visitas, incluida la primera). La primera apertura del diseñador escritorio fue 399→848 ms, siguientes 82→83; móvil 592→545, siguientes 213–231→213–242. La carga diferida se conserva.

**No se reclama una mejora de Builder:** su apertura móvil mediana subió de 3.943 a 4.492 ms y la validación mediana de 490 a 572 ms. No se aisló una causa nueva dentro de serialización, autosave o pestañas calientes que justificara modificar el editor; se entrega la variación observada. Todos los PATCH devolvieron la definición guardada y validación válida. El problema ya documentado del botón flotante que intercepta «Más acciones» móvil permanece; se usó teclado para medir validación y no se certifica ese click táctil. Sin rediseño ni cambios RME3.

Module Trust: módulo sintético de 100 archivos/~1 MB, hashing real y lecturas reales de registros de confianza/revocación, 20 comprobaciones frías y 20 dentro del TTL de bytes. p50/p95 **19,52/27,71 ms frío; 1,37/1,74 ms caliente**. Ambas fases hacen 40 lecturas de DB: se conserva la consulta de confianza/revocación. Verificación real Ed25519 (2.000 iteraciones): p50/p95 0,073/0,091 ms; bytes alterados y declaración modificada rechazados. Es una medición del verificador, no del arranque completo de un módulo. El stack usa el modo por defecto sin aislamiento de código de instalador, con Trust activo; los caminos de aislamiento/instalación se verificaron por separado en Linux. No se debilitaron firmas, revocación, hashes ni TTL.

### Verificación y transferencia a Codex

**73 pruebas unitarias/contratos dirigidos aprobados:** 60 de geometría, caché/previews, Files ACL/enlaces, ámbito Inventarios y portadas/estadísticas Catálogo; 9 de Trust/instalación en Linux; 3 de contrato de arranque en host; 1 de cancelación/compatibilidad SDK. El contrato que requiere el código worker se ejecutó en host, porque la imagen API reutilizada no contiene ese código. Cuatro flujos Chromium sin skips, repetidos contra la composición fijada al candidato. No se ejecutó la suite histórica completa del ERP.

También pasan ESLint de archivos propios, build de producción, `pnpm check:company-scope` y `pnpm check:privacy`. React Doctor 0.9.23: cero errores nuevos en archivos propios frente al padre; 13 avisos de exportaciones no componentes en el helper JSX existente. El análisis de archivos completos sigue señalando tres mutaciones de ref preexistentes en MediaGallery: no se presenta como un análisis global sin errores.

Comprobaciones reales adicionales: preview y URL firmada de un archivo restringido negados al usuario/empresa ajenos; descarga de bytes JPEG originales; mover a carpeta privada y compartir con un miembro autorizado; ZIP con cabecera PK; enlace público y revocación. OCR funcional: un PNG sintético procesado por el worker existente, una página/siete palabras y una coincidencia de búsqueda; perfil OFF y worker detenido al terminar. No se repitió el histórico OCR ni se modificó el worker por rendimiento. Selección y visores se comprueban contra imágenes cargadas, sin conformarse con placeholders.

- **Referencia a publicar:** código `f3ca5775a5b646d33a9ff8683b07e4ebcecf23d0`, que incorpora las optimizaciones anteriores y este cierre. Construir desde su archivo Git; HEAD puede contener trabajo posterior de otras sesiones. El RC anterior `a36c993be` y su registro no se modificaron.
- **Pendiente de push propio:** `f3ca5775a` y el commit de este informe/evidencia. Un fetch de lectura confirmó `origin/main=c8a399669`; en el candidato faltan allí `d1bfffe74`, `03ec8b22b` y `f3ca5775a`. Los dos commits de la primera intervención ya pertenecen a esa referencia remota. No se hizo push de ningún commit.
- **Paquetes compartidos:** este cierre cambia `@runly/ui`; la suma con la primera intervención cambia `@runly/ui` y `@runly/sdk` (publicación canónica `@runly-mx/ui` / `@runly-mx/sdk`). UI: ventana/hook/geometría, MediaGallery/MediaThumb, visor/caché, selección y ImageAssetCell/normalizador. SDK: cancelación opcional de Files/folders de `6cd13c448`; el candidato también incluye las adiciones SDK ajenas de Home H3. Se preservan firmas existentes y `image_url`; las opciones/revisiones nuevas son aditivas.
- **Imágenes:** la delta de rendimiento requiere reconstruir **api, worker y web**, porque sus contextos incluyen las fuentes modificadas. El candidato completo frente al RC anterior también requiere **content-worker** por el label de contrato incorporado en `7f8183c73`, ajeno a esta optimización. Backup, TTS, transcriber y DWG no cambian por estas optimizaciones. Cero imágenes construidas/publicadas durante esta sesión; las pruebas con fuentes montadas no certifican esos artefactos futuros.
- **Dependencias:** ninguna dependencia, lockfile, versión de paquete ni migración nueva por estas optimizaciones. Se reutilizan React, Radix, TanStack y Sharp existentes. El cambio raíz de package.json respecto al RC añade el comando de publicación del content-worker, sin modificar el lockfile.
- **Developer Hub:** inspección de solo lectura en `dd748f01ad1e99eaa1f97c46a10e505697f52220`; UI/SDK y el toolchain siguen fijados a `0.1.0-source.6640505d9e00299afe1d6efddfd6c5deba46296b`. Las interfaces RME3 y módulos existentes mantienen compatibilidad. Para consumir los exports nuevos, Codex debe publicar el conjunto coherente de paquetes desde el candidato y adoptar esas versiones en el toolchain/Hub antes de generar dependientes que los usen. No se adoptaron versiones inexistentes ni se editó el Hub.

No se publica ningún paquete, release, instalador, APK ni imagen y no se despliega producción. La transferencia prepara una referencia nueva; conserva las decisiones de publicación y los gates oficiales existentes.

### Recursos de esta segunda intervención

Un stack reutilizado durante todos los recorridos, con CPU/RAM limitadas, labels de propietario y logs rotados; sin reiniciar Docker ni WSL. Retirados **8 contenedores, 3 volúmenes, 2 redes y el servidor web**. Verificada ausencia de recursos y procesos propios. Servicios ajenos de Collabora y BuildKit conservados. Los cuatro archivos de evidencia final ocupan 2.239.496 bytes y se conservan para revisión.

Antes de retirar: 41.484.288 bytes de capas escribibles; volúmenes de Storage 10.788.864 bytes, configuración 126.976 y PostgreSQL 108.417.024 (bloques informados por du). Eliminados **462.814.425 bytes** de builds, archivo de fuentes, corpus regenerable, perfiles completos privados, credenciales, estados de sesión, configuraciones y logs. Se conservan las ocho imágenes preexistentes para sus otros usos; cero imágenes/capas nuevas construidas. Las capas compartidas de esas imágenes no se cuentan como bytes exclusivos de la sesión.

Solo permanecen código/pruebas, este informe, JSON agregado, dos trazas saneadas comprimidas y una captura sintética final para revisar el resultado. Espacio Windows inicial→final: **C: 208.292.741.120→206.251.470.848; D: 236.660.883.456→236.624.326.656 bytes**. Son lecturas sujetas a actividad concurrente y crecimiento/cachés del VHDX; no se atribuye la diferencia entera a esta sesión. El espacio liberado dentro de Docker no equivale a espacio recuperado por Windows. No se compactó el VHDX ni se trasladaron datos a otra unidad.
