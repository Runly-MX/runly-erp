# Runly Website: auditoría del catálogo de plantillas (Atlas Next)

Fecha: 2026-12-20. Base: ERP `01f695bc3`, Atlas Web Builder 0.14.0 (`953c61e`), Developer Hub `fc90e95`.

Alcance: inventario, auditoría visual, arquitectónica y funcional, clasificación, estándar Atlas Next y orden de renovación.

Fuera de alcance, por encargo: rediseñar plantillas, abrir W7, reconstruir Atlas, push, publicación y despliegue. No se tocó ningún sitio, documento ni artefacto existente.

El paquete de revisión está en `.artifacts/website-template-catalog-audit/` (ignorado por Git):

- `index.html`: galería autónoma con la matriz, las propuestas y las capturas;
- `shots/`: 147 capturas de página completa;
- `thumbs/`: miniaturas;
- `reference/`: tres capturas de Aurum;
- `results/`: los JSON de evidencia.

## 1. Veredicto

1. **El catálogo se ve bien, pero no se puede recomponer.** Las 13 plantillas integradas usan:
   - 118 tipos de bloque monolíticos de Runly más 10 de Atlas;
   - de esos 118, 105 pertenecen a una sola plantilla;
   - suman 833 campos de inspector, 80 de ellos listas en textarea con sintaxis `Nombre | Precio | Descripción`.

   Ninguna usa los elementos ni las composiciones de Atlas 0.14 (`BoxBlock`, `TextElementBlock`…), ninguna trae fotografía, ninguna vincula datos (`_bind`) y ninguna lleva versión.
2. **Ninguna plantilla integrada cumple el estándar Atlas Next (A).** Las mejores identidades (Agencia, Finora, Habitia, Aurora, Devfolio) se conservan como dirección artística y se reconstruyen.
3. **Lo reutilizable sí existe**:
   - las 9 estructuras, las 18 secciones compuestas y las 4 tarjetas de datos de Atlas;
   - los bloques dinámicos W5/W6 (colección, ficha personalizable, carrito y pago, portal, servicios reservables, blog).

   Las plantillas no los usan.
4. **Aurum todavía no es una plantilla.** Es el sitio de aceptación de W3–W6 construido desde la interfaz.
   - Aporta la arquitectura del estándar.
   - No aporta aún el listón visual: sin navegación, botones azules por defecto, colección pegada al borde y una sola foto repetida (`reference/`).
   - El estándar de §6 es provisional hasta que Aurum Luxury Commerce supere su aceptación visual.
   - Durante el cierre de esta auditoría, otra sesión empezó a incorporar Aurum como plantilla integrada nº 14 (cambios sin commit en `runlyTemplates/aurum/`, hechos con primitivas nativas de Atlas). Las capturas terminaron antes de esos cambios (20:57 frente a 21:20) y no los incluyen.
5. **Decisiones:**

   | Decisión | Plantillas |
   |---|---|
   | B, modernizar | 8 |
   | C, reconstruir | Spa y Habitia |
   | D, consolidar | Tienda en Aurum, Maya en Devfolio e Impulsa en Agencia |
   | E, retirar | Ninguna plantilla para clientes. Se retiran 3 piezas internas: código muerto y un inventario falso. |

## 2. Inventario

### 2.1 Plantillas de sitio completo (ERP)

**Fuente.** `packages/website-blocks/src/templates/*Template.js`. `apps/desktop/src/website/runlyBlocks/templates/` solo reexporta.

**Ensamblado.** `apps/desktop/src/website/runlyTemplates/index.js` (`allTemplates`) monta cada plantilla con:

- tema: `templateThemes.js`, solo colores;
- `templatePolish.js`;
- `revealSections` (`_effects.js`).

**Instalación.** `POST /website/sites/:siteId/templates/:templateId/apply` (`website-template-service.js`):

- crea borradores con CAS e idempotencia;
- respeta la release publicada (`publicReleaseUnchanged`);
- aplica marca (`website-template-branding.js`);
- sustituye `@contact`/`@newsletter` por formularios reales (`website-template-forms.js`).

**Exposición.** La selección por modo es `templatesForType()`: una plantilla aparece si todos sus bloques existen en el registro del tipo de sitio. La vista previa es `TemplatePreviewScreen`.

**Versión.** Ninguna plantilla declara versión. El cambio de una plantilla no es rastreable para el sitio que la aplicó.

| ID | Nombre | Categoría | Páginas | Tipos de bloque (Atlas) | Exclusivos | Modos | Dinámicos reales |
|---|---|---|---|---|---|---|---|
| `atlas-restaurante` | Restaurante | restaurante | 5: inicio, menú, galería, nosotros, contacto | 10 (1) | 3 | todos | formulario |
| `atlas-spa` | Spa & Bienestar | belleza | 4: inicio, servicios, equipo, contacto | 10 (1) | 3 | todos | formulario |
| `atlas-tienda` | Tienda en línea | ecommerce | 8: inicio, productos, producto, carrito, gracias, cuenta, nosotros, contacto | 18 (3) | 5 | solo Catálogo | productos, ficha con variantes, carrito, cuenta, formulario |
| `atlas-agencia` | Agencia & Portafolio | agencia | 5 | 12 (2) | 8 | todos | formulario |
| `atlas-negocio` | Negocio & Servicios | negocio | 4 | 11 (1) | 8 | todos | formulario |
| `atlas-habitia` | Habitia | mobiliario, interiorismo y decoración | 5 | 14 (1) | 10 | todos | formulario (piezas decorativas) |
| `atlas-finora` | Finora | finanzas | 5 | 17 (5) | 6 | todos | calculadora local, formulario |
| `atlas-maya` | Maya Studio | portafolio | 5 | 22 (8) | 10 | todos | formulario |
| `atlas-aurora` | Aurora Viajes | turismo y experiencias de viaje | 4 | 10 (1) | 2 | todos | formulario |
| `atlas-devfolio` | Portafolio Dev | portafolio-dev | 5 | 17 (0) | 15 | todos | formulario |
| `atlas-mercado` | Mercado | ecommerce | 8 | 15 (0) | 9 | solo Catálogo | productos, carrusel con datos, ficha, carrito, cuenta, formularios |
| `atlas-impulsa` | Impulsa Marketing | marketing | 5 | 16 (0) | 14 | todos | formularios |
| `atlas-aura` | Aura Vidrio | landing de aplicaciones digitales | 4 | 13 (0) | 12 | todos | formularios |

Notas sobre los modos:

- "Todos" significa sitio informativo, Catálogo, blog y landing (`results/inventory.json` → `modes`).
- `MenuGridBlock` solo se registra para el tipo `restaurant`, que no existe en el asistente. Ninguna plantilla lo usa, así que no bloquea a ninguna.

### 2.2 Secciones prediseñadas y composiciones (no son plantillas)

| Pieza | Ubicación | Cantidad | Naturaleza |
|---|---|---|---|
| Estructuras | `atlas-web-builder/src/templates/structures.js` | 9 | Subárboles de `BoxBlock` y elementos: Sección, Fila, 2/3/4 columnas, Cuadrícula 2 × 2, Lateral y contenido, Tarjeta, Lienzo libre |
| Secciones compuestas | `composedSections.js`, `composedSectionsW5.js` | 18 | Portadas editorial, vidrio y dividida; servicios; cifras; galerías; testimonios; FAQ; boletín; contacto y cita; barra; pie; encabezado de colección; CTA |
| Tarjetas de datos | `composedSectionsW5.js` | 4 | Producto editorial, producto compacta, artículo y servicio, vinculables al registro |
| Secciones editables del ERP | `apps/desktop/src/modules/runly.website/lib/editableSections.js` | 2 | "Portada editorial" (mismo nombre que la de Atlas en la misma paleta) y "Dos tarjetas adaptables" |
| Portadas insertables | `buildRunlyTemplates()` en `@runly/website-blocks`, usado por `SiteEditorScreen` y `WebsitePageEditorScreen` | 5–6 por tipo | La portada completa de una plantilla insertada como bloque de la paleta; las ramas `bookings` y `restaurant` nunca se ejecutan |
| Mis diseños | tabla de composiciones por sitio (ERP) y recurso `website_compositions` del Hub | datos del usuario | Composiciones guardadas desde el editor; fuera de esta auditoría porque son contenido de clientes |
| Bloques de giro | `packages/website-blocks/src/*Blocks*.jsx` | 118 usados por plantillas | Secciones monolíticas usadas como plantilla (§3) |

### 2.3 Developer Hub

- El repositorio del Hub no empaqueta plantillas Website. Solo contiene el formato (`website-template-package.md`), el validador, el servicio de composiciones y 17 ZIP de prueba de validación.
- Los `website_template` reales son borradores del publicador, consultados en solo lectura por el MCP del Hub.
- Ninguno tiene revisión ni publicación. No se renderizaron: descargar sus ZIP privados requiere aprobación en el portal.

| Recurso | Tipo | Páginas | Atlas mín. | Recursos | Primitivas/bloques | Licencia | Lectura |
|---|---|---|---|---|---|---|---|
| SENDA — Tu oficina, sin fronteras | ecommerce | 7 | 0.9.0 | 16 | 506/562 | propia | Comercio editorial con fotos propias; mejor candidato de recursos para la familia de comercio |
| KYNTRA — Motion Commerce | ecommerce | 8 | 0.10.0 | 19 | 134/160 | desconocida (26 avisos) | No reutilizar recursos hasta revisar licencias |
| ALMA VALLARTA — Descubre el Pacífico | informativo | 6 | 0.8.1 | 29 | 276/297 | desconocida (29 avisos) | Base posible de fotografía para Aurora |
| MawCare — Premium Cat Care | informativo | 8 | 0.8.1 | 26 | 770/798 | CC0-1.0 | Nicho, en inglés; recurso comunitario |
| Elevate Wellness | informativo | 2 (EN/ES) | 0.3.5 | 9 | 0/28 | MIT sin revisar | Prototipo con bloques antiguos (auditoría 2026-11-11) |
| Nexora Digital — Premium Tech Services | ? | ? | ? | ? | ? | ? | El Hub respondió `INTERNAL_ERROR` dos veces; no verificado |

**Contraste.** Los borradores del Hub ya se construyen con primitivas y fotografía empaquetada (`assetPolicy: packaged-raster-v1`). El catálogo integrado no.

**Instalación.** Un paquete del Hub entra por `website-template-preparation-service.js` (`sectionsToAtlasPage`, enlace de imágenes por SHA-256 a `file:<id>`). Una plantilla integrada entra por `apply`. Son dos formatos y dos rutas para el mismo concepto.

## 3. Auditoría arquitectónica

Clasificación de los elementos de las 13 plantillas:

| Clase | Qué es | Ejemplos |
|---|---|---|
| Primitivas editables | Elementos de Atlas | Ninguno en las plantillas integradas |
| Composiciones editables | Subárboles de `BoxBlock` y elementos | Ninguna en las plantillas; solo en la paleta (§2.2) |
| Secciones estáticas rígidas | Bloques de giro con textareas de lista y arte SVG dentro del componente | `Resto*`, `Spa*`, `Agency*`, `Biz*`, `Habitia*`, `Maya*`, `Dev*`, `Im*`, `Cr*`, `Fin*` (salvo la calculadora), `LandscapeHero`, `Chapter` y los `Mercado*` estáticos |
| Bloques convertibles | Genéricos compartidos que ya tienen equivalente compuesto | `TestimonialsBlock`, `QuoteBlock`, `FeaturesSectionBlock`, `ServicesGridBlock`, `StatsBlock`, `TeamGridBlock`, `MarqueeBlock`, `CtaBannerBlock`, `SiteFooterBlock`, `NavbarBlock` |
| Dinámicos protegidos | Conservan comportamiento y contrato de datos; no se descomponen | `ContactFormBlock`, `ProductsGridBlock`, `ProductDetailBlock` (variantes), `CartPageBlock`, `AccountPortalBlock`, `MercadoPicksBlock`, la búsqueda de `MercadoHeaderBlock`, `FinCalculatorBlock` |
| Obsoletos | Superados por W5/W6 o por elementos | `ProductDetailBlock`/`CartPageBlock` frente a la ficha W5 y el carrito y pago W6; `HeroBlock`, `CounterBlock`, `TypewriterBlock`, `TextBlock`, `HeadingBlock` y `SectionBlock` frente a elementos y estructuras |
| Con limitaciones de edición | Contenido en textarea con separadores; sin elementos seleccionables, recolocables ni con imagen propia | Todos los de giro |

### 3.1 Cómo reconstruir con Atlas 0.14

- Cada sección rígida pasa a una composición: estructura más elementos, guardable en Mis diseños.
- El arte SVG que hoy vive dentro del componente sale como archivo SVG redistribuible y se usa con `ImageElementBlock` o como forma decorativa.
- Las listas en textarea pasan a tarjetas repetidas, o a tarjetas de datos vinculadas cuando el contenido ya existe en el ERP: productos, servicios o artículos.
- Los dinámicos protegidos se quedan como bloques; solo cambian su envoltura y su estilo.
- No se usa HTML incrustado ni se crea un bloque monolítico nuevo para rediseñar.

## 4. Auditoría visual

**Método.** Un laboratorio temporal servido por el Vite de desarrollo ya en marcha (sin reiniciarlo). Pinta cada página con `AtlasWebRenderer mode="public"` dentro de `RunlySiteFrame`, igual que `TemplatePreviewScreen`.

**Capturas.** Playwright (Chromium) con `prefers-reduced-motion: reduce`, para que las animaciones de entrada no dejen bandas vacías en una captura de página completa:

- portada a 1440, 834 y 390 px;
- páginas interiores a 1440 y 390 px.

Esto da 147 capturas.

**Medidas automáticas** (`results/render-checks.json`):

- desbordamiento horizontal;
- imágenes rotas;
- hosts externos;
- errores de consola;
- h1 y saltos de encabezado;
- controles sin nombre;
- objetivos táctiles de menos de 24 px;
- contraste aproximado contra el fondo sólido más cercano (omite texto sobre imagen o degradado).

No es una certificación WCAG. No se instaló axe para no añadir dependencias.

**Resultados comunes**

| Medida | Resultado |
|---|---|
| Desbordamiento horizontal | 0 de 147 |
| Errores de consola | 0 |
| Imágenes rotas | 0 |
| Peticiones externas | 0 |
| Fotografías | 0 en todo el catálogo. Toda la imagen es ilustración SVG o CSS propia: coherente y ligera, pero el cliente no puede poner su foto en la mayoría de las secciones. |
| Tipografía | Solo de sistema: Inter con Iowan Old Style o Georgia, más ui-monospace en Devfolio. Las identidades se distinguen por color y composición, no por letra. El tema de la plantilla solo define colores. |
| Contenido oculto hasta desplazar | Entre el 40 % y más del 90 % de la portada al cargar (`results/reveal-visibility.json`). Está en el DOM, así que no afecta a buscadores, pero una vista previa estática o una impresión salen vacías. Devfolio vuelve a ocultar 20 elementos al salir de la vista (la misma familia que la observación 9 de la liberación). |
| Movimiento reducido | En Aura e Impulsa las copias del carrusel quedan visibles: el muro de opiniones de Aura muestra las mismas seis citas cuatro veces y la nube de logos de Impulsa se repite. |
| Placeholders de vista previa | "El formulario todavía no está disponible" aparece en la vista previa de los boletines. Al aplicar, los marcadores `@newsletter` y `@contact` crean el formulario, así que es solo de la vista previa. |

**Por plantilla.** Puntuación 1–5. El diagnóstico completo está en la galería y en `results/classification.json`.

| Plantilla | Visual | Identidad | Responsive | Accesib. | Edición | Comercial | Defectos visibles |
|---|---|---|---|---|---|---|---|
| Restaurante | 3 | 4 | 4 | 3 | 2 | 3 | Sin fotos de platillos; 32 textos de bajo contraste |
| Spa | 3 | 2 | 4 | 3 | 2 | 3 | Genérica (orbe, iniciales); 7 saltos de encabezado |
| Tienda | 3 | 3 | 4 | 3 | 2 | 3 | Productos de ejemplo con arte de círculos; carrito sin h1 |
| Agencia | 4 | 5 | 4 | 4 | 2 | 4 | Ninguno grave |
| Negocio | 3 | 3 | 3 | 3 | 2 | 4 | Tabla de planes cortada lateralmente en el teléfono |
| Habitia | 4 | 4 | 4 | 3 | 2 | 2 | Piezas con precio que no se pueden comprar |
| Finora | 4 | 4 | 4 | 3 | 2 | 3 | 8 saltos de encabezado |
| Maya | 3 | 4 | 3 | 2 | 2 | 3 | Portada pegada al borde izquierdo a 1440 px; portada sin h1; 66 de bajo contraste; 20 objetivos táctiles pequeños |
| Aurora | 4 | 4 | 4 | 2 | 2 | 3 | 2 h1 en 3 de 4 páginas; 94 de 453 textos con bajo contraste |
| Devfolio | 4 | 4 | 4 | 3 | 1 | 3 | 36 iconos de enlace sin nombre; reaparición de contenido |
| Mercado | 3 | 3 | 3 | 3 | 2 | 4 | En el teléfono, la ilustración del hero se monta sobre los sellos; título partido; insignias de tiendas de apps falsas |
| Impulsa | 3 | 2 | 4 | 2 | 2 | 3 | Logos repetidos con movimiento reducido; 30 controles sin nombre |
| Aura | 4 | 4 | 3 | 2 | 2 | 3 | Opiniones cuadruplicadas con movimiento reducido; 25 controles sin nombre; botones de descarga falsos |

**Duplicados y similitudes**

- Tienda, Mercado y Habitia (y Aurum): comercio.
- Agencia, Impulsa y Negocio: servicios profesionales y agencia.
- Maya y Devfolio: portafolio personal.
- Spa y la demo Clínica Lumen: servicios con reserva.
- Aura y la demo Nimbus: landing de producto.

## 5. Auditoría funcional

| Capacidad | Real | Parcial | Decorativa |
|---|---|---|---|
| Navegación | Todas: menú con páginas reales y menú móvil | | |
| Comercio electrónico | Tienda y Mercado: catálogo, búsqueda, categorías y carrito | | Habitia: piezas y precios fijos |
| Colecciones | `ProductsGridBlock`, `MercadoPicksBlock` | Sin colecciones W5 ni tarjetas vinculadas | |
| Fichas dinámicas y variantes | `ProductDetailBlock` lee el producto y sus variantes | Ficha no personalizable; ninguna plantilla usa la ficha W5 | |
| Carrito y pago | `CartPageBlock` con datos de entrega | El pago W6 (Stripe), la página de pago y el seguimiento de pedido no están en ninguna plantilla | |
| Portal del cliente | `AccountPortalBlock` (Tienda, Mercado) | Los bloques de portal W6 no se usan | |
| Formularios | Contacto y boletín vía marcadores al aplicar | | Insignias de App Store / Google Play (Mercado, Aura) |
| Blog | | | Ninguna plantilla incluye blog |
| Reservas | | | Spa, Restaurante y Aurora dicen "Reservar", pero enlazan a contacto; ninguna usa los bloques de servicios |
| SEO | Título y descripción por página copiados al borrador | Sin canonical, sin imagen social y la descripción se repite en varias páginas | |
| Publicación | Todas pasan la apply y la publicación existentes (`website-templates-postgres.test.js`, `website-template-conform.test.js`) | | |

Modos: Tienda y Mercado solo se ofrecen en Catálogo. El resto se ofrece en los cuatro modos, aunque Habitia aparece entre las portadas de tienda del editor sin tener comercio.

## 6. Estándar Atlas Next

Provisional hasta la aceptación de Aurum Luxury Commerce. Fija la arquitectura y la calidad, no una apariencia común: cada plantilla define su identidad dentro de estas reglas.

1. **Multipágina por finalidad.** Inicio más las páginas que el giro necesita de verdad, con las páginas dinámicas que correspondan:
   - comercio: colección, producto, carrito, pago, gracias, cuenta;
   - servicios: servicios, reservar, mi reserva;
   - contenido: índice y artículo.
2. **Identidad propia.** Tema con color, tipografía (familias de marca empaquetadas, no solo de sistema), radios, espaciado y sombras; logotipo y nombre por `applyTemplateBranding`.
3. **Estilos globales.** Las secciones referencian tokens del tema (`var(--atlas-…)`) en lugar de colores fijos. Hoy las secciones compuestas de Atlas fijan colores como `#b45309` o `#475569`: es la primera limitación que hay que cerrar.
4. **Navegación y pie como composiciones** (Barra de navegación y Pie de página de Atlas), con el carrito o la cuenta como piezas dinámicas protegidas.
5. **Secciones reutilizables**: cada sección es una composición que el usuario puede guardar en Mis diseños y reutilizar en otra página.
6. **Elementos independientes**: todo texto, botón, imagen, icono y forma se selecciona, mueve, reestiliza y elimina por separado. Cero textareas con separadores.
7. **Composición con Flexbox y Grid**: filas, columnas y cuadrículas con su variante de tableta y móvil (`tablet*`/`mobile*`). El lienzo libre solo para adornos.
8. **Posicionamiento libre** solo en piezas decorativas y siempre con su posición móvil definida.
9. **Estilos avanzados de 0.14**: degradados, vidrio, sombras propias, estados de cursor y pulsación, decoración y transformación de texto.
10. **Animaciones de Atlas** (`_animation`, `_scrollReveal`, `_stagger`):
    - en lugar del movimiento propio de cada bloque;
    - con `prefers-reduced-motion` respetado;
    - sin copias visibles de carruseles;
    - sin volver a ocultar lo ya mostrado.
11. **Responsive verificado** a 390, 834 y 1440 px:
    - sin desbordamiento;
    - objetivos táctiles de al menos 24 px;
    - un h1 por página y sin saltos de nivel;
    - contraste AA en el texto.
12. **Contenido dinámico** con tarjetas vinculadas (producto, servicio, artículo) dentro de colecciones e índices. Ningún precio ni producto escrito a mano si el ERP ya lo tiene.
13. **Recursos gráficos**:
    - fotografía e ilustración propias o con licencia redistribuible declarada;
    - WebP o SVG optimizados, referenciados como `file:<id>` al instalar;
    - sin enlaces externos.
14. **Un formato y una ruta de instalación**: la plantilla es datos en el formato del Hub (`runly.website-template`), validada por el validador compartido e instalada por la misma preparación. Las integradas dejan de ser código importado por el API desde `apps/desktop`.
15. **Compatibilidad ERP y Hub**: `builder.min` 0.14.0 y `catalogDigest` del catálogo publicado; mismo paquete en el Hub y en el ERP.
16. **Versionado**: versión semántica y changelog por plantilla. El sitio guarda qué versión aplicó. Una versión nueva nunca modifica sitios ya creados.
17. **Previsualización en el catálogo**: capturas reales a 1440 y 390 px generadas del paquete, más la vista previa navegable actual.

## 7. Propuestas individuales

Cada propuesta completa está en la galería: dirección, páginas, secciones, integraciones, bloques a sustituir, recursos, límites, prioridad y complejidad. Resumen:

| Plantilla | Decisión | Dirección | Integraciones nuevas | Límites detectados en Atlas | Prioridad · complejidad |
|---|---|---|---|---|---|
| Mercado | B | Tienda multicategoría con las secciones de comercio de Aurum | Colección W5, ficha W5, pago y portal W6 | Carrusel horizontal de colección no existe como composición; conservar `MercadoPicksBlock` | 1 · L |
| Tienda | D → Aurum | Absorbida por la familia de comercio; no se ofrece a instalaciones nuevas cuando Aurum se acepte | — | Observación 1 (tarjeta sin enlace a ficha) | 1 · S |
| Restaurante | B | Bistró editorial con fotografía | Carta desde el Catálogo; mesas con Bookings | No hay tarjeta de carta (nombre ··· precio); reserva de mesas sin validar | 2 · M |
| Spa → Bienestar y servicios | C | Servicios con reserva (spa, estética, clínica, yoga) | Servicios reservables, Reservar, Mi reserva | Observación 7 de Bookings | 3 · M |
| Negocio | B | Corporativo editorial con blog | Blog W5; opcional agendar diagnóstico | Tabla comparativa responsive → tarjetas en móvil | 4 · M |
| Agencia (+ Impulsa) | B (+ D) | Conservar la identidad lima y negro; variante marketing | Blog W5 para casos | Texto en curva y cifras con contorno | 5 · M |
| Aurora | B | Turismo y experiencias de viaje, editorial con fotografía | Bookings para salidas; blog como diario | Viajes de varios días con cupo | 6 · M |
| Devfolio (+ Maya) | B (+ D) | Familia de portafolio personal con dos identidades | Blog W5 | — | 7 · S |
| Finora | B | Mantener el verde y la maqueta | Formulario de solicitud | La calculadora sigue como bloque protegido | 8 · M |
| Aura | B | Landing de aplicaciones digitales con efectos 0.14 | Lista de espera, FAQ | Degradado de malla | 9 · M |
| Habitia | C | Mobiliario, interiorismo y decoración (variante de la familia de comercio) | Catálogo, ficha, carrito | Depende de Aurum | 10 · M |

Piezas que no son plantillas para clientes:

| Pieza | Decisión | Motivo |
|---|---|---|
| Estructuras y secciones compuestas de Atlas | A | Base del estándar; añadir tokens de tema |
| `editableSections.js` | D | Consolidar en Atlas; nombre duplicado "Portada editorial" en la paleta |
| `buildRunlyTemplates` en la paleta del editor | E | Retirar cuando existan secciones de reemplazo; inserta monolitos y tiene ramas muertas |
| `templateNegocio.js` y `templateRestaurante.js` | E | Código muerto; 1269 líneas sin ningún import |
| `allRunlyTemplates` de `@runly/website-blocks` | E | Lista 6 de 13 plantillas y nadie lo consume |

Compatibilidad:

- Retirar una plantilla del catálogo de nuevas instalaciones no borra su código: sus bloques siguen registrados para los sitios que la aplicaron, y las releases publicadas fijan su runtime.
- No se migra ni se republica ningún sitio de forma automática.

## 8. Orden de renovación

Una plantilla por vez, cada una en una sola entrega con su aceptación visual y funcional.

0. **Aurum Luxury Commerce**: en otra sesión; al aceptarse fija la familia de comercio y releva a Tienda.
1. **Mercado**: el mayor valor comercial; reutiliza ficha, carrito, pago y portal de Aurum.
2. **Restaurante**: giro de alto volumen y conexión con POS; primera carta desde el Catálogo y mesas con Bookings.
3. **Bienestar y servicios** (desde Spa): Bookings ya aceptado en Clínica Lumen.
4. **Negocio**: servicios profesionales con blog y formularios (patrones de Vértice).
5. **Agencia**: absorbe Impulsa.
6. **Aurora**: diversidad de industria; necesita fotografía y una decisión sobre salidas en Bookings.
7. **Portafolio personal**: Devfolio, absorbe Maya.
8. **Finora**.
9. **Aura**: modo Landing, efectos de Nimbus.
10. **Habitia**: mobiliario, interiorismo y decoración, variante de comercio.

Clasificación corregida (2026-12-20): Aurora es turismo y experiencias de viaje, Habitia mobiliario, interiorismo y decoración, Aura landing de aplicaciones digitales. Todas las plantillas existentes se conservan provisionalmente: consolidar la arquitectura no elimina las identidades visuales de Tienda, Maya o Impulsa. El rediseño general del catálogo no ha comenzado.

Antes del paso 1 conviene cerrar dos piezas transversales: tokens de tema en las secciones compuestas de Atlas (§6.3) y el formato único de plantilla como datos (§6.14). Si no, cada plantilla renovada nace con colores fijos y en el formato que se va a retirar.

## 9. Pruebas y evidencias

| Evidencia | Resultado |
|---|---|
| Inventario generado del registro real (`results/inventory.json`) | 13 plantillas, 67 páginas, 128 tipos de bloque, modos calculados con `buildRunlyBlocks` |
| Capturas (`shots/`, `thumbs/`) | 147 de página completa (recortadas a 14 000 px) y 134 miniaturas; 0 errores |
| Comprobaciones automáticas (`results/render-checks.json`) | 0 desbordamientos, 0 imágenes rotas, 0 hosts externos, 0 errores de consola |
| Visibilidad de animaciones (`results/reveal-visibility.json`) | 13 portadas medidas al cargar y tras ida y vuelta |
| Clasificación (`results/classification.json`) | 13 plantillas, 6 piezas, 6 recursos del Hub, orden |
| Galería (`index.html`) | Abierta en Chromium: 29 imágenes, 0 rotas |
| Hub | 6 `website_template` leídos en solo lectura; 5 con validación, 1 sin respuesta |

Límites de esta auditoría:

- Solo Chromium.
- Contraste aproximado.
- Sin lector de pantalla real.
- Los borradores del Hub no se renderizaron.
- Las páginas dinámicas se ven con su estado de vista previa, no con un catálogo real. Las fichas y carritos con datos se aceptaron en W6 y en la liberación.

## 10. Recursos y limpieza

- **Creados y eliminados:** el laboratorio temporal `apps/desktop/.tmp/template-lab/` (servido por el Vite de desarrollo existente). Sus scripts quedan copiados en `.artifacts/website-template-catalog-audit/lab/` para repetir la medición.
- **Servicios:** ninguno iniciado ni detenido. Se reutilizaron el API (4010) y Vite (5173) en marcha.
- **Docker:** sin imágenes, volúmenes ni contenedores.
- **Conservado:** `.artifacts/website-template-catalog-audit/` (unos 29 MB), la evidencia de revisión.
- **Lecturas externas:** solo lectura del Hub por MCP, sin validaciones nuevas.
