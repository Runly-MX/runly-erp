# Mercado Next · General Commerce: renovación de Mercado sobre Atlas Next

Plantilla `atlas-mercado-next` de Runly Website sobre Atlas Web Builder 0.15.0 y el estándar Atlas Next (`ATLAS_NEXT_TEMPLATE_STANDARD.md`), con Aurum como referencia (`AURUM_LUXURY_COMMERCE.md`). Spec: `docs/superpowers/specs/2026-12-21-website-mercado-next-design.md`. Plan: `docs/superpowers/plans/2026-12-21-website-mercado-next-plan.md`.
No abre una etapa nueva de Atlas, no publica paquetes, no hace push ni despliegues y no toca sitios de clientes.

## Veredictos

| Ámbito | Veredicto | Motivo |
| --- | --- | --- |
| Desarrollo local | APTO | Suites verdes (ver "Resultados"). El laboratorio desechable crea el sitio con el asistente oficial, lo edita, lo publica y lo compra con pago simulado en Chromium y WebKit, a 390, 834 y 1440 px. |
| Compatibilidad | APTO | El Mercado histórico sigue en el catálogo como "Mercado (clásica)" y pasa la suite de plantillas. No se borra ni cambia ningún bloque, no hay migraciones y ningún sitio existente cambia. |
| Aceptación visual | PENDIENTE DEL PROPIETARIO | Revisión en `.artifacts/website-mercado/index.html`. |
| Publicación | NO REALIZADA | Commits locales hasta la aceptación visual, como pide el encargo. |

## Qué es

- **Plantilla integrada:** `apps/desktop/src/website/runlyTemplates/mercado/` (`kit.js`, `cards.js`, `sections.js`, `pages.js`, `index.js`). Se registra después de Aurum en `allTemplates` y aparece en el asistente "Crear sitio" (Sitio con Catálogo), en Apariencia → Plantillas y en la vista previa como "Mercado · General Commerce". `siteModes: ['ecommerce']`, `builder.min 0.15.0`.
- **Solo primitivas y bloques oficiales:** cada página es un documento `schemaVersion 1` hecho con `BoxBlock`, Texto, Botón, Enlace, Imagen, Icono, Forma y Divisor, más los bloques oficiales de catálogo, carrito, cuenta y formularios. No hay bloques propios de Mercado ni CSS externo.
- **Constructor compartido:** `runlyTemplates/atlasNextPage.js` (`createPageBuilder`) salió de Aurum y lo usan las dos plantillas. La salida de Aurum es idéntica byte a byte antes y después.
- **Componentes globales sincronizados (6):** Barra promocional, Encabezado (`NavbarBlock`), Búsqueda y categorías, Promesas de servicio, Pie de página y Pie compacto. Se editan una vez en Componentes; cada página puede ocultarlos, cambiarlos o sobrescribir solo su texto.
- **Tokens globales:** colores primary `#14432F`, bg `#F6F5F0`, fg `#15241C`, muted `#56635B`, accent `#C93F22`, surface `#ECEBE3`, border `#D9DDD3`. Tipografías Poppins (títulos) e Inter (texto). Radios 6/12/20. Los elementos usan `var(--atlas-color-*)`, así que un cambio en Apariencia llega a todo; cualquier elemento puede fijar su propio color.

## Identidad

Conserva el verde profundo y el coral de Brote y los lleva a un comercio contemporáneo: portada bento, banners asimétricos, categorías visuales, tarjetas compactas, crema y salvia como bandas, movimiento discreto de una sola vez y elevación leve al pasar el cursor.

**Imágenes:** 41 renders originales en WebP hechos por código (three.js, modelos propios, sin IA ni fotos de terceros).
- 17 editoriales en `apps/desktop/public/website-templates/mercado/` (328 KB) se copian a Archivos de la empresa al aplicar la plantilla. Ahí también está `cover.webp` (21 KB), la miniatura del asistente: una captura del inicio publicado.
- 24 de producto en `scripts/fixtures/website-mercado/` (388 KB) son solo del laboratorio.
- El reloj usa una carátula analógica neutra, sin parecido con marcas.

## Páginas (16)

| Ruta | Contenido |
| --- | --- |
| `/` | Portada bento, categorías visuales, novedades, promociones dobles, banner, colección por categoría, guía de regalos, tecnología, newsletter |
| `/catalogo` | Colección con búsqueda, categorías, marca, disponibilidad, orden y paginación |
| `/categorias` | Índice de las categorías de ejemplo; cada una abre `/catalogo?category=<slug>` |
| `/buscar` | Resultados de búsqueda (`?q=`), con filtros |
| `/ofertas` | Colección con "Solo productos en oferta" activado: solo descuentos vigentes del catálogo, sin depender de la dirección |
| `/producto` | Ficha dinámica (`?p=slug`): galería, precio y precio anterior, descuento, disponibilidad, variantes, cantidad, carrito, favoritos, relacionados |
| `/carrito`, `/cuenta`, `/pedidos`, `/gracias` | Bloques oficiales de carrito, portal del cliente, pedidos y recibo. `/gracias` usa el pie compacto |
| `/nosotros`, `/contacto`, `/ayuda`, `/envios` | Historia, contacto con formulario real, preguntas frecuentes, envíos y devoluciones |
| `/privacidad`, `/terminos` | Legales provisionales, marcados como texto de ejemplo |

## Biblioteca de diseños (15, en "Mis diseños")

Portada bento · Categorías visuales · Colección con tarjeta compacta · destacada · promocional · editorial · Banner asimétrico · Promociones dobles · Imagen y texto · Historia de la tienda · Preguntas frecuentes · Newsletter · Contacto · Encabezado de página · Encabezado de categoría.

**Familia de tarjetas** (`cards.js`): compacta, destacada, promocional y editorial. Todas leen el catálogo con `_bind` y `_showIf`:
- descuento calculado (`-17%`);
- precio anterior tachado;
- "Agotado" y botón deshabilitado;
- "Desde" para productos con variantes;
- marca y categoría;
- nombre enlazado a la ficha;
- botón de agregar o "Elegir opción".

Ningún precio, descuento, existencia o venta está escrito en la plantilla.

## Integración con el catálogo

- **Ofertas reales.** El API público filtra `onSale` con la misma regla que la tarjeta: precio anterior mayor que el precio, o que el precio mínimo de las variantes activas. Hay dos entradas:
  - el campo "Solo productos en oferta" de la colección de productos (`onSale`, apagado por omisión). `/ofertas` lo trae activado, así que abierta directamente solo lista descuentos, sin chip;
  - `?oferta=1` en cualquier otra colección, que aparece como un chip "Solo ofertas ×" que se puede quitar. El chip se dibuja después de la hidratación porque el servidor no ve la dirección.
- **Búsqueda del encabezado.** Bloque reutilizable `CatalogSearchBlock` ("Búsqueda del catálogo", `packages/website-blocks/src/catalogSearchBlock.jsx`). Es un formulario nativo `role="search"` que envía `GET ?q=` a una página del mismo sitio (`/buscar` por omisión; `searchAction` rechaza destinos externos). En la página de resultados conserva la búsqueda escrita. Funciona sin JavaScript y con Enter en el teclado del teléfono. Campos: destino, texto de ayuda, botón visible o no, alto, radio y colores ligados al tema.
- **Categorías.** Los enlaces de categoría (carril de la barra de búsqueda, mosaicos de la portada, índice y pie) abren `/catalogo?category=<slug>`. El filtro del catálogo muestra las categorías reales del catálogo de la empresa, no las de la plantilla. No hay una página por categoría. Otro negocio crea sus categorías en Catálogo; luego edita los slugs y nombres de ejemplo una vez en el componente global "Búsqueda y categorías" y en los mosaicos de la portada, o los borra. El laboratorio revisa que ningún enlace interno de las 16 páginas apunte a una página que no existe.
- **Marcas.** En el ERP la marca de un producto solo se asigna por importación (columna Marca, por SKU). El formulario y el API de productos no la tienen. El laboratorio la asigna así.
- **Favoritos.** Solo funcionan en la ficha del producto: el bloque necesita el contexto del producto.

## Teléfono

- La búsqueda y el carrito se ven sin abrir el menú.
- Las categorías van en un carril con desplazamiento propio. Cada chip tiene un ancho mínimo para no encogerse ni encimarse.
- Las categorías visuales van en carril horizontal y las tarjetas compactas en dos columnas.
- La búsqueda es un campo real: se escribe, se envía con Enter o con el botón del teclado y lleva a `/buscar?q=`.
- Los objetivos táctiles cumplen WCAG 2.2 SC 2.5.8: 24 px o el espaciado equivalente.

## Compatibilidad

- El Mercado histórico (`atlas-mercado`) sigue registrado como "Mercado (clásica)" con sus bloques. Los documentos existentes se siguen dibujando igual.
- No hay migraciones ni cambios de esquema. No se actualiza ningún sitio de cliente: la plantilla solo se usa al crear o aplicar.
- Cambios en código compartido:
  - `packages/website-blocks`: `urlFilters.js` (`searchAction`), `productCollectionBlock.jsx` (campo `onSale`), `collectionEngine.jsx`, y el bloque nuevo `catalogSearchBlock.jsx`, registrado con los bloques de comercio (W6);
  - el filtro `onSale` del API público y de la vista previa;
  - la revisión del borrador (`GET …/pages/:pageId/draft`) expande los componentes sincronizados antes de buscar bloques desconocidos, igual que la publicación (ver "Correcciones").
- **Catálogo de bloques.** El campo `onSale` y el bloque de búsqueda cambian el catálogo de bloques 0.15.0. La identidad publicada `0.15.0` (`erp`, digest `6652dc…`) no se toca. Se agrega la identidad `0.15.0-erp-commerce` (`builder-catalogs/0.15.0-erp-commerce.json`, digest `ff0229b5…`), como ya pasa con 0.8.2, que tiene dos. **Paso de adopción:** el Hub debe adoptar esta instantánea antes de desplegar el ERP, o sus validaciones no reconocerán el catálogo nuevo.

  Esto cambia el hash del runtime público, que se reconstruye en el siguiente despliegue. Los sitios publicados toman el runtime nuevo al volver a publicar.

## Limitaciones

- No hay forma de asignar la marca desde el formulario de producto; solo por importación. Es una brecha del catálogo, fuera de esta entrega.
- Los favoritos no están en las tarjetas.
- **Peso de las fuentes en WebKit: sin certificar en Safari físico.** Las capturas de WebKit vienen del WebKit de Playwright para Windows. Ese motor ignora el eje de peso de las fuentes variables y pinta su instancia por omisión. Se midió la tinta de cada peso con la misma página servida por HTTP (`.artifacts/website-mercado/fixes/fonts-ink.json`):
  - Chromium: Montserrat 410 / 564 / 1133 (300 / 400 / 700), Inter 559 / 732 / 1091.
  - WebKit del laboratorio: Montserrat 198 en todos los pesos, Inter 756 en todos.
  - Los archivos están bien: WOFF2 variables con eje `wght` (Inter 100–900, por omisión 400; Montserrat 100–900, por omisión 100), `@font-face` con rango `300 700` y `font-weight` calculado correcto en los dos motores.
  - Es una limitación del rasterizador del laboratorio, no de la plantilla. Los títulos de Mercado usan Poppins, que es estática por peso y se ve igual en los dos motores.
  - Safari real en iPhone o Mac no se probó: queda sin certificar hasta revisarlo en un dispositivo Apple.
- Detalles de render por mejorar: perfume algo opaco, cera de la vela plana, lentes de sol planos, fondo blanco un poco gris.

## Correcciones de la revisión de aceptación

La dirección artística y la arquitectura quedaron aprobadas. Estas correcciones no rediseñan nada. Comparativas en `.artifacts/website-mercado/fixes/index.html`.

1. **"Bloques desconocidos" en el editor.** Causa: la revisión del borrador buscaba los tipos de bloque en el catálogo antes de expandir los componentes sincronizados. `ComponentRefBlock` no está en el catálogo, así que toda página con componentes globales (también en Aurum) salía marcada. La publicación expande primero y por eso pasaba. Ahora el borrador expande igual que la publicación. Una referencia a un componente que no existe se reporta como `component_unresolved` ("Componente no disponible"), que es la advertencia legítima. El laboratorio exige `issues: []` en las 16 páginas y prueba la advertencia legítima.
2. **Miniatura rota en el asistente.** El bundle del laboratorio se había construido antes de que existieran los renders. La tarjeta ahora usa `cover.webp`: una captura real del inicio publicado, de 800×500 y 21 KB, servida con la aplicación y disponible antes de instalar. El laboratorio exige que la imagen cargue.
3. **Peso de fuentes en WebKit.** Ver "Limitaciones": es el rasterizador del laboratorio y queda sin certificar en Safari físico.
4. **/ofertas directa.** Campo "Solo productos en oferta" en la colección; /ofertas lo trae activado.
5. **Búsqueda funcional.** Bloque reutilizable `CatalogSearchBlock` en el componente global "Búsqueda y categorías".
6. **Tarjetas alineadas.** Líneas fijas para marca y opciones, nombre con dos líneas reservadas y, en teléfono, precio con dos líneas reservadas. En teléfono la línea de opciones se oculta: "Desde" ya lo indica y la opción se elige en la ficha. El laboratorio mide precio y botón por fila (±2 px) en /catalogo y /ofertas, a tres anchos y en los dos motores.
7. **Espaciado.** `band()` solo cambiaba el espaciado de escritorio. Tableta y teléfono volvían al ritmo por omisión (54 y 29 px arriba y abajo) aunque la sección pidiera menos. Ahora usan el 60 % y el 45 % del espaciado propio de cada sección. Los radios ya usaban solo los tokens 6/12/20.
8. **Altura del inicio.** Además del espaciado:
   - Novedades pasa a 8 productos en 4 columnas, sin fila huérfana;
   - la colección destacada va en 4 columnas en tableta, con foto cuadrada en teléfono;
   - "Imagen y texto" va en fila en tableta y no aparece en el inicio del teléfono;
   - el banner va en 16:9 en teléfono.
9. **Categorías sustituibles.** Sin páginas por categoría (de 24 a 16 páginas). Los enlaces abren el catálogo filtrado, y el filtro lista las categorías reales de la empresa. El laboratorio revisa que ningún enlace interno lleve a una página inexistente.
10. **Formularios honestos.** El newsletter es un formulario real del sitio: guarda el correo como envío y no se conecta a ninguna herramienta de correo masivo. Los textos ahora lo dicen así: "Recibimos tu correo. Gracias por tu interés." y "Tu correo llega a la tienda, que lo usa para contactarte". Los textos de pago quedan marcados como texto de ejemplo. El laboratorio comprueba que una dirección inválida no confirma nada, ni en el navegador ni en el servidor, y que una válida queda guardada antes del mensaje.

Al backlog, como permite la revisión: favoritos en las tarjetas, marca en el formulario de producto del ERP y refinamiento fotográfico.

## Laboratorio

`scripts/test-website-mercado.mjs` corre sobre la pila desechable de `scripts/website-w3-lab.mjs`, con el proxy público y el simulador de Stripe (`scripts/fixtures/website-w6/stripe-simulator.mjs`).

**Fase `build`** (13 pasos):
- siembra 22 productos en 8 categorías, con marcas por importación, descuentos, agotados y variantes con existencia parcial;
- crea el sitio con el asistente y configura la tienda con pago simulado;
- edita: Capas, texto en línea, imagen, animación, orden de secciones, diseños guardados, enlaces de datos, color propio frente al del tema;
- cambia el tema y publica;
- edita los componentes globales y su sobrescritura por página;
- restaura una versión y reactiva la otra;
- revisa el borrador: las 16 páginas sin avisos, la miniatura del asistente cargada y una referencia a un componente inexistente reportada como tal.

**Fase `visit`** (23 pasos, en Chromium y en WebKit):
- 16 páginas a tres anchos sin desbordes;
- primera pantalla del teléfono, objetivos táctiles y búsqueda escrita y enviada (teléfono y escritorio);
- altura del inicio en tableta y teléfono contra la línea base;
- tarjetas alineadas por fila en /catalogo y /ofertas a tres anchos;
- categorías reales en el filtro y ningún enlace interno roto;
- newsletter: inválido sin confirmación, válido guardado;
- componentes globales;
- flujo por categoría;
- verdad de las tarjetas y filtros; /ofertas directa y `?oferta=1`;
- fuentes y colores, movimiento reducido, aislamiento entre empresas;
- carrito vacío, favoritos;
- compra a 390 y 1440 px con cupón, entrega y pago simulado.

WebKit avisa como "access control checks" las peticiones que cancela al navegar. El laboratorio las cuenta aparte (`abortedOnNavigation`): con la página ya cargada no aparece ninguna.

**Fase `volume`** (después de las dos visitas; 3 pasos por motor): agrega 120 productos (una categoría, 3 marcas, uno de cada cinco en oferta), los selecciona en el sitio y vuelve a publicar. Luego mide:
- paginación de 142 productos (8 páginas de 20, cada producto una sola vez);
- búsqueda exacta, filtros de categoría y marca, orden por precio y nombre, páginas de /ofertas;
- tiempos.

WebKit corre al final y borra los productos de volumen, para que una nueva fase `build` encuentre el catálogo de 22.

```
PHASE=build node scripts/test-website-mercado.mjs
PHASE=visit WEBSITE_TEST_BROWSER=chromium node scripts/test-website-mercado.mjs
PHASE=visit WEBSITE_TEST_BROWSER=webkit node scripts/test-website-mercado.mjs
PHASE=volume WEBSITE_TEST_BROWSER=chromium node scripts/test-website-mercado.mjs
PHASE=volume WEBSITE_TEST_BROWSER=webkit node scripts/test-website-mercado.mjs
```

El API importa los módulos de la plantilla. Después de cambiar la plantilla hay que reiniciar el API del laboratorio y reconstruir su bundle web antes de la fase `build`.

Variables: `RUNLY_WEBSITE_PRIVATE_DIR`, `RUNLY_WEBSITE_REVIEW_DIR` y `RUNLY_LAB_SESSION`, como en el laboratorio de Aurum.

## Resultados

Pila desechable local, pagos simulados.

| Prueba | Resultado |
| --- | --- |
| Laboratorio, fase `build` (Chromium) | 13/13; 0 errores de servidor, 0 de navegador |
| Laboratorio, fase `visit` en Chromium | 23/23; 0 errores de servidor, 0 de navegador |
| Laboratorio, fase `visit` en WebKit | 23/23; 0 errores de servidor, 0 de navegador; las peticiones canceladas al navegar se cuentan aparte (ver arriba) |
| Laboratorio, fase `volume` (142 productos) | Chromium 3/3: primera página 562 ms, cambio de página más lento 223 ms, búsqueda 620 ms. WebKit 4/4, con la limpieza: 1,698 ms, 579 ms y 793 ms |
| Altura del inicio | 834 px: 9,068 → 6,248 (−31.1 %). 390 px: 7,775 → 6,784 (−12.7 %). Iguales en los dos motores |
| `test-website-postgres.mjs --templates-only` | 40 pass, 0 fail. Incluye las 13 plantillas originales, Aurum, el Mercado histórico y Mercado Next |
| `test-website-postgres.mjs --w5-only` | 2 pass, 0 fail (contrato del catálogo con `onSale`) |
| Pruebas unitarias de plantillas, catálogos y `website-blocks` | 39 pass, 0 fail |

Verificado de nuevo: 2026-12-21, después de las correcciones de la revisión de aceptación.

**Defectos que encontró el laboratorio y se corrigieron antes de cerrar** (primera entrega):
- Error de hidratación (React #418) en `/ofertas?oferta=1`: el chip de ofertas ahora se dibuja después de hidratar.
- Chips de categoría encimados en el teléfono: ahora tienen ancho mínimo.
- En teléfono y tableta el carrito solo se alcanzaba abriendo el menú. Ahora hay un botón "Carrito" junto a la búsqueda en el componente global, visible solo por debajo de escritorio. La prueba ahora exige que el enlace sea el elemento que recibe el toque.
- Las marcas del laboratorio no se guardaban porque el API de productos no tiene marca. Ahora se asignan por importación.

## Evidencias

`.artifacts/website-mercado/` (fuera del repositorio):
- `index.html` reúne resultados, antes y después, todas las páginas por motor y ancho, editor, flujos e imágenes;
- `fixes/index.html` reúne solo las comparativas y evidencias de las correcciones de la revisión;
- `results/` guarda el JSON de cada fase;
- `renders/` guarda las fuentes de los renders.
