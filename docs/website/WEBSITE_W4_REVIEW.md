# Website W4: constructor visual profesional, entrega local para revisión

Diseño: `docs/superpowers/specs/2026-12-19-website-w4-visual-builder-design.md`.
Plan: `docs/superpowers/plans/2026-12-19-website-w4-visual-builder-plan.md`.

## Estado

| Área | Estado | Alcance real |
| --- | --- | --- |
| Atlas 0.13.0 | Candidato local verificado | Instalado desde el tgz exacto en consumidores aislados; ESM, CJS, SSR y bundle normal sin alias. No publicado en npm. |
| ERP | Perfil candidato local | Catálogos 0.13.0 detrás de `RUNLY_WEBSITE_CANDIDATE_VERSION=0.13.0` (rechazado en producción). Los pins normales siguen en Atlas 0.11.1; manifiestos y lockfile sin cambios. |
| Hub | Perfil candidato aislado | Instantánea 0.13.0 `productionRegistered: false`; catálogo canónico idéntico byte a byte al del ERP. 0.12.1 y 0.11.1 se conservan. |
| Publicación | Sin push, sin despliegue, sin npm | Adoptar exige publicar Atlas, subir pins, promover catálogos y adoptar en el Hub. |

Atlas fuente: `585e9cacf023828c3d24582b9338693eff5b47e4`.
SHA-256 del tgz: `b42ceb8e2a3ae8e7a78a782c66416394e5dfaeb47b2bdb1cec694412349e3add`.
Hashes de los archivos instalados en `results/package-proof.json` del paquete de revisión.

## Qué cambió

Un solo modelo: todo sigue en el documento estructurado (`blocks` + slots). Sin HTML libre ni documento paralelo.

- Elementos nativos nuevos: video (archivo, YouTube, Vimeo), forma decorativa y separador.
- Distribución: `align-self`, spans de cuadrícula por dispositivo, `space-evenly`, proporciones 21:9 y 9:16.
- CSS: sombra personalizada (desplazamiento, desenfoque, extensión, color, interior), degradado de tres paradas, recortes (arco, círculo, diagonal, hexágono, triángulo, blob...), preset de vidrio, escala y traslación, saturación y tono.
- Movimiento: entradas `reveal-up` y `reveal-left`; hover con elevación, colores y paridad de foco; efectos vinculados al scroll (`_scrollProgress`) con CSS nativo; sin soporte o con movimiento reducido el contenido queda estático y visible. El contenido nunca depende de JavaScript.
- Inspector por categorías: Contenido, Distribución, Tamaño y espaciado, Apariencia, Tipografía, Fondos, Bordes y sombras, Posición, Responsive, Animaciones, Interacciones. Copiar y pegar estilo (Ctrl+Alt+C / Ctrl+Alt+V y menú) sin copiar contenido, enlaces ni vínculos, en un solo paso de deshacer.
- Lienzo: el movimiento libre se ajusta también a bordes y centros de los hermanos.
- Secciones compuestas (paleta y Mis diseños): portada editorial, portada con vidrio, servicios, cifras, galería en mosaico, llamada a la acción, testimonio y tarjeta de producto. Todo editable elemento por elemento.
- Dinámico (§10): `ProductCollectionBlock` en el ERP repite una tarjeta libre por cada producto del catálogo público real. Los campos se vinculan con `_bind` (imagen, título, descripción, precio, precio anterior, disponibilidad, detalle, agregar al carrito). Un dato ausente oculta su elemento; agotado deshabilita el botón. El botón usa el carrito real.
- Validación: publicación y conformado validan los `_*` con la tabla `universalProps` del catálogo activo, además de la lista histórica. Antes, Ken Burns, pressed e intensidad de animación, ya presentes en 0.10+, se rechazaban al publicar.

## Pendientes de W3 cerrados

- Captura anónima vacía: el runtime público pedía `location.pathname` (`/public/site/`) mientras el servidor resolvía `/`. La hidratación recibía `page: null` y reemplazaba la página renderizada por "Esta página no tiene contenido publicado aún". El HTML lleva ahora la ruta resuelta (`data-route`); las versiones antiguas conservan su runtime fijado. La misma captura W3 muestra hoy el contenido publicado.
- Estilos de fixtures: las 73 propiedades usadas por Aurum, Nimbus, Vértice y blog son campos del inspector, incluidos los responsive mediante el selector de dispositivo (`results/fixture-props.json`).
- Conversores: siguen protegidos por `conversionParityVerified`; no se convirtieron bloques en lote.

## Defectos encontrados por el laboratorio real y corregidos

- Con ambos paneles abiertos a 1440 px, los comandos del anfitrión desbordaban la barra superior sobre el botón Móvil y no se podía pulsar.
- El selector "Animación de entrada" no tenía nombre accesible.
- En WebKit, la edición en línea guardaba un salto de línea final.
- Una imagen vacía mostraba "Selecciona una imagen" a los visitantes.
- El proxy web del laboratorio enviaba `/pwa/` al puerto 4010 del entorno de desarrollo; ahora apunta a la API del laboratorio.

## Verificación ejecutada

| Comprobación | Resultado |
| --- | --- |
| Atlas unitarios / lint / build | 378 aprobados en 62 archivos; lint y build aprobados |
| Atlas navegador W4 | Chromium y WebKit, 6 comprobaciones cada uno: 390/834/1440 sin desbordamiento, vínculos, hover, scroll, movimiento reducido, editor |
| Prueba de paquete | ESM, CJS, SSR y bundle normal desde el tgz; lockfile y pins sin cambios |
| ERP contratos dirigidos | 386 aprobados |
| PostgreSQL desechable | 90 aprobados; contenedor y red retirados |
| Build web normal (pin 0.11.1) | Aprobado; la colección queda desactivada en ese pin |
| Hub suite normal | 860 aprobados en la corrida completa; el único fallo (etiqueta antigua del inspector) se corrigió y su prueba pasa. Build aprobado. Tras ese ajuste solo se reejecutaron las pruebas afectadas. |
| Hub candidato aislado | 5 aprobados: ida y vuelta W4 con el validador real, diagnósticos negativos, W2 0.12.1 y muestra 0.11.1 |
| Editor real ERP, Aurum, Nimbus, Vértice y Aurum tienda | Chromium 4/4 y WebKit 4/4, sin 5xx ni errores de navegador |
| Regresión pública W3 sobre los sitios ya editados con W4 | Chromium 183 y WebKit 182 comprobaciones aprobadas (siete anchos, con y sin JavaScript, catálogo, variante y carrito) |
| Recorrido W3 de interfaz | 6 de 6 casos aprobados |

El recorrido del editor (`scripts/test-website-w4-editor.mjs`) cubre:

- Aurum: portada editorial insertada, texto en línea, título movido sobre el antetítulo, recorte en arco, entrada `reveal-up`, destinos de botones, guardar y reabrir, vista previa privada, publicación, visita anónima en 390/834/1440 y restauración de versiones en ambos sentidos.
- Nimbus: portada con vidrio, elevación al pasar el cursor, transferencia de estilo con deshacer/rehacer, tamaño de texto solo para teléfono (30 px en 390, distinto en los demás anchos).
- Vértice: cifras, duplicar, efecto vinculado al scroll, guardar en Mis diseños y reinsertar.
- Aurum tienda: colección con tarjeta vinculada, nombres y precios reales del catálogo y acción real de carrito.

## Límites

- Sin dispositivos físicos; todo en navegadores de escritorio con viewports de teléfono y tableta.
- WebKit no soporta `animation-timeline: view()`; ahí el efecto de scroll queda estático (verificado visible).
- §6A: no se convirtieron bloques estáticos existentes. Se ofrecen equivalentes compuestos y los originales siguen disponibles.
- Sin campo de video de fondo propio en contenedores; se logra con un elemento Video posicionado. Las máscaras son recortes predefinidos, no máscaras de imagen.
- La colección no muestra marca ni variantes: el endpoint público de lista no las entrega; esos campos se ocultan en lugar de simularse.
- La colección no trae relleno propio de sección; se coloca dentro de una sección para tener márgenes.
- Las secciones compuestas llegan con destinos `#`; la regresión pública los marca hasta que el usuario los define.
- El build normal emite advertencias de importaciones indefinidas por la guarda intencional de la colección en 0.11.1.
