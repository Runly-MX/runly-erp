# Publicación de rendimiento cotidiano — 2026-12-03

**Código y artefactos publicados: `d7936207a89fa29710afb93349edfa9a48057795`.**
Estado: **distribuible para actualización manual, con las condiciones de aceptación anteriores vigentes**. ERP y Developer Hub no se desplegaron. No se movieron etiquetas `latest`, no se modificó la configuración OCR de ninguna instancia y no se creó una etiqueta Git de actualización.

Evidencia: [validación y digests](data/performance-2026-12-03.json), [manifiesto oficial de paquetes](data/performance-shared-d7936207a89f.manifest.json) e [informe de rendimiento previo](../audits/RUNLY_PERFORMANCE_DAILY_RESULTS.md). Las cifras anteriores de FPS, DOM y OCR se conservan con sus condiciones originales; esta publicación repite las verificaciones dirigidas, no el corpus de 10.000 ni el histórico OCR.

## Integración

Al comenzar, `main` y `origin/main` coincidían en `25dc02d9f`. Los commits `6cd13c448`, `49e142b45`, `f3ca5775a` y `25dc02d9f` ya estaban integrados y publicados en Git; no se repitieron ni se revirtieron. Esa base también contiene Home H3.1 (`18a4b7284`), posterior al candidato original.

`d7936207a` añade únicamente la sincronización generada del contrato de exports del Dev Kit y la actualización de la fixture de selección de imágenes para contemplar Content Worker. Corrige los dos fallos de contratos observados en Actions; las comprobaciones siguen activas. No cambia código funcional del Builder ni contratos RME3. La regeneración no modifica los archivos del payload del instalador ni su versión `2026.12.02.3`.

Las fuentes de builds y pruebas se fijaron al SHA definitivo mediante archivo Git; los cambios de otras sesiones no entraron en el contexto. Home H4/MirAI (`dfa4ca9c9`) y H5/Pulse (`3eaf4ea65`), commiteados localmente después de fijar esta publicación, se preservaron y no se publicaron por esta sesión. No hubo stash, ramas, worktrees, clones locales adicionales, force push ni PR.

## Validación y Builder

- **61 pruebas dirigidas** de geometría/virtualización, cachés y expiración, previews, permisos/visibilidad/enlaces Files, ámbito de Inventarios, portadas/estadísticas de Catálogo y cancelación/compatibilidad SDK: aprobadas.
- **4 pruebas de contratos** del Dev Kit y selección/copia de fuentes en Docker: aprobadas tras corregir la exportación y fixture.
- **4 flujos Chromium sin skips**, primero con fuentes fijadas y después sobre API/web de las imágenes oficiales: desplazamiento/teclado/zoom; selección/pinch/menú/arrastre táctil; selección de 1.000 medios a través de filas desmontadas y visor de Inventarios; miniaturas de Catálogo agrupadas y original solo al abrir el visor. Imágenes realmente cargadas, sin aceptar placeholders.
- API real: lector exclusivo de Catálogo conserva portadas/visor sin permiso general Files; empresa ajena y archivo sin producto se rechazan; preview restringido se niega al otro usuario/empresa también después de calentar la caché del propietario. Descargas JPEG y ZIP verificadas. URL Storage válida con vigencia de una hora y URL correctamente firmada pero expirada rechazada por la comprobación de `exp`.
- Las imágenes reales conservan autosave con lectura posterior y diseñador COMPOSED en escritorio/móvil. API y proceso de prueba worker ejecutan con UID 10001; el código del worker no resulta escribible por ese usuario. Revisión OCI remota y digest coinciden con el SHA/build local. Esta prueba no certifica todas las tareas del daemon worker.

La compatibilidad OCR reutiliza la evidencia real anterior y los contratos dirigidos: no cambiaron sus fuentes, se reutiliza la imagen Content Worker publicada y no se inició un worker OCR ni se alteraron perfiles de instancias existentes. Los controles de confianza, permisos, revocación y aislamiento no se desactivaron. Security Gates y Quality Gates de release pasan sobre el SHA definitivo.

### Comparación dirigida del Builder

Misma API/DB/shell publicados y definición válida de **100 entidades, 5.000 campos y cinco páginas COMPOSED de 50 componentes**, 532.940 bytes. Móvil Chromium 390×844, DPR 1, CPU ×4, contexto nuevo por muestra. El control restaura exclusivamente la UI de la segunda intervención a su padre `03ec8b22b`; los siete archivos concretos quedan en el JSON. Ambas variantes comparten las demás fuentes de `d7936207a`, incluidas las funcionalidades posteriores ya publicadas.

Se alternó el orden control/candidato en ocho parejas. La pareja cero se excluye por calentamiento y comprobaciones unitarias concurrentes; se conserva en los datos. Las siete parejas válidas posteriores se ejecutaron secuencialmente, esperando Nombre, desaparición de la cubierta y dos frames.

| Apertura móvil | Control | Candidato |
|---|---:|---:|
| Mediana, siete muestras válidas | 3.232 ms | 3.308 ms |
| Rango | 3.165–3.383 ms | 3.203–3.589 ms |
| Diferencia mediana por pareja | — | +14 ms |

**No se reproduce la regresión de unos 550 ms atribuible a la optimización** observada en la comparación anterior de 3,94→4,49 s. Los resultados son compatibles con variación de arranque; no demuestran coste cero. Autosave persistió en ambas variantes. No se modificó ni rediseñó Builder. El problema anterior del botón flotante que intercepta «Más acciones» móvil permanece como limitación conocida; no se certifica ese click táctil.

## Paquetes oficiales y Developer Hub

Versión exacta común: **`0.1.0-source.d7936207a89fa29710afb93349edfa9a48057795`**.

| Paquetes publicados en GitHub Packages | Alcance |
|---|---|
| `@runly-mx/ui`, `@runly-mx/sdk` | Cambios funcionales de rendimiento; UI incorpora además el PDFViewer OCR ya existente en las fuentes |
| `@runly-mx/core`, `@runly-mx/module-engine`, `@runly-mx/module-compiler`, `@runly-mx/preview-runtime`, `@runly-mx/studio-interchange`, `@runly-mx/website-blocks` | Cierre obligatorio del toolchain: dependencias exactas y procedencia uniforme |

Solo UI/SDK tienen diferencias de código frente a `6640505`. El publicador y el consumidor actuales exigen el conjunto completo y un mismo SHA; publicar/adoptar una mezcla parcial requeriría cambiar ese contrato. Se usó el workflow oficial protegido, primero preparación, revisión del manifiesto y después publicación con GITHUB_TOKEN nativo. No se borró ni sobrescribió ninguna versión; SHA-512, inventarios, exports y dependencias exactas quedaron verificados. Se actualizó el dist-tag `source`, no `latest`. No cambió el lockfile de dependencias externas del ERP.

**Hub adoptado y publicado en Git: `60aa9ec72e6d86a139ad6e8932bdb3dc84a9cf55`.** Se incorporaron solo nueve archivos generados por el procedimiento oficial: manifiestos, tres locks, identidad de Playground y snapshot de exports. Tres instalaciones frozen con stores vacíos, contratos, build y la comprobación posterior del commit pasan en Actions. Las pruebas dirigidas de SDK/UI, registry, compatibilidad, Studio y Playground/COMPOSED —incluido Chromium— suman **65 aprobadas, cero fallos, cero omisiones**. Se conservan aliases Atlas y RME3.

El Hub permanece sin desplegar. No se duplicaron instalaciones locales. El comprobador global de privacidad del ERP aplicado al Hub detecta hallazgos heredados fuera de esta adopción; no se presenta como revisión global limpia. Los nueve archivos cambiados se verificaron con la misma política: **cero hallazgos**. No se amplió el alcance a sanear documentación o configuración histórica del Hub.

## GitHub Actions

| Verificación | Estado | Ejecución |
|---|---|---|
| ERP Quality Gates, tier release, sin suite histórica completa | PASS | [47094631332](https://github.com/Runly-MX/runly-erp/actions/runs/47094631332) |
| ERP Security Gates | PASS | [47094601364](https://github.com/Runly-MX/runly-erp/actions/runs/47094601364) |
| Preparación oficial de paquetes | PASS | [47094637658](https://github.com/Runly-MX/runly-erp/actions/runs/47094637658) |
| Publicación oficial protegida | PASS | [47096228902](https://github.com/Runly-MX/runly-erp/actions/runs/47096228902) |
| Adopción limpia del Hub | PASS | [47096710715](https://github.com/Runly-MX/runly-developer-hub/actions/runs/47096710715) |
| Hub: instalación limpia del commit adoptado | PASS | [47097647205](https://github.com/Runly-MX/runly-developer-hub/actions/runs/47097647205) |
| Hub: 65 pruebas dirigidas | PASS | [47097652953](https://github.com/Runly-MX/runly-developer-hub/actions/runs/47097652953) |

Quality Gates incluye lint, privacidad, ámbito de empresa, dependencias, UUID, esquema, contratos, build web, presupuestos de fuente/bundle y seguridad. No se repitieron las suites históricas completas ni se dieron por cerradas sus condiciones anteriores. No existe workflow CI de publicación Docker en este repositorio: se reutilizó `infra/docker/release-selective.mjs`, que archiva el SHA exacto y rechaza sobrescribir sus tags, con el constructor existente.

## Imágenes y rollback

Registro `docker.io/raulbellosom/runlyerp`, plataforma **linux/amd64**, igual a la distribución anterior. Solo se reconstruyeron API, worker y web. Content Worker no tiene cambios de inputs frente a la publicación vigente; backup, DWG, TTS y transcriber tampoco requieren reconstrucción por esta intervención.

| Imagen / tag nuevo | Digest publicado | Digest anterior de `latest` |
|---|---|---|
| `api-d7936207a89f` | `sha256:1b8e43bb2aec2a6de2662fd789a8f8f0e980bcc9f5486fd4724e3b55cc6d8f36` | `sha256:9dca8defa220af21bf9ce5d5ea9fb0b2f6a3271e4a1fe09ea47e8dd52296c603` |
| `worker-d7936207a89f` | `sha256:0624acc3975bfad29305a015f8b5ea24906b4d30081b930f7dac1d28bc3ce0be` | `sha256:099d44df8339acea4a5844e8417e8f13aeb0ab683f12b35f6beb971037c675b4` |
| `web-d7936207a89f` | `sha256:8d7546f8e9f9b4d2b3182ef3de716e15141283f53429ec51fdbff07a67dda916` | `sha256:7d04b74215d59727165a34af391d61fa9a5c31a324883513eb0135c74913ef1c` |

Los anteriores se conservaron además como `api-before-perf-d7936207a89f`, `worker-before-perf-d7936207a89f` y `web-before-perf-d7936207a89f`, verificando igualdad de digest. Los tags nuevos no activan los instaladores, que por defecto usan `latest`; no hay pull periódico/Watchtower en el mecanismo revisado. **Todos los `latest` quedan intactos**. Content Worker vigente se conserva en `sha256:c30d236af991510ba916b7b03ed23d4090e30443b526887b26b936fb5f6316d9`.

Estos digests anteriores son los observados en el registro, no prueba de la versión activa en producción. El registro oficial local de `release-selective` queda conservado para trazabilidad y rollback. Las tres imágenes reales se probaron antes de retirar sus copias locales; sus versiones distribuidas permanecen en el registro.

## Actualización manual

ERP, después de identificar y registrar la versión efectiva de cada instancia, respaldar DB/Storage y cumplir las aceptaciones aplicables:

1. Conservar los digests y archivos de configuración actuales. No cambiar perfiles, políticas ni variables OCR; conservar la imagen Content Worker y las otras imágenes no afectadas.
2. Fijar API, worker y web a `raulbellosom/runlyerp@<digest publicado de la tabla>`. En instalación externa: `RUNLY_API_IMAGE`, `RUNLY_WORKER_IMAGE`, `RUNLY_WEB_EXTERNAL_IMAGE`. En local: `RUNLY_API_LOCAL_IMAGE`, `RUNLY_WORKER_IMAGE`, `RUNLY_WEB_LOCAL_IMAGE`.
3. Desde el directorio de la instalación, usar `RUNLY_INSTALLER_REF=d7936207a89fa29710afb93349edfa9a48057795 ./update-external.sh` o `./update-local.sh` según el modo. Esta sesión no ejecutó esos comandos en ninguna instancia existente.
4. Comprobar health, login, empresa, Files/Inventarios/Catálogo, visores/descargas, OCR con su configuración existente y autosave. No hay migraciones nuevas respecto a la publicación previa revisada. Para rollback, restaurar los digests registrados y seguir el procedimiento del instalador/RC; no eliminar datos ni revertir migraciones aplicadas a ciegas.

Hub: el propietario puede actualizar su checkout de operador mediante avance normal a **`60aa9ec72e6d86a139ad6e8932bdb3dc84a9cf55`** y ejecutar el procedimiento existente `sudo pnpm prod:update`, con su configuración y credencial externa de lectura de paquetes. Ese procedimiento realiza build, backup/maintenance y smoke; no se ejecutó aquí. La adopción y sus locks ya están publicados y verificados, sin tareas ordinarias pendientes de generación.

Se conservan las condiciones del [RC anterior](RUNLY_RC_2026-12-02.md): ensayo de actualización desde la versión real, pruebas físicas, revisión jurídica/inventarios y aceptación de clientes externos, así como las compuertas de Content Intelligence que sigan pendientes. Esta publicación no certifica producción ni revoca decisiones operativas posteriores sobre OCR. Tampoco resuelve el click móvil del footer de Builder. No se abrió otro programa de optimización.

## Recursos

Un único stack aislado, reutilizado para A/B y pruebas de imágenes. Retirados 8 contenedores, 3 volúmenes y 1 red; efímeros de migración/seed y comprobación worker con `--rm`. Capas escribibles al cierre: 745.472 bytes; volúmenes 86.016 / 126.976 / 107.237.376 bytes. Cero procesos/servicios propios permanecen. Imágenes previas y servicios de otras sesiones intactos.

Se construyeron/publicaron tres imágenes; sus tags locales se retiraron al terminar. Tamaños lógicos API/worker/web: 2.577.767.446 / 2.545.862.224 / 281.666.996 bytes, con capas compartidas que no se suman como espacio exclusivo. El constructor preexistente y su caché administrada por GC se conservan; no hubo prune global, constructor nuevo, reinicio Docker/WSL ni compactación.

Eliminados 955.126.250 bytes lógicos de fuentes archivadas, tarballs, builds, credenciales y estados sintéticos, corpus, logs y drivers regenerables. Se conservan únicamente este informe, JSON de validación, manifiesto publicado y el pequeño registro oficial de release. Las imágenes y referencias de rollback se conservan en el registro para distribución/restauración.

Espacio Windows inicial→final: C **201.542.430.720→194.597.347.328**, D **236.619.591.680→236.462.297.088 bytes**. Lecturas sujetas a actividad concurrente; liberar capas/volúmenes dentro del VHDX no implica recuperar esos bytes en Windows. No se atribuye toda la diferencia a esta sesión.
