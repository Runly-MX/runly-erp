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
- 17 editoriales en `apps/desktop/public/website-templates/mercado/` (328 KB) se copian a Archivos de la empresa al aplicar la plantilla.
- 24 de producto en `scripts/fixtures/website-mercado/` (388 KB) son solo del laboratorio.
- El reloj usa una carátula analógica neutra, sin parecido con marcas.

## Páginas (24)

| Ruta | Contenido |
| --- | --- |
| `/` | Portada bento, categorías visuales, novedades, promociones dobles, banner, colección por categoría, guía de regalos, tecnología, newsletter |
| `/catalogo` | Colección con búsqueda, categorías, marca, disponibilidad, orden y paginación |
| `/categorias` | Índice de las ocho categorías |
| `/tecnologia` … `/ninos` (8) | Encabezado de categoría y colección filtrada por su slug |
| `/buscar` | Resultados de búsqueda (`?q=`), con filtros |
| `/ofertas` | Colección con `?oferta=1`: solo descuentos vigentes del catálogo |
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

- **Ofertas reales.** Las colecciones de productos aceptan `?oferta=1`:
  - el API público filtra `onSale` con la misma regla que la tarjeta: precio anterior mayor que el precio, o que el precio mínimo de las variantes activas;
  - el filtro aparece como un chip "Solo ofertas ×" que se puede quitar;
  - no se agregó campo al bloque, así que el digest del catálogo de bloques 0.15.0 no cambia;
  - el chip se dibuja después de la hidratación porque el servidor no ve la dirección.
- **Marcas.** En el ERP la marca de un producto solo se asigna por importación (columna Marca, por SKU). El formulario y el API de productos no la tienen. El laboratorio la asigna así.
- **Favoritos.** Solo funcionan en la ficha del producto: el bloque necesita el contexto del producto.

## Teléfono

- La búsqueda y el carrito se ven sin abrir el menú.
- Las categorías van en un carril con desplazamiento propio. Cada chip tiene un ancho mínimo para no encogerse ni encimarse.
- Las categorías visuales van en carril horizontal y las tarjetas compactas en dos columnas.
- Los objetivos táctiles cumplen WCAG 2.2 SC 2.5.8: 24 px o el espaciado equivalente.

## Compatibilidad

- El Mercado histórico (`atlas-mercado`) sigue registrado como "Mercado (clásica)" con sus bloques. Los documentos existentes se siguen dibujando igual.
- No hay migraciones ni cambios de esquema. No se actualiza ningún sitio de cliente: la plantilla solo se usa al crear o aplicar.
- Cambios en código compartido:
  - `packages/website-blocks` (`urlFilters.js`, `productCollectionBlock.jsx`, `collectionEngine.jsx`);
  - el filtro `onSale` del API público y de la vista previa.

  Esto cambia el hash del runtime público, que se reconstruye en el siguiente despliegue. Los sitios publicados toman el runtime nuevo al volver a publicar.

## Limitaciones

- La búsqueda del encabezado es un enlace con forma de campo que lleva a `/buscar`. Atlas no tiene un campo de texto primitivo.
- `/ofertas` sin `?oferta=1` muestra todo el catálogo. Todos los enlaces de la plantilla llevan el parámetro.
- No hay forma de asignar la marca desde el formulario de producto; solo por importación. Es una brecha del catálogo, fuera de esta entrega.
- Los favoritos no están en las tarjetas.
- Las capturas de WebKit vienen del WebKit de Playwright para Windows. Ese motor dibuja las fuentes variables (Inter y Montserrat) en su instancia más delgada, aunque mide igual que Chromium. Safari real no tiene este problema; queda revisarlo en un dispositivo Apple.
- Detalles de render por mejorar: perfume algo opaco, cera de la vela plana, lentes de sol planos, fondo blanco un poco gris.

## Laboratorio

`scripts/test-website-mercado.mjs` corre sobre la pila desechable de `scripts/website-w3-lab.mjs`, con el proxy público y el simulador de Stripe (`scripts/fixtures/website-w6/stripe-simulator.mjs`).

**Fase `build`** (12 pasos):
- siembra 22 productos en 8 categorías, con marcas por importación, descuentos, agotados y variantes con existencia parcial;
- crea el sitio con el asistente y configura la tienda con pago simulado;
- edita: Capas, texto en línea, imagen, animación, orden de secciones, diseños guardados, enlaces de datos, color propio frente al del tema;
- cambia el tema y publica;
- edita los componentes globales y su sobrescritura por página;
- restaura una versión y reactiva la otra.

**Fase `visit`** (16 pasos, en Chromium y en WebKit):
- 24 páginas a tres anchos sin desbordes;
- primera pantalla del teléfono y objetivos táctiles;
- componentes globales;
- flujo por categoría;
- verdad de las tarjetas y filtros, ofertas;
- fuentes y colores, movimiento reducido, aislamiento entre empresas;
- carrito vacío, favoritos;
- compra a 390 y 1440 px con cupón, entrega y pago simulado.

WebKit avisa como "access control checks" las peticiones que cancela al navegar. El laboratorio las cuenta aparte (`abortedOnNavigation`): con la página ya cargada no aparece ninguna.

```
PHASE=build node scripts/test-website-mercado.mjs
PHASE=visit WEBSITE_TEST_BROWSER=chromium node scripts/test-website-mercado.mjs
PHASE=visit WEBSITE_TEST_BROWSER=webkit node scripts/test-website-mercado.mjs
```

Variables: `RUNLY_WEBSITE_PRIVATE_DIR`, `RUNLY_WEBSITE_REVIEW_DIR` y `RUNLY_LAB_SESSION`, como en el laboratorio de Aurum.

## Resultados

Verificado: 2026-12-21, en la pila desechable local con pagos simulados.

| Prueba | Resultado |
| --- | --- |
| Laboratorio, fase `build` (Chromium) | 12/12; 0 errores de servidor, 0 de navegador |
| Laboratorio, fase `visit` en Chromium | 16/16; 0 errores de servidor, 0 de navegador |
| Laboratorio, fase `visit` en WebKit | 16/16; 0 errores de servidor, 0 de navegador; 25 peticiones canceladas al navegar (ver arriba) |
| `test-website-postgres.mjs --templates-only` | 40 pass, 0 fail. Incluye las 13 plantillas originales, Aurum, el Mercado histórico y Mercado Next |
| `test-website-postgres.mjs --w5-only` | 2 pass, 0 fail (contrato del catálogo con `onSale`) |
| Pruebas unitarias de plantillas y `website-blocks` | 37 pass, 0 fail |

**Defectos que encontró el laboratorio y se corrigieron antes de cerrar:**
- Error de hidratación (React #418) en `/ofertas?oferta=1`: el chip de ofertas ahora se dibuja después de hidratar.
- Chips de categoría encimados en el teléfono: ahora tienen ancho mínimo.
- En teléfono y tableta el carrito solo se alcanzaba abriendo el menú. Ahora hay un botón "Carrito" junto a la búsqueda en el componente global, visible solo por debajo de escritorio. La prueba ahora exige que el enlace sea el elemento que recibe el toque.
- Las marcas del laboratorio no se guardaban porque el API de productos no tiene marca. Ahora se asignan por importación.

## Evidencias

`.artifacts/website-mercado/` (fuera del repositorio):
- `index.html` reúne resultados, antes y después, todas las páginas por motor y ancho, editor, flujos e imágenes;
- `results/` guarda el JSON de cada fase;
- `renders/` guarda las fuentes de los renders.
