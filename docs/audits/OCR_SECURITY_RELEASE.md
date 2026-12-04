# OCR neuronal: cierre de seguridad y publicación

Este informe sustituye el bloqueo de
publicación descrito en [OCR_NEURAL_FINAL.md](OCR_NEURAL_FINAL.md), conservando
sus mediciones funcionales y límites del corpus. No se accedió ni desplegó en el VPS.

## Estado por área

| Área | Resultado |
|---|---|
| OCR funcional | Cerrado para el corpus evaluado; algoritmo, modelos y perfiles sin cambios en esta intervención. |
| Seguridad del worker neuronal | Sin críticos; los cinco altos registrados de Expat tienen corrección comprobada. Quedan 7 medios y 59 bajos del escáner. |
| Seguridad de plataforma | Sin críticos; los dos altos registrados están corregidos por Alpine estable. Persisten avisos medios/bajos, enumerados sin exclusiones. |
| Compatibilidad operativa | Pruebas dirigidas de imágenes, ACL, protocolo, publicación atómica e Installer aprobadas. Actualizar Installer antes de usar las nuevas imágenes. |
| Publicación | Cuatro imágenes publicadas y verificadas en registro, con tags inmutables, `latest` y referencias anteriores conservadas. |
| Instalación real | Pendiente de ejecución por el propietario. No se certifica una actualización/restauración en su VPS. |
| Limpieza | Laboratorio retirado; archivos regenerables pendientes por rechazo de revisión automática. No se declara cerrada la limpieza. |

## Comparación de seguridad

Docker Scout 1.24.0, plataforma `linux/amd64`. La comparación inicial recoge
CRITICAL/HIGH; el escaneo final de los digests publicados recoge **todas** las
severidades. No se usaron listas de exclusión, filtros VEX ni supresiones.
El inventario de paquetes del scanner no garantiza identificar dependencias
JavaScript dentro de bundles estáticos. Por eso el parche Fabric se verificó
también sobre su fuente y salida SVG; la cifra del escáner Web no certifica
por sí sola todo el código del navegador.

| Imagen | Críticos antes → después | Altos antes → después, sin ocultar backports | Medios finales | Bajos finales |
|---|---:|---:|---:|---:|
| API | 8 → 0 | 104 → 2 | 9 | 7 |
| Worker general | 8 → 0 | 104 → 2 | 9 | 7 |
| Web | 1 → 0 | 8 → 2 | 0 | 1 |
| Content Worker | 0 → 0 | 2 → 5 | 7 | 59 |

API y worker compartían los mismos 112 avisos iniciales. La unión inicial de
las cuatro imágenes es **113 advisories únicos: 8 críticos y 105 altos**.
La unión final es **90: 0 críticos, 7 altos, 16 medios y 67 bajos**. Los siete
altos finales tienen corrección comprobada abajo. No se compara el total 113
con 90 como una reducción porcentual: el alcance de severidades es distinto.
La tabla completa de versiones, correcciones declaradas, imágenes y exposición
está en [OCR_SECURITY_ADVISORIES.md](OCR_SECURITY_ADVISORIES.md); los datos,
digests y hashes SHA-256 de los SARIF originales están en
[OCR_SECURITY_RELEASE.json](OCR_SECURITY_RELEASE.json).

Los 112 avisos de API/worker ya estaban en las imágenes publicadas y eran los
mismos que bloqueaban la candidata OCR anterior. No fueron introducidos por el
reconocimiento neuronal. El cambio de distribución del Content Worker añade
cinco avisos de identificación de Expat, aunque el binario incorpora las
correcciones; no se presentan como cinco fallos nuevos sin corregir. No se
infiere que los avisos medios/bajos sean nuevos: no se midió su baseline completo.

### Altos que el escáner sigue registrando

* **CVE-2026-107891, musl:** instalado `1.2.6-r3`; Alpine 3.24 marca esa versión
  como corregida. Scout pide `1.2.6-r6`, correspondiente a edge. La receta
  estable incluye el parche y su entrada `secfixes`.
  [Aviso oficial](https://security.alpinelinux.org/vuln/CVE-2026-107891),
  [receta estable](https://raw.githubusercontent.com/alpinelinux/aports/3.24-stable/main/musl/APKBUILD).
* **CVE-2026-140044, busybox:** instalado `1.37.0-r32`, corregido en 3.24;
  Scout pide `1.38.0-r9` de edge. Además, el componente afectado
  `busybox-extras-openrc` y su servicio httpd no están instalados.
  [Aviso oficial](https://security.alpinelinux.org/vuln/CVE-2026-140044),
  [receta estable](https://raw.githubusercontent.com/alpinelinux/aports/3.24-stable/main/busybox/APKBUILD).
* **Expat:** CVE-2026-117610, CVE-2026-118370, CVE-2026-137992,
  CVE-2026-141595 y CVE-2026-141596. Paquete instalado
  `2.11.0+git20261202.c878885+runly.1`, snapshot upstream
  `c878885fe8fbee8b63ab2d7068be70c83cd7f1b4`. Tanto el enlace nativo como
  pyexpat usan la biblioteca corregida; se conservaron procedencia, pruebas
  upstream y comprobaciones de enlace. SHA-256 del binario publicado:
  `2b940970b3dc31b29501fb8a895d822281dada2ea28c9a767272f898c287785e`.
  [Snapshot oficial](https://github.com/libexpat/libexpat/tree/c878885fe8fbee8b63ab2d7068be70c83cd7f1b4).

Se conservaron los reportes crudos, recetas y comprobantes privados; los hashes
publicados permiten contrastarlos. Estos avisos se clasifican como corregidos
por evidencia del proveedor/binario, sin modificar lo que muestra Scout.

### Cambios realizados

* Bases Node 22 y nginx fijadas por digest; actualización de paquetes en la misma
  rama estable. No se cambió a Alpine edge para satisfacer la comparación de versiones.
* API/worker instalan solo el cierre de producción del backend. La instalación
  anterior conservaba dependencias de desktop/desarrollo porque `pnpm prune`
  en la raíz no las retiraba. Se conserva explícitamente `@runly/website-blocks`,
  requerido por las plantillas que sirve la API.
* npm, npx, Corepack y pnpm eliminados del runtime. Migración, seed y procesos
  arrancan con Node directo; Installer reconoce el contrato `node-1`, mantiene
  el preflight sin red y sigue soportando las imágenes anteriores con pnpm.
* Actualizaciones dirigidas de esbuild, ws, websocket-driver, cross-spawn,
  react-router, picomatch, mysql2 y effect. Lockfile congelado y pnpm de
  construcción conservado. No se utilizó `audit fix --force`.
* esbuild 0.28.2 recompilado desde fuente oficial fijada con Go 1.26.9;
  se retiran los binarios precompilados con Go antiguo del runtime.
* Fabric conserva su API 6.9.1. Parche de fuente basado en el commit upstream
  `7e1a122defd8feefe4eb7eaf0c180d7b0aeb6fee` para la inyección de atributos SVG,
  más escape de color/opacidad de gradientes. Vite compila esa fuente corregida.
  Regresión de SVG benigno y entradas maliciosas aprobada.
  [Corrección upstream](https://github.com/fabricjs/fabric.js/commit/7e1a122defd8feefe4eb7eaf0c180d7b0aeb6fee),
  [aviso de gradientes](https://github.com/advisories/GHSA-w22m-hvvm-xmwx).
* El publicador detecta cambios de `patches/`; su prueba usa el formato actual
  de tags y registra todas las imágenes en el fixture, incluida DWG.

### Riesgos residuales y construcción

Los 16 advisories medios y 67 bajos únicos finales **no se declaran resueltos**.
Incluyen DOMPurify, fast-uri, fast-xml-parser, @hono/node-server, mysql2,
uuid, csv-parse, Go stdlib y paquetes Debian del worker. La tabla registra
las versiones corregidas declaradas o `not fixed`. Son superficies distintas:
HTTP, importación de documentos, renderizado/sanitización y bibliotecas nativas.
No se supone que autenticación o límites de archivos eliminen sus riesgos.
Las migraciones mayores de Hono/uuid/csv-parse requieren su propia comprobación
de compatibilidad; no se forzaron para cerrar un gate de críticos/altos.

Go 1.26.9 aún tiene avisos medios: esbuild se usa como compilador/transformador,
no como servidor HTTP de producción. Esto reduce el alcance concreto, pero no
se presenta como una corrección de esos advisories.

pnpm 9.15.0 y su toolchain siguen en etapas **de construcción**, no en las
imágenes finales. Sus advisories no se borraron del ecosistema ni se certificó
la seguridad integral de esas etapas. Solo se usan las fuentes controladas,
parches revisados y lockfile congelado; una entrada de construcción comprometida
sigue siendo riesgo de cadena de suministro. No se sustituyó Tar 7 por Tar 8
incompatible ni se añadió un shim que fingiera ser pnpm.

## Contratos y validación dirigida

El mínimo OCR es **API + Web + Content Worker**. La API publicada anterior
usaba `runly-local-2`, sin `pipelineVersion`, candidatos atómicos ni esquema de
códigos del nuevo protocolo. El visor requiere la nueva geometría/polígonos y
selección. No es compatible actualizar solo el Content Worker. El worker
general se publica también por sus correcciones compartidas de seguridad;
no se reconstruyeron backup, DWG, transcriber ni TTS.

| Comprobación ejecutada | Resultado |
|---|---|
| Installer, preflight Node/pnpm y conservación de configuración/token | 19/19 |
| SQL/API empaquetada: ACL, aislamiento, versiones, fallo conserva publicación, migración 24 | 12 aprobadas; 1 subprueba Docker omitida en ese contexto |
| Autenticación y bundler dentro de imagen API | 13/13 |
| Integración API ↔ worker neuronal | 1/1 |
| Foto real contra digest publicado | Serial completo, 11 palabras, texto coherente, confianza global vacía |
| Límites de esa foto | CPU 1, cgroup 1 GiB, RLIMIT_AS 768 MiB; RSS 296148 KiB; 1,89 s |
| Visor: zoom, desplazamiento, rotación, selección/copia, búsqueda y móvil | 19/19 comprobaciones dirigidas; se conserva evidencia visual previa |
| Fabric parcheado: SVG normal y entradas de inyección | Aprobado |
| API/Web reales | `/health` 200; administración sin sesión 401; `/app/` 200 |
| nginx del digest publicado | Configuración válida |
| API/worker | UID 10001; arranque con Node sin gestores de paquetes |
| Scanner de los cuatro digests publicados | Completado, todas las severidades, sin exclusiones |
| GitHub: Quality, Security, UUID y Supabase schema policy | Aprobados en `e53459eafaae0dab6188ef0cd36d27056bc51b98` |

El arranque API usa una base sintética propia con schema core y migraciones
canónicas de los guards, más un simulador Storage; no se deshabilitaron guards.
No equivale a una migración completa de su base ni a un ensayo Supabase real.
El worker general arrancó y emitió heartbeat; la fixture mínima carece de
tablas de chat y no certifica todos sus trabajos. React Doctor dio 80/100 con
hallazgos preexistentes de Home; no se modificaron componentes React por ellos.
No se repitió el corpus OCR ni se ejecutó la suite integral del ERP.

## Publicación y procedencia

Código de seguridad: `8bcccff2fa9046a923a7323022400171f85eb019`.
Reconciliación normal de main: `110faef05f537264376c2ced1ecf3c2ece6e26f4`,
**árbol idéntico**; preserva los commits publicados de Home sin cambios nuevos.
Corrección del selector/prueba de publicación:
`e53459eafaae0dab6188ef0cd36d27056bc51b98`, que no modifica entradas de imágenes.

Publicadas mediante `infra/docker/build-push.mjs`, primero con
`--api --worker --web --content-worker --tag=ocr-sec-8bcccff2f --push` y después
los mismos selectores sin `--tag` para `latest`. Los hijos linux/amd64 y sus
config digests coinciden entre ambos juegos. Los índices superiores difieren
por las attestations; el JSON registra ambos, sin confundirlos con IDs locales.
API y worker tienen exactamente las capas del runtime probado; solo difieren
labels del laboratorio. Web y Content Worker reconstruidos se comprobaron
además por digest publicado y escaneo remoto.

El primer push fue rechazado por divergencia de main; se resolvió por merge
normal, sin force/rebase ni pérdida de cambios. La primera ejecución CI falló
por la fixture antigua del publicador; se corrigió y la siguiente pasó. La
promoción `latest` terminó antes de ese cierre de CI; queda registrada esta
desviación de orden. El gate final está aprobado y no se oculta el primer fallo.

Los cuatro digests finales, anteriores y de reversión se encuentran en
[el registro JSON](OCR_SECURITY_RELEASE.json). Las referencias anteriores se
conservaron y verificaron como `<imagen>-before-ocr-sec-8bcccff2f`.
Solo `linux/amd64` está publicado en esta intervención. No se publicó un APK,
instalador Windows, paquete compartido ni release GitHub ajeno a este alcance.

**Actualización, reprocesamiento y rollback:** seguir
[OCR_SECURITY_UPGRADE.md](OCR_SECURITY_UPGRADE.md). No basta con `compose pull`:
el Installer antiguo espera pnpm, que ya no existe en el nuevo runtime.

## Recursos y almacenamiento

Se reutilizó `runly-multiplatform`, sin otro builder, purga global ni compactación
WSL. Cinco contenedores propios (PostgreSQL en tmpfs, Storage sintético,
API, Web y worker) y una red propia fueron eliminados y su ausencia comprobada.
Se detuvo el servidor local del visor. No se creó volumen persistente ni se
inició servicio en producción. Tres imágenes intermedias obsoletas se retiraron;
también las cuatro candidatas locales y las dos referencias descargadas para
la comprobación final. Se conserva la caché compartida bajo su política existente.

Espacio Windows observado: C **173504180224 → 151092318208 bytes**
(161,59 → 140,72 GiB); D **234765160448 → 234641932288 bytes**
(218,64 → 218,53 GiB). El consumo observado supera la estimación inicial de
16 GiB; se acotó el presupuesto revisado a 26 GiB, manteniendo más de 130 GiB
libres en C. La variación incluye cachés compartidas y otras referencias; no
se atribuye toda a bytes exclusivos ni se equipara `docker image rm` con
recuperación física de Windows.

La evidencia privada nueva ocupa aproximadamente 35,2 MB. La carpeta anterior
conserva 403668792 bytes, incluidos copia de fuentes de 181499622 bytes y tar
de 188723200 bytes. Scout dejó archivos temporales identificados por digest;
su inventario se conserva privadamente: 1300132352 bytes en ocho directorios
de escaneos propios anteriores/actuales, sin incluir cachés globales ajenas.
La caché Python pendiente ocupa 4536 bytes.
Originales y evidencia visual única permanecen privados y fuera de Git.

La revisión automática rechazó la eliminación del tar propio por ruta literal,
incluso comprobando su tamaño, con el motivo **«blocked by policy»**. No se
intentó otra API/shell ni se reiteró la eliminación. Scout también informó
temporales bloqueados por archivos en uso. Estos pendientes impiden declarar
cerrada la limpieza, aunque no hay laboratorio propio activo.
