# Website W5: contenido dinámico y CMS visual, entrega local para revisión

Diseño: `docs/superpowers/specs/2026-12-20-website-w5-dynamic-content-design.md`.
Plan: `docs/superpowers/plans/2026-12-20-website-w5-dynamic-content-plan.md`.
Evidencia: `.artifacts/website-w5-review/` (resultados, capturas, paquete y runtime; no versionado).

## Estado

| Área | Estado | Alcance real |
| --- | --- | --- |
| Atlas 0.13.0 (W4) | Congelado, listo para publicar | Sin cambios desde `585e9ca`. Suite completa del Hub y circuito HTTP ERP-Atlas-Hub reejecutados en W5. |
| Atlas 0.14.0 (W5) | Candidato local verificado | `953c61e`, tgz instalado sin alias en un consumidor aislado. No publicado en npm. |
| ERP | Perfil candidato local | Catálogos 0.14.0 detrás de `RUNLY_WEBSITE_CANDIDATE_VERSION=0.14.0` (rechazado en producción). Pins normales en 0.11.1; manifiestos y lockfile sin cambios. |
| Hub | Instantánea candidata | `0.14.0*.json` con `productionRegistered: false`; catálogo canónico idéntico byte a byte al del ERP. 0.13.0, 0.12.1 y 0.11.1 se conservan. |
| Publicación | Sin push, sin npm, sin despliegue, sin cobros | Todo queda en commits locales. |

Atlas fuente: `953c61e9469134e65553b54f5c13d5b9b95bec48`.
SHA-256 del tgz 0.14.0: `8e86cc767bc42fabafa42757d4497d823a9f8cff7f82f21bbd6a79c8856482e6`.
Hashes de los archivos instalados en `results/package-proof.json`.

Commits locales:

- Atlas: `2c6a87c`, `9f81dad`, `022cd0e`, `953c61e`.
- ERP: `802d31f02` (diseño y plan), `d501f1644`, `572e81c93`, `8752d9666`, `0d57aa50f` y el commit de esta revisión.
- Hub: `7721fd1`.

## Qué cambió

Un solo sistema de vínculos para productos, artículos y servicios. Todo sigue en el documento estructurado (`blocks` + slots): sin HTML libre, consultas ni código.

**Vínculos v2 (Atlas).** `_bind` lleva:

- un origen (`product`, `post` o `service`) y una propiedad de una lista cerrada por origen;
- opcionalmente, el número de imagen de la galería, un formato y un texto alternativo (máximo 120 caracteres, sin caracteres de control).

Formatos:

- precio: moneda, moneda redondeada, número, porcentaje de descuento;
- fecha: larga, corta, numérica, mes y año.

`_showIf` muestra u oculta un elemento según un indicador del registro (en oferta, disponible, con variantes, con imagen) o según si existe un dato.

Reglas de visualización:

- Un dato ausente oculta el elemento o muestra el texto alternativo; nunca se inventa.
- Los valores son tipados (moneda, fecha, porcentaje, imagen, acción, enlace) y conservan un `text` para compatibilidad con 0.13.

**Inspector de datos.** Al seleccionar un elemento dentro de una colección o plantilla, el panel Datos muestra:

- origen y registro de vista previa, con navegación anterior y siguiente;
- Propiedad, Número de imagen, Formato, Texto si no hay dato, Mostrar solo si y Condición;
- una muestra del valor real;
- Restablecer formato, Desvincular y Quitar condición.

En el lienzo, los elementos vinculados llevan un indicador y los ocultos por condición se atenúan.

**Un motor de colecciones (ERP).** Lo comparten la colección de productos, los productos relacionados y el índice del blog:

- tarjeta diseñable libre en el slot `card` y estado sin resultados en el slot `empty`;
- columnas por dispositivo, búsqueda, chips de categoría, marca, «solo disponibles», orden y paginación;
- estados de carga, error con «Reintentar» y vacío.

En el editor, la tarjeta se diseña una vez sobre un registro real elegido y el resto de la cuadrícula muestra solo el ritmo.

**Catálogo público ampliado.**

- Marca, filtro de disponibilidad y orden en lista blanca.
- Resumen de variantes (cantidad, rango de precio, opciones) y galería secundaria resuelta desde archivos de la misma empresa.
- Opciones del producto, productos relacionados de la misma categoría y lista de marcas.
- Ninguna respuesta incluye `company_id`, costos, códigos de barras, metadatos SEO internos ni ids de archivo.

**Ficha de producto personalizable.** `ProductDetailTemplateBlock` es una composición libre sobre el producto indicado en `?p=`. Incluye:

- galería con miniaturas y ampliación;
- selector de variantes que deriva sus opciones de las variantes reales;
- cantidad, información adicional y productos relacionados.

El precio y la disponibilidad siguen a la variante elegida. El carrito guarda ids; el pago recalcula precios en el servidor.

**Blog visual.**

- Las publicaciones sellan los datos de tarjeta: resumen, categoría, fecha e imagen destacada fijada como recurso.
- `GET /public/website/blog` filtra por categoría y pagina; `GET /public/website/blog/:slug` entrega un artículo con su documento sellado.
- El índice es el mismo motor de colecciones.
- La plantilla de artículo lee `?a=` y su cuerpo renderiza el documento del artículo con el registro del sitio.

**Vista previa del editor.**

- Rutas autenticadas `/sites/:siteId/catalog/preview` (lista, producto, relacionados) y `/sites/:siteId/blog/preview`, con borradores.
- Limitadas por empresa, sitio y permisos (`website.site.read` más `catalog.products.read` o `website.pages.read`).

**Secciones y tarjetas nuevas (Atlas).**

- Tarjetas de datos: producto editorial, producto compacta, artículo y servicio.
- Secciones: portada dividida con cifras, encabezado de colección, galería uniforme, testimonios en cuadrícula, banda de cifras, preguntas frecuentes, boletín, contacto y solicitud de cita, barra de navegación y pie de página.
- Tipografía con `textDecoration` y `textTransform`.
- Los bloques históricos siguen disponibles.

## Defectos encontrados por el laboratorio real y corregidos

1. **No se podía publicar un sitio con más de unas decenas de páginas.** La activación reescribía todas las páginas y artículos en cada publicación. Cada escritura paga el guardián por fila del ciclo de vida de empresas (unos 110 ms por fila en el laboratorio), así que la transacción superaba su límite de 5 s y respondía 500.
   - Ahora solo se escriben las proyecciones que cambian; contenido y versiones solo de las rutas distintas a la versión activa.
   - La transacción tiene un límite explícito y acotado.
2. **Cada publicación cambiaba la fecha de todos los artículos.** Ahora un artículo conserva su primera fecha de publicación. La prueba de PostgreSQL lo fija: republicar sin cambios no altera fechas ni crea versiones.
3. **`GET /sites/:siteId/pages` devolvía solo las 30 páginas más recientes.** Las más antiguas (la portada) desaparecían en silencio de la hoja de publicación y de la vista previa.
4. **La solicitud de publicación aceptaba 100 ids de página en dos lugares,** mientras la hoja envía todas las páginas guardadas y una versión admite 1000. Alineado en 1000.
5. **Las fechas de captura llegaban como texto tras el recibo idempotente:** `toISOString` fallaba al publicar artículos (encontrado por la prueba de PostgreSQL).

## Verificación ejecutada

| Comprobación | Resultado |
| --- | --- |
| Atlas unitarios / lint / build | 403 aprobados en 63 archivos; lint y build aprobados |
| Prueba de paquete 0.14.0 | tgz exacto instalado sin alias; SSR con vínculos v2 (moneda, texto alternativo, condición, dato ausente oculto); pins y lockfile sin cambios |
| ERP contratos (website, catálogo, interchange, website-blocks, servicios) | 554 aprobados |
| PostgreSQL desechable | 92 aprobados, incluidas las nuevas pruebas W5 de catálogo y blog; contenedor y red retirados |
| Build web normal (pin 0.11.1) | Aprobado; los bloques W5 quedan apagados en ese pin |
| Hub `pnpm test` | 861 aprobados, 7 omitidos, 0 fallos (antes y después de la instantánea 0.14.0) |
| Hub integración Website (W4, circuito HTTP ERP-Atlas-Hub) | 10 aprobados, 1 omitido (movimiento: la raíz del validador no tiene el contrato de efectos) |
| Editor real ERP sobre Aurum | Chromium 10/10 y WebKit 10/10; sin 5xx, sin errores de navegador y sin campos privados en respuestas públicas |

Casos del recorrido (`scripts/test-website-w5-editor.mjs`):

1. **Colección con tarjeta diseñada desde cero.**
   - Imagen, nombre, precio con formato de moneda, botón al detalle, todo vinculado en el inspector.
   - Navegación entre registros reales; vincular y desvincular.
   - Filtros; guardar en Mis diseños; cerrar y reabrir.
2. **Portada editorial:** portada dividida más una colección que reutiliza la tarjeta guardada.
3. **Segunda colección** con la tarjeta compacta y orden inicial por precio.
4. **Ficha de producto:** galería, variantes, cantidad y relacionados; la vista previa cambia de producto real en el lienzo.
5. **Página de contacto y solicitud de cita.**
6. **Blog:** índice con filtro de categoría enlazado a la plantilla de artículo, con vista previa de un artículo real.
7. **Recorrido del comprador:**
   - búsqueda y orden;
   - colección, detalle y variante (el precio cambia a $1,500.00 con la talla 7);
   - cantidad 2 y línea de carrito con el id de la variante.
   - No se inicia ningún pago.
8. **Del índice del blog al artículo:** filtro por categoría y cuerpo publicado.
9. **Cambio de precio en el catálogo:** visible en el sitio publicado sin republicar.
10. **Restaurar la versión anterior y volver.**

Las capturas por ancho (390/834/1440) están en `shots/editor-chromium` y `shots/editor-webkit`.

## Compatibilidad histórica

- **Documentos de 0.13:** `_bind: { field }` sin origen sigue siendo producto. Los valores de texto plano siguen funcionando. Una clave ausente en el registro conserva el diseño.
- **Bloques de 0.13 y anteriores:** sin cambios. La colección W4 sigue disponible para el pin 0.13 a través de su implementación anterior.
- **Pin 0.11.1:** los bloques W5 son `null` y el build normal no cambia de comportamiento.
- **Versiones publicadas antiguas:** sin `meta` de blog, entregan esos campos como `null`.
- **Conversores:** siguen protegidos por `conversionParityVerified`.

## Adopción (requiere autorización)

### Atlas 0.13.0 (W4), si se adopta primero

1. `npm publish` del tgz exacto de `.artifacts/website-w4-review/package` (sha `b42ceb8e…3add`), no un repack.
2. Subir pins a 0.13.0.
3. Promover `builder-candidates/0.13.0*.json` a los catálogos publicados del ERP.
4. Adoptar en el Hub (registro de producción del catálogo).

### Atlas 0.14.0 (W5)

1. `npm publish .artifacts/website-w5-review/package/raulbellosom-atlas-web-builder-0.14.0.tgz` (sha `8e86cc76…82e6`).
2. Publicar `@runly/studio-interchange` con el tipo `text` de `website-effects.js`. El validador del Hub usa el paquete publicado y, sin él, rechazaría `_bind.fallback`.
3. ERP:
   - subir pins (`apps/desktop`, `apps/api`, `packages/website-blocks`) a 0.14.0;
   - promover `builder-candidates/0.14.0*.json`;
   - añadir 0.14.0 a las versiones aceptadas de `scripts/build-website-public-runtime.mjs`, retirando el perfil candidato.
4. Hub:
   - promover la instantánea 0.14.0 con `productionRegistered: true`;
   - actualizar la raíz del validador para que el caso de movimiento deje de omitirse.
5. Desplegar API, web y worker con el flujo habitual. El ERP no necesita migración: W5 no cambia el esquema.

## Límites

- Sin dispositivos físicos; todo en navegadores de escritorio con viewports de teléfono y tableta.
- **Servicios:** las reservas públicas rechazan orígenes que no son el ERP (`ORIGIN_FORBIDDEN`) y los servicios no tienen precio ni imagen. La tarjeta de servicio y su vínculo existen, pero no hay una colección dinámica de servicios: falta un endpoint público por sitio (W6).
- **Plantillas por consulta:** la ficha de producto y la de artículo leen `?p=` y `?a=` en el cliente. El HTML del servidor no trae el producto, así que el SEO por producto queda pendiente. Las rutas `/blog/<slug>` existentes se conservan.
- **SKU de variante:** se entrega públicamente por contrato previo (etiqueta de respaldo de variante); el SKU del producto no.
- **Colección sin márgenes propios:** se coloca dentro de una sección para tener márgenes (igual que en W4).
- **Resumen de artículo:** editar solo el resumen no marca el artículo como pendiente de publicar.
- **Guardián del ciclo de vida de empresas:** cuesta unos 110 ms por fila escrita en el laboratorio. Es un costo de plataforma fuera de Website y afecta cualquier escritura masiva.

## Pendientes concretos para W6

- Pagos, pedidos, devoluciones, favoritos y cuentas.
- Endpoint público de servicios por sitio y colección dinámica de servicios.
- HTML del servidor para fichas de producto y artículo, con SEO por registro.
- Detectar cambios de resumen o imagen del artículo como pendientes de publicar.
- Medir y optimizar el guardián del ciclo de vida de empresas (fuera de Website).

## Inventario y limpieza

- **Laboratorio desechable:** pila Supabase, API, web y proxy público, más la base PostgreSQL de pruebas. Detenidos y retirados; sin contenedores ni redes con la etiqueta de la sesión.
- **Retirados también:** el directorio privado del laboratorio y el directorio de la pila, que tenía un `test.env` desechable.
- **Conservado en `.artifacts/website-w5-review/` (78 MB, no versionado):** tgz, consumidor aislado, runtime candidato, resultados y capturas.
- **Infraestructura de desarrollo del Hub:** el stack `runly-devhub-local` quedó detenido con sus volúmenes. Se añadió la imagen `runly-hub-resource-signer:1`, necesaria para la integración del Hub.
- **Archivos locales del Hub:** `.env.website-candidate` y el manifiesto candidato local apuntan ahora a 0.14.0; 0.13.0 queda en el historial.
