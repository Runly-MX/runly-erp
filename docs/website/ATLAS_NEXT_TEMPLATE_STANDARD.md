# Atlas Next: estándar común de plantillas premium

Consolida las capacidades que usarán todas las plantillas renovadas de Runly Website. Aurum Luxury Commerce es la primera implementación. No abre W7 y no reconstruye el motor de Website.
Antecedentes: `WEBSITE_TEMPLATE_CATALOG_AUDIT.md`, `AURUM_LUXURY_COMMERCE.md`, `WEBSITE_RELEASE_ACCEPTANCE.md`.

## Veredictos

| Ámbito | Veredicto | Motivo |
| --- | --- | --- |
| Desarrollo local | APTO | Suites unitarias verdes, suite Postgres de plantillas 38/0 (incluida la prueba 38 de Tienda), laboratorio Aurum en Chromium y WebKit sobre el candidato Atlas 0.15.0. |
| Atlas 0.15.0 | CANDIDATO LOCAL | Commits locales en `atlas-web-builder`; tgz solo en `.artifacts/atlas-next-standard/package`. El 0.14.0 publicado no se tocó. |
| Developer Hub | COMPATIBLE (5 de 6) | Los 17 casos de validación del Hub y los informes de 5 borradores pasan el contrato. Nexora Digital no se declara validada: su lectura devuelve `INTERNAL_ERROR`. |
| Publicación | NO REALIZADA | Sin push, npm, imágenes Docker ni despliegues. |

## 1. Contrato común (`runly.website-template`, contrato 1)

No es un tercer formato. Es un **descriptor** que se deriva de los dos formatos que ya existen:

- Plantillas integradas del ERP (`apps/desktop/src/website/runlyTemplates/*`) mediante `describeBuiltInTemplate(template)`.
- Paquetes ZIP de Developer Hub (`runly.website-template`, formatVersion 2, Studio Interchange) mediante `describeWebsitePackage({ manifest, report, content }, { id, version })`.

Código: `packages/studio-interchange/src/website-template-contract.js` (export `@runly/studio-interchange/website-template-contract`).

| Campo | Integrada | Paquete Hub |
| --- | --- | --- |
| `id`, `version` | `template.id`, `template.version` (semver; `null` en históricas) | `resourceKey` del Hub; versión solo si es semver |
| `siteModes` | `template.siteModes` (históricas: todos los modos) | `[manifest.siteKind]` |
| `builder.min` | `template.builder.min` (históricas: `null`) | `manifest.builder.min` |
| Metadatos y previsualizaciones | `label`, `description`, `category`, `preview` | `title`, `summary` |
| Tema e identidad | `themeTokens` (tokens builder: `color`, `font`, `radius`, `shadow`, `space`) | `content.theme` |
| Páginas, rutas y navegación | `pages[]` con `path`, `isHome`, `required` | `manifest.pages[]` |
| Composiciones (diseños guardados) | biblioteca de secciones (`compositions`), se insertan como copias editables | — |
| Composiciones globales (sincronizadas) | `components: { [id]: { name, page } }`, referenciadas con `ComponentRefBlock` | `report.components` (el paquete las expande al instalar) |
| Documentos nativos | documentos Atlas por página, pasados por `conformTemplateDocument` | `pages/*.json` del paquete |
| Recursos gráficos y tipográficos | `assets.root` (imágenes empaquetadas), `fonts` del tema | `manifest.assets`, `assetPolicy` |
| Vinculaciones dinámicas | `_bind` encontrados en los documentos | (los reporta el validador) |
| Dependencias funcionales | derivadas de los bloques: `catalog`, `blog`, `bookings`, `forms`, `restaurant` | `report.requirements` o derivadas del manifiesto |
| Requisitos de instalación | `install.theme`, `install.compositions`, `install.forms` | igual |

`checkTemplateCompatibility(descriptor, { atlasVersion, siteType })` devuelve los problemas que impiden instalar: `template_version_invalid`, `builder_unsupported` (la plantilla exige un Atlas más nuevo que el adoptado o candidato), `site_mode_unsupported` y `pages_invalid`.

### Instalación

Las dos rutas terminan en `applyResolved` (`apps/api/src/services/website-template-service.js`):

- Integradas: `apply` con `describeBuiltInTemplate`. Paquetes Hub: `applyBundle` con `describeWebsitePackage` (`marketplace/website-import-service.js`).
- La compatibilidad se comprueba **dentro de la transacción**. Un fallo responde 409 sin escribir nada. El modo de sitio solo se exige a las integradas: los paquetes históricos no lo declaraban con fiabilidad.
- Idempotente: recibo `template.apply:<siteId>` con la clave de idempotencia; un reintento devuelve el mismo resultado.
- Aislada por empresa y sitio: todas las lecturas y escrituras llevan `companyId` y `siteId`; el laboratorio comprueba que otra empresa recibe 401, 403 o 404 al leer el sitio o al aplicar una plantilla.
- Sin sobrescrituras: CAS sobre `draftRevision`, `route_conflict` 409 si una ruta ya existe y no se pidió `replaceExisting`, las composiciones existentes conservan su nombre, el tema solo se crea con `includeTheme`.
- Auditoría con `templateId`, `templateVersion` y `contract`.

### Composiciones globales (encabezado, pie, barra de anuncios)

Ampliación del 2026-12-21 (etapa 2B-4 de `docs/superpowers/specs/2026-11-23-website-synced-components-design.md`):

- Una plantilla declara `components` y sus páginas los referencian con `ComponentRefBlock`. El sitio guarda una sola definición por composición en el borrador (`draftIdentity.components`).
- Al instalar, `applyResolved` agrega solo las composiciones que usan las páginas elegidas, después de los mismos pasos que las páginas (imágenes, conform, formularios, marca) (`website-template-components.js`). Una definición idéntica se reutiliza. Si el sitio ya tiene otra con ese id, la de la plantilla entra como `<id>-2` y la del sitio no se toca. Agregar composiciones nuevas exige `website.site.update`. Una referencia sin definición responde `component_unresolved` antes de escribir nada. Los sitios existentes no se migran.
- Edición global: Atlas › Componentes, o «Editar componente» en el inspector de la referencia. El cambio queda en el borrador hasta publicar. Cada versión publicada guarda el árbol expandido, así que volver a una versión anterior devuelve su encabezado y su pie.
- Por página: «Sustituir por» cambia la composición solo en esa página (Atlas 0.15.0). Eliminar la referencia la oculta solo en esa página. El contenido (textos, enlaces, imágenes) se puede cambiar por página sin tocar la definición. «Desvincular» crea una copia independiente.
- La vista previa de plantillas y el filtro de compatibilidad leen las definiciones; un catálogo sin `NavbarBlock` no ofrece una plantilla cuyo encabezado lo usa.

### Adaptadores para plantillas y documentos históricos

- Plantillas sin `version`, `siteModes` ni `builder`: descriptor con valores históricos (todos los modos, sin mínimo).
- `conformTemplateDocument` elimina las propiedades y claves de efectos que el catálogo activo no conoce (`knownEffectKeys`, por ejemplo `_bind.link` en 0.14.0).
- Sin la capacidad `themeColors` (Atlas 0.14.0), `var(--atlas-color-<clave>, #hex)` se resuelve a su `#hex` (`resolveThemeColorRefs`).
- Los campos nuevos de 0.15.0 (`ignoreUrl`, `titleTag`, `TypewriterBlock.tag`) no tienen `defaultProps`: un documento insertado con 0.14.0 no los arrastra.

### Aurum como primera implementación

`aurum/index.js`: `version: '1.0.0'`, `siteModes: ['ecommerce']`, `builder: { min: '0.14.0' }`, `category: 'tienda'`. Las 13 plantillas originales se describen con el adaptador histórico.

## 2. Sistema de diseño y temas

- Atlas 0.15.0: los colores de las secciones compuestas usan `var(--atlas-color-<clave>, #hex)`. Fondo, superficie, texto, bordes, principal y acento heredan del tema; el hex queda como respaldo.
- `ColorInput` ofrece muestras del tema ("Tema: acento"): el elemento queda **vinculado** y sigue los cambios globales. Un color escrito a mano es una **personalización explícita** y ningún cambio global la toca.
- Los presets de botón usan los tokens de radio y sombra (`outlinePill` nuevo).
- Tema builder: claves `surface` ("Superficie") y `border` ("Bordes") en el editor de colores.
- Coherencia entre vistas: el editor, la vista previa, el SSR y el sitio publicado leen las mismas variables `--atlas-*`. Corrección de esta entrega: **la publicación ahora resuelve el tema igual que la vista previa**. Antes, un sitio sin tema elegido explícitamente publicaba el tema por defecto de Atlas aunque la vista previa mostrara el tema guardado del sitio (`website-release-service.js`).

## 3. Tipografía web

- Decisión: **WOFF2 alojadas en el mismo origen**, sin CDN externo. 28 familias OFL del selector, 66 caras, subconjunto latino y ejes variables fijados salvo el peso: 2,4 MiB en total; la más pesada es Merriweather (207 KB).
- Generación: `scripts/build-website-fonts.mjs` (fonttools + brotli; `FONTTOOLS_PYTHON`). Salida: `apps/api/public/website-fonts/` con `fonts.json` y los textos de licencia OFL.
- Servicio: `GET /public/website/fonts/:file` (`font/woff2`, caché de 7 días, `nosniff`, CORS abierto). La lista blanca del guardián de origen incluye `fonts/`.
- Carga: el HTML de la release emite `@font-face` con `font-display: swap` solo para las familias que usa el tema y la página, más `preload` de títulos y cuerpo (máximo 2). No bloquea el renderizado.
- Sustitución: el editor de tipografía de builder escribe `tokens.font.heading` y `tokens.font.sans`.
- Regla de títulos: la fuente de títulos del tema llega a h1-h6 salvo que el elemento tenga su propia `font-family`.

## 4. Componentes de comercio dinámico (generales, no exclusivos de Aurum)

- Disponibilidad: `HAS_VARIANTS` / `VARIANT_AVAILABLE` y `variant_in_stock` en `catalog-public-service.js`; `productScope` usa las variantes cuando existen. El filtro "solo disponibles" usa la misma regla.
- Radios y bordes de tienda: `RADIUS_MD/LG/PILL`, `CARD_BG` y `LINE` siguen los tokens en carrito, pago, portal, servicios y ficha.
- Navegación: `_bind.link` hace del nombre un enlace a la ficha. La imagen conserva su enlace extendido.
- Filtros por URL: la colección lee y escribe `?category=` y `?stock=1` (`urlFilters.js`) y conserva el filtro al recargar. `ignoreUrl` lo desactiva por bloque.
- Estados vacío, sin existencias y error: se muestran tal cual; los precios y el carrito siguen validados por el servidor (`quote_changed` 409).

## 5. Defectos del catálogo original

| Defecto | Corrección |
| --- | --- |
| Carruseles duplicados con movimiento reducido | Las copias `aria-hidden` se ocultan con `prefers-reduced-motion` (Cristal, Impulsa, Marquee) |
| Testimonios repetidos | Misma causa (copias del bucle) |
| h1 ausente o duplicado | Títulos de página en Tienda y Mercado; `SlideTitle` en Mercado (h1 solo en la primera); `titleTag` en LandscapeHero (Aurora: cierre en h2); Maya: Typewriter con `tag: 'h1'` (requiere 0.15.0) |
| Mercado móvil superpuesto | Sello compacto (`.mk-seal-top`, `.mk-seal-value`) |
| Alineación de Maya | Héroe a 1280 px de ancho máximo |
| Prueba 38 de Tienda | Diagnosticada: no era un defecto de Tienda ni del contrato. El arnés no aplicaba la migración `catalog_price_rules` (500), no rellenaba los datos de W6 y usaba una inyección de Stripe obsoleta. El arnés se actualizó al contrato W6 (más estricto); ahora pasa. |

Comprobación SSR de h1 en las 86 páginas de las plantillas: con 0.14.0 solo queda Maya (0 h1), que se resuelve con 0.15.0.

## 6. Aurum consolidada

- Paleta vinculada al tema (`bg`, `surface`, `fg`, `muted`, `border`, `accent`) y tipografía de títulos desde el tema.
- Tarjetas: el nombre enlaza a la ficha y la disponibilidad respeta las variantes.
- Navegación: el menú se pliega por debajo de 1024 px (siete enlaces, marca y carrito no caben en tablet; antes desbordaba 14 px a 834 px).
- **Páginas de categoría** (`/anillos`, `/collares`, `/aretes`, `/pulseras`): se **conservan**. Con los filtros por URL, `/catalogo?category=anillos` ya ofrece el listado. Las páginas propias siguen aportando un héroe editorial, texto de colección y rutas indexables. Eliminarlas o sustituirlas por redirecciones es decisión del propietario.

## 7. Developer Hub

- Los 17 paquetes de `runly-developer-hub/tests/fixtures/marketplace-validation/website` obtienen con el nuevo Interchange el mismo veredicto que espera el Hub (`results/hub-fixtures.json`).
- Borradores del publicador (solo lectura con `runly_resource_get`; sin validar, modificar, publicar ni aprobar):

| Borrador | Rev. validada | Resultado Hub | Advertencias | Atlas mín. | Modo | Contrato 0.14.0 / 0.15.0 |
| --- | --- | --- | --- | --- | --- | --- |
| KYNTRA Motion Commerce | 8 | passed | 26 (licencias, recursos sin uso) | 0.10.0 | ecommerce | compatible |
| SENDA | 31 | passed | 1 (recurso sin uso) | 0.9.0 | ecommerce | compatible |
| ALMA VALLARTA | 27 (borrador en 28) | passed | 29 (licencias) | 0.8.1 | website | compatible |
| MawCare | 13 | passed | 0 | 0.8.1 | website | compatible |
| Elevate Wellness | 6 | passed | 1 (licencia) | 0.3.5 | website | compatible |
| Nexora Digital | - | **no validada** | `runly_resource_get` devuelve `INTERNAL_ERROR` (dos intentos) | - | - | sin evidencia |

Detalle: `results/hub-drafts.json`.

## 8. Validación integrada

| Prueba | Resultado |
| --- | --- |
| Unitarias Atlas | 409/409 (vitest), lint y build |
| Contrato, conform, fuentes, bloques | verdes (`website-template-contract`, `website-template-conform`, `website-fonts`, `website-release-contracts`, `website-components-draft`, website-blocks) |
| Website W5, plantillas, Studio Interchange | 181/181 |
| Postgres de plantillas (desechable) | 38 aprobadas, 0 fallos, 14 omitidas (rendimiento opcional): instalación en empresa nueva, sitio existente sin sobrescritura, 13 originales, carrito y pago simulado |
| Laboratorio Aurum, construcción | 10/10 en Chromium: asistente, 19 páginas, edición individual, color propio frente a color vinculado al tema, acento global, fuente de títulos global, publicación con el runtime 0.15.0 |
| Laboratorio Aurum, visita | 13/13 en Chromium y 13/13 en WebKit: 19 páginas a 390, 834 y 1440 px sin desbordes ni errores, navegación, tema y fuentes publicados, filtros por URL y disponibilidad, movimiento reducido, aislamiento entre empresas, blog, carrito vacío y compra con variante, cupón, envío y pago simulado |

Sin Stripe real: simulador local (`scripts/fixtures/website-w6/stripe-simulator.mjs`).

## 9. Versiones

| Repositorio | Cambios |
| --- | --- |
| `atlas-web-builder` | `eb86a38`, `9cc662c`, `ae8d4a2` (0.15.0 candidato local) |
| `runly` | `434dcbabb`, `cd484dccb`, `4122da042`, `dba0a914a`, `d394d7678`, `1937534ce`, `7cf130d20`, `3d378ba83` y este documento |
| `runly-developer-hub` | sin cambios |

Paquete candidato: `.artifacts/atlas-next-standard/package/raulbellosom-atlas-web-builder-0.15.0.tgz` (sha256 `7112517e80b26429450066ef10ade662de52fd451e1ed7322237d1404fad7333`). Runtime público del candidato en `.artifacts/atlas-next-standard/runtime`.

## Regla de adopción

1. El ERP sigue fijado a 0.14.0. Con el perfil por defecto, los adaptadores dejan los documentos como 0.14.0 los entiende.
2. Adoptar 0.15.0: publicar el paquete (propietario), cambiar el pin, regenerar `block-catalog.json` desde `builder-candidates/0.15.0-erp.json`, reconstruir el runtime público y las imágenes.
3. Riesgo conocido: un campo nuevo activado en un editor con el perfil candidato y publicado con 0.14.0 se elimina al conformar. No se despliega el perfil candidato sin adoptar 0.15.0.

## Lista de comprobación para Mercado (siguiente plantilla)

- [ ] `version`, `siteModes`, `builder.min`, `category` en la definición.
- [ ] Encabezado, pie y barra de anuncios como `components` con ids prefijados por la plantilla (`mercado-header`...), nunca copiados en cada página; variantes (pie compacto) como composiciones aparte.
- [ ] Colores con `var(--atlas-color-*, #hex)`. Solo los tonos sin token quedan en hex.
- [ ] Fuentes del selector (OFL alojadas); títulos desde `tokens.font.heading`.
- [ ] Un h1 por página, navegación plegada donde no quepa, sin desbordes a 390/834/1440.
- [ ] Tarjetas con `_bind.link` en el nombre; colecciones con filtros por URL.
- [ ] Movimiento reducido: sin bucles visibles ni copias duplicadas.
- [ ] Instalación por `applyResolved` con recibo idempotente; laboratorio equivalente a `scripts/test-website-aurum.mjs`.

## Limitaciones y decisiones pendientes

1. Publicar Atlas 0.15.0 y adoptarlo (propietario).
2. Nexora Digital: el Hub devuelve error al leerla; investigar en el Hub antes de validarla.
3. Páginas de categoría de Aurum: conservar o redirigir a `/catalogo?category=` (propietario).
4. Sin región global de navegación ni pie (heredado de 0.14.0).
5. Los paquetes Hub no exigen el modo de sitio al instalar (compatibilidad con paquetes históricos).
6. Tamaño de fuentes: 2,4 MiB en el servidor. El visitante solo descarga las 1-2 familias del tema.

## Evidencias y limpieza

Paquete de aceptación: `.artifacts/atlas-next-standard/index.html` (capturas de las 19 páginas a 390, 834 y 1440 px en Chromium y WebKit, antes y después, edición individual, cambios globales de tema y tipografía, catálogo y variantes, resultados JSON).
Los laboratorios propios (`runly.session=claude-atlas-next-standard`) se eliminaron al terminar.
