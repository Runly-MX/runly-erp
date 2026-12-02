# Cierre funcional de formatos — Content Intelligence V1

Revisión: 2026-12-01. **16/16 formatos verificados offline**, con datos sintéticos
conocidos; no se añadieron formatos ni se modificó el extractor. HEIC queda fuera
de esta tarea y permanece en la auditoría general de plataforma.

## Qué se ejecutó

Se llamó a `worker.extract` del código actual, montado de solo lectura sobre la
imagen local existente `runly-content-stage4c:candidate` (ID
`sha256:ee760a3b05a2fccddb242844b04b5f094a695de28e6bd5f76b3b39dcfb185ce5`).
El `worker.py` incorporado en esa imagen es anterior: se usaron sus herramientas
nativas ya disponibles y **el worker actual montado**, sin construir otra imagen.
Esto verifica el extractor actual con ese entorno, no certifica una imagen de
release nueva. El SHA-256 de la fuente probada se conserva en `offline.json`.

Una ejecución secuencial: calidad `balanced`, idiomas `spa+eng`, una CPU, memoria
512 MiB, máximo 16 megapíxeles y 10 páginas por archivo; red deshabilitada,
filesystem de solo lectura y `/tmp` de 128 MiB. Se comprobaron todos los términos
esperados, ausencia de términos que solo existen en imágenes incrustadas, origen
digital/OCR por unidad, referencias exactas, numeración de unidades, coordenadas
en páginas OCR y ausencia de coordenadas inventadas en extracción digital.

Los 16 archivos suman **344 127 bytes** y se generan con
`apps/content-worker/verify_formats.py`; no se conservan binarios regenerables.
Cada formato contiene términos exclusivos ausentes de su nombre y un término
compartido para la futura búsqueda combinada. Los tiempos son una observación
por archivo (no un benchmark ni una promesa de latencia); incluyen extracción y
OCR cuando corresponde, sin subida, colas ni base de datos.

## Matriz de resultados

En la columna «Indexación», **apta** significa: texto real obtenido y MIME admitido
por `supportedFile`, comprobado con la política actual. **La persistencia y búsqueda
por API no se ejecutaron en esta revisión**; no se confunde aceptación offline con
indexación end-to-end.

| Formato | Soportado | Extracción real | Resultado comprobado | Referencias disponibles | Limitaciones del alcance actual | Tiempo | Indexación |
|---|---|---|---|---|---|---:|---|
| JPEG | Sí | OCR | Término exclusivo y serie exactos; coordenadas y canvas | Imagen 1 | Depende de enfoque, resolución y límites; no garantiza exactitud universal | 0.6490 s | Apta para texto OCR |
| PNG | Sí | OCR | Término exclusivo exacto; coordenadas y canvas | Imagen 1 | La prueba es una etiqueta sintética legible | 0.5233 s | Apta para texto OCR |
| WebP | Sí | OCR | Término exclusivo exacto; coordenadas y canvas | Imagen 1 | WebP estático; no se ensayó animación | 0.4796 s | Apta para texto OCR |
| TIFF | Sí | OCR | Ambos términos exclusivos en dos fotogramas, con coordenadas | Imagen 1, Imagen 2 | Sujeto a `maxPages`, `maxPixels` y tamaño | 0.9868 s | Apta para texto OCR de ambas unidades |
| PDF digital | Sí | Directa por página | Dos páginas; ambos términos exclusivos; sin OCR | Página 1, Página 2 | Se usa el texto disponible; no se inventan cajas OCR | 0.0439 s | Apta para texto digital |
| PDF escaneado | Sí | OCR por página | Dos páginas; ambos términos exclusivos; coordenadas y canvas | Página 1, Página 2 | Rasterización y OCR sujetos a límites y calidad | 4.0095 s | Apta para texto OCR de ambas páginas |
| PDF híbrido | Sí | Digital + OCR por página | Tres páginas: digital, OCR, digital; términos y orígenes exactos | Página 1, Página 2, Página 3 | En la página 3, que contiene texto e imagen, solo se extrae el texto digital; el término de la imagen no aparece | 1.9739 s | Apta para lo extraído; no para el texto omitido de la imagen de página 3 |
| DOCX | Sí | Directa de XML del paquete | Dos párrafos, dos celdas de tabla, encabezado y pie; todos los términos presentes | Documento, Encabezado, Pie de página | No pagina como Word; texto y filas de tablas se agrupan, sin layout ni coordenadas; imagen incrustada sin OCR | 0.0056 s | Apta para texto directo |
| XLSX | Sí | Directa de XML del paquete | Equipos y Almacen; cadena compartida, inline, número 1250.5, booleano y resultado cacheado 623 | Nombre de hoja; B2, C2, D2, E2 y A3 en el texto | No calcula fórmulas; fórmula sin caché y celda con error omitidas; no interpreta formatos de presentación; imagen incrustada sin OCR | 0.0007 s | Apta para valores extraídos; no para fórmulas sin caché |
| PPTX | Sí | Directa de XML del paquete | Texto exclusivo de dos diapositivas | Diapositiva 1, Diapositiva 2 | Sin layout ni coordenadas; no se verificaron notas de presentador; imagen incrustada sin OCR | 0.0005 s | Apta para texto directo |
| TXT | Sí | Directa UTF-8 | Término exclusivo íntegro | Documento | Sin referencias de línea; codificaciones distintas de UTF-8 no se certifican | 0.0017 s | Apta para texto directo |
| CSV | Sí | Directa UTF-8 | Cabecera, separadores y valores conservados | Documento | No genera referencias por celda/fila ni tipos de tabla | 0.0001 s | Apta para texto directo |
| Markdown | Sí | Directa UTF-8 | Término y sintaxis `#`/`**` conservados | Documento | No renderiza Markdown ni estructura referencias por sección | <0.0001 s | Apta para texto directo |
| JSON | Sí | Directa UTF-8 | Claves y valores conocidos presentes | Documento | Se lee como texto; no crea referencias JSONPath ni valida el esquema | <0.0001 s | Apta para texto directo |
| XML | Sí | Directa del árbol XML | Contenido textual de elementos presente | Documento | No devuelve XPath ni atributos como texto; XML con DTD/entidades se restringe | 0.0001 s | Apta para texto de elementos |
| SVG | Sí | Directa del árbol XML | Ambos nodos de texto presentes; término de imagen raster incrustada ausente | Documento | No rasteriza ni hace OCR de imágenes/curvas; no devuelve coordenadas visuales | 0.0004 s | Apta para nodos de texto; no para píxeles/curvas |

La evidencia completa por unidad, fuentes, referencias, términos, ausencias y
tiempos está en [offline.json](offline.json). No contiene datos empresariales ni
fotografías reales. Los paquetes Office incluyen relaciones e imágenes reales
de prueba; los términos de estas imágenes no se duplican en XML, nombre ni alt.
La apertura/renderizado del paquete en Word/Excel/PowerPoint no fue una prueba
de esta ronda; lo comprobado es su lectura por el extractor actual.

## Límites funcionales confirmados

**Las imágenes incrustadas en DOCX, XLSX y PPTX no reciben OCR.** El motor extrae
texto de sus partes XML y omite los términos presentes exclusivamente en píxeles.
No es equivalente a OCR del documento visual completo. Lo mismo ocurre con la
imagen raster incrustada en SVG.

**PDF híbrido se decide por página.** Una página sin texto se reconoce por OCR;
una página con texto digital no recibe además OCR de las imágenes de esa misma
página. La prueba incluye ambos tipos y una tercera página mixta. Su estado
actual no advierte específicamente esta omisión: el documento puede terminar
como completo según el contrato existente aun sin leer esos píxeles. Se registra
como límite explícito; no se reconstruye el extractor ni se amplía OCR en V1.

Las referencias Office son documento/encabezado/pie, hoja/celda y diapositiva;
no son coordenadas ni páginas físicas calculadas por una suite Office. Las
fotografías y páginas OCR sí incluyen palabras ubicadas sobre un canvas. Los
formatos de texto no aportan geometría visual.

No se encontraron defectos de extracción que requirieran una corrección de
producción en los casos solicitados. Admitir un MIME no implica OCR automático:
siguen aplicando las políticas de instancia y empresa, permisos, límites y
estado del worker. El resultado offline no prueba la configuración de otra
instalación ni su adopción.

## Una integración conjunta preparada, sin levantar infraestructura

Entrada única: `scripts/content-certification/vertical-closure.mjs`.
`--plan` no hace I/O de infraestructura; `--run` exige el laboratorio existente,
reservado, encendido, con API/Storage/DB y worker de la revisión candidata,
fidelidad verificada y UI loopback. No arranca ni detiene servicios, no crea
redes/volúmenes y no reutiliza la infraestructura de Developer Hub como ERP.

Secuencia preparada:

1. Validar las cinco fotos autorizadas y sus términos esperados, antes de tocar
   políticas; rechazar fotos ausentes, duplicadas y archivos fuera del límite.
2. Generar los mismos 16 documentos sintéticos de la aceptación offline,
   subirlos junto con las cinco fotos a la API real de Archivos, todos con
   procesamiento apagado y nombres neutros sin el término buscado.
3. Habilitar procesamiento e histórico una vez, filtrar por el intervalo de
   creación de la prueba, esperar las 21 entradas y verificar su procesamiento
   histórico por prioridad y finalización del descubrimiento.
4. Consultar páginas por API, comparar términos, orígenes y referencias; buscar
   cada archivo por su contenido y reunir formatos digitales y OCR en una misma
   búsqueda del término común. Comprobar también el filtro de búsqueda OCR.
5. Abrir en navegador PNG, PDF escaneado y las cinco fotografías reales desde
   resultados de búsqueda; comprobar resaltado y panel de texto reconocido.
   Office se comprueba por API y referencias, sin abrir sesiones de edición.
6. Cerrar navegador, cancelar el histórico propio, eliminar solo los uploads
   propios, verificar ausencia de sus filas y objetos de Storage y restaurar
   ambas políticas. Si la limpieza falla se registra y la ejecución falla;
   nunca se purgan datos ajenos. Los uploads Office sin versiones se retiran de
   forma acotada en el laboratorio porque la API conserva objetos de recuperación
   al eliminarlos; una foto original local nunca se modifica ni elimina.

La salida real irá a `.artifacts/content-intelligence/format-closure/joint-result.json`
(privada, no versionada). No publica texto ni rutas de fotos, no conserva copias
locales de las originales y no genera capturas redundantes.

Preparación comprobada:

Pasaron 11 pruebas unitarias dirigidas (políticas, normalización de búsqueda y
precondiciones de la integración), la revisión de sintaxis de Node y el control
de privacidad. También se ejecutó `--emit-fixtures` dentro del entorno offline y
se comprobaron los 16 MIME admitidos, sus SHA-256 y la ausencia de términos
esperados en los nombres de archivo. Esto comprueba la preparación; no sustituye
la ejecución de la integración.

```sh
node scripts/content-certification/vertical-closure.mjs --plan
node --test scripts/content-certification/vertical-closure.test.mjs
```

Para la ejecución conjunta posterior, usar las variables `CI_CONTENT_*` del
runbook de certificación, más `CI_CONTENT_SHARED_APPROVED=1`,
`CI_CONTENT_RUNNING_WORKER`, `CI_CONTENT_UI_URL` y
`CI_CONTENT_PHOTO_MANIFEST`. El manifiesto privado tiene esta forma (cinco
entradas, cada una con sus términos realmente legibles):

```json
{"photos":[{"path":"photos/01.jpg","mimeType":"image/jpeg","terms":["SERIECONOCIDA222"]}]}
```

Las rutas relativas se resuelven desde el directorio del manifiesto. No colocar
el manifiesto ni las originales en Git. El ejemplo de una entrada describe la
estructura y debe completarse con las cinco fotos anteriores, sin sustituirlas
por sintéticas. Después de los preflights de infraestructura/almacenamiento y
coordinación de AGENTS.md:

```sh
node scripts/content-certification/vertical-closure.mjs --run
```

**Estado de integración: preparada, no ejecutada.** No había laboratorio ERP de
Content Intelligence activo/autorizado en ejecución. No se dispuso de una ruta
confirmada a las cinco fotografías anteriores y su verdad conocida; se solicitó
esa referencia privada. No se levantó un laboratorio ni se afirma aprobación de
API, búsqueda combinada, visor o histórico en esta ronda.

## Recursos y cierre

Presupuesto adicional máximo: 5 GiB. Datos de entrada sintéticos: 0.33 MiB;
temporales offline limitados a 128 MiB en tmpfs. Se reutilizó una imagen local,
sin pull, build, instalación ni nueva capa de imagen. El proceso offline se
ejecutó con `--rm`, red `none`, límites y rotación de logs; se verificó que su
contenedor ya no existe. No quedaron volúmenes, redes ni binarios generados.
Se conserva únicamente el generador/prueba, la integración preparada y la
evidencia sintética final (unos 60 KiB). El segundo proceso de generación para
verificar las entradas de integración también terminó con `--rm`; se verificó
que no queda ningún contenedor propio de formatos. El registro de sesión queda cerrado
dentro de `.git`, sin versionar. No se hizo push ni despliegue.

No se ejecutaron suites completas del ERP, benchmarks generales, corpus Extended,
soak, ni pruebas adicionales de HEIC. Los conteos de espacio libre inicial/final
se entregan en el cierre de la tarea; no representan bytes exclusivos de otras
sesiones ni espacio recuperado por compactación de VHDX.
