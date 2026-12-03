# Runly: rendimiento cotidiano F3.3/F3.4 — 2026-12-02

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
