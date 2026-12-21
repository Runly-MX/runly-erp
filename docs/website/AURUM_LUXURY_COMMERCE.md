# Aurum · Luxury Commerce: primera plantilla premium multipágina de Atlas Next

Plantilla `atlas-aurum` de Runly Website sobre Atlas Web Builder 0.14.0, con las capacidades W1-W6. No abre W7, no usa MirAI y no reconstruye el motor de Website.
Auditoría previa: `WEBSITE_TEMPLATE_CATALOG_AUDIT.md`. Registro de liberación: `WEBSITE_RELEASE_ACCEPTANCE.md`.

## Veredictos

| Ámbito | Veredicto | Motivo |
| --- | --- | --- |
| Desarrollo local | APTO | Suites verdes. El laboratorio desechable crea el sitio desde el asistente, lo edita, lo publica y lo compra de principio a fin en Chromium y WebKit, a 390, 834 y 1440 px. |
| Plantilla de referencia | CERRADA (2026-12-21) | Encabezado, pie y barra de anuncios como composiciones globales sincronizadas; carrito vacío sin franjas vacías. Ver "Cierre como plantilla de referencia". |
| Aceptación visual | PENDIENTE DEL PROPIETARIO | Revisión en `.artifacts/website-aurum/index.html` (capturas públicas, del editor y de los flujos). |
| Publicación | PUBLICADA (2026-12-21) | Atlas 0.15.0 en npm, ERP y Hub adoptados, imágenes `*-1900b83fa67c` (ver `WEBSITE_RELEASE_ACCEPTANCE.md` §13). Sin VPS ni sitios de clientes. |

## Qué es

- **Plantilla integrada:** `apps/desktop/src/website/runlyTemplates/aurum/` (`kit.js`, `sections.js`, `pages.js`, `index.js`). Se registra primero en `allTemplates` y la usan el asistente "Crear sitio" (tipo Sitio con Catálogo), Apariencia → Plantillas y la vista previa.
- **Formato nativo de Atlas:** cada página es un documento `schemaVersion 1` hecho solo con primitivas (`BoxBlock`, Texto, Botón, Enlace, Imagen, Logo, Icono, Forma, Divisor, Acordeón) y los bloques oficiales de catálogo, carrito, cuenta, blog y formularios. No hay bloques rígidos propios ni CSS externo.
- **Editable en el editor:** cada sección tiene nombre legible en Capas ("Hero editorial", "Colecciones destacadas"…). Todo se puede seleccionar, mover, agrupar y animar, con propiedades responsivas por dispositivo.
- **Biblioteca de secciones:** al aplicar la plantilla se instalan 16 diseños guardados ("Aurum · …") en Mis diseños, el mecanismo oficial de composiciones. Se insertan como bloques editables en cualquier página.

## Sistema de marca

| Token | Valor | Uso |
| --- | --- | --- |
| `color.bg` | `#F6F1E8` marfil | Fondo general |
| `color.fg` / `primary` | `#1C1814` negro cálido | Texto, botones principales, banda oscura |
| `color.muted` | `#6E645A` | Texto secundario (contraste 5.1:1 sobre marfil, 4.5:1 sobre arena) |
| `color.accent` | `#B8956A` champaña | Etiquetas, detalles, estados hover |
| Arena (en secciones) | `#ECE3D5` | Bandas alternas |
| `font.heading` / `serif` | Cormorant Garamond → Bodoni 72, Didot, Palatino… | Titulares (el runtime fuerza `--atlas-font-heading` en h1-h6) |
| `font.sans` | DM Sans → Avenir Next, Segoe UI, system-ui | Texto y controles |
| `radius` | 0 / 2 / 4 px | Bordes rectos, propios de joyería |

- **Composición:** retículas asimétricas (40/60), imágenes superpuestas con borde marfil, recorte en arco, banda oscura de lanzamiento y tipografía editorial a gran escala.
- **Movimiento:** suave y una sola vez. Revelado al hacer scroll, Ken Burns lento en el héroe, parallax leve y elevación al pasar el cursor.
- **Sin copias:** identidad y textos originales.
- **Imágenes:** 14 fotografías de producto originales (496 KB en WebP), renderizadas por código con un modelo 3D PBR propio (three.js), sin fotos de terceros ni servicios de generación.

## Inventario de páginas (19)

| Ruta | Página | Contenido principal |
| --- | --- | --- |
| `/` | Inicio (requerida) | Héroe editorial, colecciones, novedades dinámicas, lanzamiento, galería, historia, beneficios, newsletter |
| `/catalogo` | Catálogo | Colección dinámica con búsqueda, filtro por categoría y disponibilidad, orden y paginación |
| `/colecciones` | Colecciones | Las cuatro colecciones como imagen y texto alternados |
| `/anillos`, `/collares`, `/aretes`, `/pulseras` | Detalle de colección | Héroe dividido y colección dinámica filtrada por la categoría del mismo slug |
| `/producto` | Ficha dinámica (`?p=slug`) | Galería, categoría, nombre, precio y precio anterior, descuento, disponibilidad, variantes, cantidad, agregar al carrito, favoritos, descripción, relacionados |
| `/nosotros` | Nosotros | Historia, proceso artesanal, imagen y texto, beneficios |
| `/blog` | Diario | Índice de entradas (`PostCollectionBlock`) |
| `/articulo` | Plantilla de artículo (`?a=slug`) | Título, fecha, resumen, imagen, cuerpo |
| `/contacto` | Contacto | Datos del estudio (provisionales) y formulario real del sitio |
| `/carrito` | Carrito | Líneas, datos del cliente, cupón, entrega, resumen y pago |
| `/cuenta`, `/pedidos` | Cuenta y pedidos | Portal del cliente, pedidos, direcciones y favoritos |
| `/gracias` | Confirmación de compra | Recibo del pedido |
| `/envios`, `/privacidad`, `/terminos` | Legales | Texto provisional, marcado en un recuadro de advertencia |

## Biblioteca de secciones

Barra de anuncios · Navegación principal (`NavbarBlock` nativo: landmark `<nav>`, marca y logo del asistente, menú plegable en teléfono) · Hero editorial · Hero dividido · Encabezado de página · Colecciones destacadas · Colección dinámica de productos (tarjeta compuesta y personalizable) · Lanzamientos · Historia de marca · Proceso artesanal · Imagen y texto · Galería editorial · Beneficios comerciales · Preguntas frecuentes · Newsletter (formulario real del sitio) · Contacto (formulario real) · Pie de página · Contenido legal provisional.

No hay sección de "más vendidos": Runly no tiene una fuente real de ventas para el sitio, y la plantilla no la inventa.

## Integración con el catálogo real

- **Tarjeta de producto, con un campo por elemento:** imagen, categoría, nombre, precio, precio anterior, insignia de descuento (`onSale`), disponibilidad, presentaciones y agregar al carrito.
- **Enlaces de la tarjeta:** la imagen abre la ficha mediante un enlace transparente extendido, ligado a `detailLink`, porque un elemento admite un solo enlace. "Ver pieza" es el enlace visible.
- **Ficha:** usa `ProductDetailTemplateBlock` con galería, selector de variantes, cantidad y `RelatedProductsBlock` dentro del ámbito del producto.
- **Carrito y pago:** bloques oficiales W6. El checkout recalcula los precios en el servidor y regresa a `/gracias`.
- **Formularios:** los marcadores `@contact` y `@newsletter` se convierten en formularios reales del sitio al aplicar la plantilla, tanto en las páginas como en los diseños guardados.

## Instalación (contrato mínimo agregado)

- **Imágenes:** viajan con la plantilla en `apps/desktop/public/website-templates/aurum/`. Al aplicarla, la API las copia una sola vez a Files de la empresa (deduplicadas por checksum, `PUBLIC`, `entityType: Company`, módulo `runly.website`) y los documentos guardan `file:<id>`, la única referencia que fija la publicación. Cada imagen se reemplaza desde el selector de medios. El Dockerfile de la API copia esa carpeta.
- **Mis diseños:** la plantilla declara `compositions`. Se crean solo los nombres que no existen, con un máximo de 200 por sitio, y cada uno se valida con `validateFragment`.
- **Seguridad multiempresa y consentimiento:** se conservan `expectedRevision`, la respuesta `route_conflict` (nunca sobrescribe páginas sin `replaceExisting`) y los permisos existentes. Repetir la aplicación reutiliza archivos y diseños.

## Defectos corregidos durante el trabajo

| Defecto | Alcance | Corrección |
| --- | --- | --- |
| Apariencia → Colores editaba claves planas heredadas y no `tokens.color`, que es lo que leen el editor y el runtime: en sitios hechos con plantillas mostraba colores por defecto y guardar no cambiaba el sitio | Todos los sitios del constructor (previo) | `ThemeColorEditor` y `ThemePreviewCard` reconocen los temas del constructor; los temas planos antiguos no cambian |
| Las imágenes de plantilla instaladas con un `entityType` propio no aparecían en el editor (`/files/batch-signed-urls` solo sirve tipos de empresa) | Nuevo en este trabajo | Se instalan como `Company` |
| `test-website-postgres.mjs` no aplicaba `website_commerce_w6` ni su dependencia `external_identity`: fallaban todas las pruebas de plantillas | Ejecutor de pruebas (previo) | Migraciones agregadas a la lista |
| El arnés de navegador contaba como error las respuestas 401 y 404 que los bloques W6 de cliente reciben de un visitante anónimo | Arnés (previo) | Se aceptan como respuestas reales de un visitante anónimo |
| El lanzador del laboratorio forzaba el catálogo candidato 0.12.1 | Laboratorio | Perfil `RUNLY_WEBSITE_CANDIDATE_VERSION=published` |

## Revisión independiente de las evidencias (2026-12-20)

La dirección visual (composición asimétrica, serif, marfil) se conserva. Hallazgos y resolución:

| # | Hallazgo | Causa comprobada | Resolución |
| --- | --- | --- | --- |
| 1 | Colección vacía en la captura de Anillos | Las tarjetas dinámicas llevaban revelado por scroll (`fade-in`): llegan tras la carga de datos y quedaban en opacidad 0 en una captura de página completa, aunque el texto existía | Las tarjetas de producto y de artículo se muestran de inmediato. La prueba exige opacidad real 1 en cada tarjeta, no solo texto presente |
| 2 | Hueco entre introducción y texto del artículo | Marco de imagen con proporción fija 16:9 sin imagen | El marco se oculta con `_showIf: { field: 'image' }`; lo mismo en las tarjetas del Diario |
| 3 | Barra de navegación a mitad de contenido | Artefacto de captura: una página completa con encabezado `sticky` lo pinta donde quedó el scroll. No es un defecto del sitio | Las capturas vuelven al inicio antes de la página completa y se añade una captura del viewport con scroll; la prueba exige que el encabezado quede en `top <= 1` al desplazarse |
| 4 | `/gracias` afirmaba una compra sin pedido | Titular y párrafos propios de la plantilla, fuera del bloque de pedido | La plantilla ya no afirma nada: el bloque `OrderReceiptBlock` lee el pedido real (pagado, pendiente, fallido o no encontrado) y escribe su propio titular |
| 5 | Carrito vacío con datos, cupón y pago | `CartCouponBlock` y `CheckoutDetailsBlock` no se ocultaban sin líneas (resumen y entrega sí) | Ambos devuelven vacío con el carrito vacío (`packages/website-blocks`, afecta a toda plantilla que los use y cambia el hash del runtime público); también se retiraron el rótulo "Resumen" y la nota legal sueltos |
| 6 | Marca inconsistente (cabecera "Maison Lumière", pie "AURUM") | El pie, el copyright, el relato y el título SEO traían el nombre de la plantilla escrito | Marcador `{{brand}}` en textos y SEO, más `LogoElementBlock`, resueltos por `applyTemplateBranding` con el nombre del asistente. Sin nombre, queda el de la plantilla (el de la navegación) y la vista previa muestra "Tu marca" |
| 7 | Móvil largo y con huecos | Rellenos verticales de 66 px, colecciones y galería en una columna, tarjetas con dos enlaces | Relleno móvil de sección 45 % (antes 55 %), colecciones y galería en dos columnas, tarjetas más compactas sin el enlace duplicado "Ver pieza", colecciones de piezas en dos columnas |
| 8 | Imágenes editoriales | Las 14 imágenes son renderizados propios, reemplazables desde el selector de medios | Sin cambios de imagen en esta revisión: mejorar la fotografía es trabajo de arte, no de código |
| 9 | Navegación y pie global | Atlas 0.14.0 no tiene región global compartida: cada página lleva su copia | Resuelto en el cierre (2026-12-21): composiciones globales sincronizadas |
| 10 | Promesas comerciales como si fueran reales | Garantía de por vida, envío asegurado, 18 k, grabado, 30 días | Todo se redactó como "Texto de ejemplo" editable: barra de anuncios, beneficios, ficha, preguntas frecuentes, materiales, pie y moneda |

## Hallazgos de plataforma que no se cambiaron (decisión del propietario)

1. **Tarjetas de productos con variantes:** `productScope` calcula "Agotado" con la existencia del producto, que vale 0 cuando la existencia vive en las variantes. La ficha sí lo resuelve bien. Aurum lo evita mostrando las presentaciones en lugar de "Agotado" en esas piezas. Corregirlo cambia el runtime público certificado.
2. **El filtro por categoría no se lee de la URL:** la colección dinámica no toma `?category=`, por eso cada colección es su propia página.
3. **Los bloques de carrito y pago tienen estilo fijo:** tarjetas redondeadas de 12 a 16 px y botones píldora que no siguen los tokens de radio. En Aurum contrastan con los bordes rectos.
4. **Los sitios publicados no cargan fuentes web:** Cormorant y DM Sans solo se ven si el visitante las tiene instaladas. Aurum degrada a Palatino, Didot o Bodoni y a Segoe, Avenir o system-ui. Cargarlas cambia el contrato del runtime.
5. **Encabezados en el tema:** el runtime aplica `--atlas-font-heading` con `!important` a h1-h6. Un tema sin `font.heading` muestra todos los titulares en la fuente sans, aunque el elemento elija otra.
6. **Un enlace por elemento:** el nombre de la pieza no puede ser enlace y texto ligado a la vez, por eso se usa el enlace extendido sobre la imagen.
7. **Marca en la navegación:** `NavbarBlock` muestra el nombre de la marca en la fuente sans del sistema. Para una marca de lujo conviene subir el logotipo en el asistente.
8. **El pie de página no recibe el nombre del asistente:** resuelto con `{{brand}}` (ver revisión independiente).
9. **La prueba "Tienda: browse, add to cart…" de `test-website-postgres.mjs` falla:** es de la plantilla `atlas-tienda` y no tiene relación con Aurum.
10. **Resuelto el 2026-12-21 (composiciones globales):** el texto que sigue describe la situación anterior. **No hay navegación ni pie globales:** Atlas 0.14.0 no tiene región compartida entre páginas; cada una de las 19 lleva su copia y "Mis diseños" inserta copias, no referencias. Lo que sí es global hoy: el nombre y el logo del asistente (llegan a todas las navegaciones, logotipos del pie, copyright y SEO) y los colores y tipografías del tema. Cambiar enlaces del menú o del pie exige editar cada página hasta que Atlas ofrezca una región compartida (decisión del propietario).

## Cierre como plantilla de referencia (2026-12-21)

Aurum queda como plantilla de referencia de Atlas Next. Evidencias: `.artifacts/aurum-reference/index.html`.

- **Composiciones globales.** La barra de anuncios, el encabezado, el pie y un pie compacto se instalan como componentes sincronizados del sitio (`aurum-announcement`, `aurum-header`, `aurum-footer`, `aurum-footer-compact`). Las 19 páginas llevan referencias (`ComponentRefBlock`), no copias. Es la capacidad general de componentes sincronizados (etapa 2B-4 de `docs/superpowers/specs/2026-11-23-website-synced-components-design.md`): cualquier plantilla integrada declara `components` y el instalador los fusiona sin sobrescribir los del sitio. Un id ocupado con otro contenido se instala como `<id>-N` y las referencias se reapuntan.
- **Edición global.** Desde la pestaña Componentes del editor, "Editar componente" edita el encabezado, el pie o la barra sobre el lienzo. Al guardar cambia el borrador de todas las páginas vinculadas. Cada elemento interno sigue siendo editable por separado.
- **Excepciones por página.** Eliminar la referencia oculta la composición solo en esa página. "Sustituir por" (Atlas 0.15.0, inspector de la referencia) la cambia por otro componente del sitio; `/gracias` usa el pie compacto. Los overrides de texto afectan solo a una página.
- **Borradores y versiones.** Los cambios globales son borrador hasta publicar. Cada publicación guarda el árbol expandido, así que restaurar una versión anterior devuelve su encabezado y su pie.
- **Sitios existentes.** Nada se migra automáticamente. Solo las instalaciones nuevas de Aurum (o aplicar la plantilla a un sitio) crean los componentes.
- **Carrito vacío.** Los bloques de tienda sin nada que mostrar ya no dejan una franja con relleno (`packages/website-blocks`, para toda plantilla).
- **Fotografías.** Siguen siendo las actuales, reemplazables desde el selector de medios. La fotografía definitiva es un trabajo de dirección artística aparte.
- **Biblioteca.** "Mis diseños" de Aurum pasa de 16 a 13 diseños: la barra, la navegación y el pie ya no se insertan como copias.
- **Validación final** desde el commit `47f0347bf`, sin cambios sin comprometer de otras sesiones, con Atlas 0.15.0 candidato empaquetado (sha256 `375e84cf…49a4`) y runtime público `2d685227…7ac7a`: laboratorio de construcción 13/13 (cambios globales, ocultar, sustituir y override por página, publicar v2, restaurar v1 y reactivar v2), visita en Chromium 14/14 y en WebKit 14/14 a 390, 834 y 1440 px, 0 errores de servidor. Suite de plantillas en Postgres 92/0 y pruebas unitarias 381/0. Los 4 errores de navegador de WebKit son peticiones canceladas al navegar ("access control checks"), no fallos de la plantilla.

## Laboratorio y evidencias

Laboratorio desechable con autenticación real:

- **Stack:** Supabase local, API y web del árbol de trabajo, Atlas 0.14.0 instalado.
- **Runtime público:** 0.14.0, construido con `scripts/build-website-public-runtime.mjs`, con los hashes certificados `36441c25…` y `256965be…`.
- **Pagos:** simulador de Stripe firmado, sin llaves reales ni cobros.
- **Inventario:** solo productos de laboratorio. El inventario de la empresa no se tocó.

```bash
RUNLY_WEBSITE_PRIVATE_DIR=.git/agent-sessions/aurum-private RUNLY_LAB_SESSION=claude-aurum RUNLY_WEBSITE_CANDIDATE_VERSION=published RUNLY_ATLAS_EDITOR_ROOT=<apps/desktop/node_modules/@raulbellosom/atlas-web-builder> RUNLY_STRIPE_API_BASE=http://127.0.0.1:4290 node scripts/website-w3-lab.mjs
node scripts/build-website-public-runtime.mjs .artifacts/website-aurum/runtime
RUNLY_WEBSITE_PRIVATE_DIR=<dir> RUNLY_WEBSITE_REVIEW_DIR=.artifacts/website-aurum RUNLY_WEBSITE_CANDIDATE_VERSION= RUNLY_STRIPE_API_BASE=http://127.0.0.1:4290 node scripts/restart-website-w3-api.mjs
RUNLY_WEBSITE_PRIVATE_DIR=<dir> node scripts/website-w3-public-proxy.mjs
SIM_TLS_KEY=<dir>/key.pem SIM_TLS_CERT=<dir>/cert.pem node scripts/fixtures/website-w6/stripe-simulator.mjs 4290 <api> <whsec> <dir>/lab.json.stop
PHASE=build node scripts/test-website-aurum.mjs
PHASE=visit WEBSITE_TEST_BROWSER=chromium node scripts/test-website-aurum.mjs
PHASE=visit WEBSITE_TEST_BROWSER=webkit node scripts/test-website-aurum.mjs
```

### Resultados

Corrida final del laboratorio desechable (2026-12-20, Atlas 0.14.0 publicado, runtime público 0.14.0 con los hashes certificados):

| Fase | Navegador | Resultado | Errores de servidor | Errores de consola |
| --- | --- | --- | --- | --- |
| build (catálogo, asistente, editor, tema, publicación) | Chromium | 8/8 | 0 | 0 |
| visit (19 páginas x 390/834/1440, colección, Diario, compra x 2) | Chromium | 7/7 | 0 | 0 |
| visit (igual) | WebKit | 7/7 | 0 | 0 |

- 142 capturas en `.artifacts/website-aurum/shots/` (editor, público Chromium, público WebKit); índice en `.artifacts/website-aurum/index.html`.
- Pagos: solo con el simulador de Stripe del laboratorio (`sk_test_lab_simulator_only`); sin cobros reales ni credenciales de producción.
- Suite Postgres de plantillas (`node scripts/test-website-postgres.mjs --templates-only`): 37 pasan, 1 falla, 14 omitidas. La falla es la prueba 38 (Tienda: carrito y checkout), anterior a este trabajo y ajena a Aurum; las tres pruebas de Aurum pasan (aplicar, aprovisionar formularios y publicar; imágenes empaquetadas convertidas en archivos de la empresa y biblioteca de secciones en diseños guardados, reutilizados al reaplicar; todas las rutas en navegador real sin errores ni desbordamiento). La sonda de rendimiento en teléfono (39) se omite igual que en las demás plantillas.
- Pruebas unitarias de plantillas (`node --test apps/api/src/services/__tests__/website-template*.test.js`): 15/15.

### Qué cubre `scripts/test-website-aurum.mjs`

- **Asistente:** Sitio con Catálogo → Aurum con sus 19 páginas. Comprueba las páginas, los 16 diseños guardados, que las imágenes se volvieron archivos de la empresa y que la marca del asistente llegó a la navegación.
- **Dirección, tienda y catálogo:**
  - dirección reservada desde Dominios;
  - ajustes de tienda: llaves del simulador, cupón AURUM10 y envío;
  - selección de piezas desde la sección Catálogo del sitio.
- **Editor:**
  - nombres de sección en Capas;
  - edición de texto en línea, animación de entrada y reemplazo de una imagen subida desde el selector de medios;
  - mover una sección y guardar, cerrar y volver a abrir;
  - insertar un diseño guardado;
  - los enlaces de datos de la ficha se conservan.
- **Tema global:** cambiar el Acento en Apariencia llega a `tokens.color.accent` y a la página pública (`--atlas-color-accent`).
- **Publicación:** se prepara y activa la versión con las dos entradas del Diario, y se verifica el renderer 0.14.0.
- **Visitante anónimo:** las 19 páginas a 390, 834 y 1440 px, sin desbordamiento horizontal ni errores de consola o de servidor, con capturas de página completa y tiempos.
- **Recorridos:**
  - Inicio → colección Anillos (solo anillos) → ficha;
  - Diario → artículo;
  - compra completa a 390 y 1440 px: talla 6, segunda pieza, carrito, cupón, entrega, pago simulado y `/gracias` con número de pedido.

### Accesibilidad, contraste y rendimiento

- **Contraste:** el texto principal sobre marfil es 15.7:1, el texto secundario 5.1:1 (4.5:1 sobre arena), "Agotado" 6.8:1 y el champaña sobre negro 6.3:1. El champaña sobre marfil (2.5:1) solo se usa en etiquetas pequeñas en mayúsculas, sin información exclusiva; si se quiere AA en esas etiquetas, basta con oscurecer el acento en Apariencia.
- **Semántica y teclado:** la navegación es un landmark `<nav>` y hay un solo h1 por página. Las tarjetas declaran h3 y las imágenes llevan texto alternativo descriptivo. Los botones de variante tienen `aria-pressed` y etiqueta "Talla: 6", y la navegación es operable con teclado.
- **Rendimiento:**
  - imágenes WebP de 20 a 60 KB;
  - animaciones que se ejecutan una sola vez y respetan `prefers-reduced-motion`, que el runtime aplica;
  - no se cargan fuentes web;
  - los tiempos por página están en los resultados (`timings`).

### Notas de usabilidad

- Los textos de contacto, dirección y legales son de ejemplo y deben sustituirse antes de publicar.
- Las categorías del catálogo deben tener los slugs `anillos`, `collares`, `aretes` y `pulseras`, o cambiarse en el bloque de cada página de colección.
- La imagen de cada pieza viene del Catálogo. Las fotografías editoriales se reemplazan desde el inspector.

## Inventario y limpieza

- **Conservado en `.artifacts/website-aurum/` (no versionado):** runtime, capturas (`shots/editor`, `shots/public-chromium`, `shots/public-webkit`), resultados JSON e `index.html` de revisión.
- **Retirado al cerrar:** el laboratorio (Supabase, API, web, proxy y simulador), el directorio privado (secreto `whsec` y certificado autofirmado) y los scripts de diagnóstico.
