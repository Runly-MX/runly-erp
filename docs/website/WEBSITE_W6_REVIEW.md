# Website W6: preparación comercial y e-commerce, y revisión consolidada W1-W6

Diseño: `docs/superpowers/specs/2026-12-20-website-w6-commercial-readiness-design.md`.
Plan: `docs/superpowers/plans/2026-12-20-website-w6-commercial-readiness-plan.md`.
Revisiones anteriores: `WEBSITE_W2_W3_REVIEW.md`, `WEBSITE_W4_REVIEW.md`, `WEBSITE_W5_REVIEW.md`.

## Veredictos

| Ámbito | Veredicto | Motivo |
| --- | --- | --- |
| Desarrollo local | APTO | Suites verdes, laboratorio real en Chromium y WebKit, sin 5xx ni campos privados. |
| Instancia de prueba | APTO CON CONDICIONES | Requiere `prisma migrate deploy` (dos migraciones nuevas), publicar Atlas 0.14.0 o activar el perfil candidato, y llaves Stripe de prueba con webhook firmado. |
| Preparación comercial (cobros reales) | NO APTO todavía | Nunca se cobró con Stripe real (solo simulador firmado y SDK oficial). Faltan: una prueba con llaves `sk_test` reales contra Stripe, la publicación npm de Atlas 0.14.0 y la autorización del propietario para live. |

## Estado de versiones

| Pieza | Estado | Detalle |
| --- | --- | --- |
| Atlas 0.12.x (W1-W3) | Candidato local, sin publicar | Ver `WEBSITE_W2_W3_REVIEW.md`. |
| Atlas 0.13.0 (W4) | Congelado, sin publicar | `585e9ca`, tgz sha `b42ceb8e…3add`. |
| Atlas 0.14.0 (W5) | Congelado, sin publicar | `953c61e`, tgz sha `8e86cc76…82e6`. W6 no cambió Atlas. |
| Bloques W6 | En `packages/website-blocks` del ERP | Encendidos solo en el perfil candidato 0.14.0. Con el pin de producción 0.11.1 son `null` (160 bloques). Catálogo ERP candidato: 188 bloques. |
| Hub | Instantánea candidata | `0ef9e34`: catálogo ERP 0.14.0 con los bloques W6, `productionRegistered: false`. |
| Base de datos | Dos migraciones nuevas | `20270309000000_website_commerce_w6`, `20270310000000_company_lifecycle_indexed_owners`. |
| Publicación | Nada publicado | Sin push, npm, despliegue, DNS ni cobros. |

## Commits W6 (ERP, locales)

`65e962496` diseño y plan · `5f8ceb432` backend de tienda sobre catálogo, inventario y reglas de precio compartidos · `1ff4c3c00` servicios por el Booking Portal y SEO de registros · `f2e37dd15` bloques de tienda, portal y servicios · `c30572323` administración (pedidos, entregas, reembolsos, solicitudes, ajustes) · `64e860359` guardián del ciclo de vida indexado · `3d2bf2e5c` sobreventa tras un apartado vencido · `599b26f38` tienda en el host propio del sitio · `5eb93f4a9` correcciones de aceptación · `77f8e34c2` laboratorio de aceptación.

Hub: `0ef9e34`, `0634294`.

## Qué entrega W6

- **Cotización única** en el servidor para carrito, checkout y administración. Usa el precio del catálogo (la variante hereda cuando corresponde), las reglas de precio compartidas, un cupón y el envío. El cliente envía solo ids, cantidades y los precios que mostró. Si un precio cambió o falta inventario, se marca por línea y se bloquea el pago.
- **Checkout idempotente** por clave de intento. El inventario se aparta en la misma transacción con el motor de inventario del catálogo, desde la sucursal del sitio. Sin inventario no se crea sesión de pago.
- **El cobro es igual al total registrado**: las líneas, el descuento y el envío se envían explícitos. Si el monto pagado difiere, el pedido queda en revisión, no como pagado.
- **Confirmación independiente del navegador**: webhook firmado por sitio, barrido del worker, página de gracias y administración pasan por un único `settle`. Eventos repetidos o desordenados convergen al mismo estado.
- **Apartados**: un pago vencido, fallido o cancelado libera el inventario una sola vez. Un pago tardío vuelve a tomar inventario o pasa a revisión.
- **Reembolsos totales o parciales** con clave de idempotencia y reposición opcional por línea.
- **Portal del cliente**: pedidos con línea de tiempo y guía, direcciones, favoritos, solicitudes de devolución, cancelación o soporte con mensajes, carrito en el servidor y reservas. Cada consulta se limita al sitio y la cuenta; los ids de otro cliente responden 404.
- **Administración en el ERP**: secciones Pedidos, Solicitudes y Tienda y servicios. Incluyen verificación con Stripe, entrega con paquetería y guía, cancelación, reembolso, notas, historial, cupones, envíos, sucursal, minutos de apartado, secreto del webhook y modo live. Permisos: `website.orders.read|manage|refund`, `website.commerce.manage`.
- **Servicios** a través del motor de Bookings existente. El sitio publica solo las páginas de reserva elegidas de su empresa.
- **SEO de registros**: título, descripción, canónico, imagen, JSON-LD y texto esencial desde el servidor para producto y artículo. Un registro inexistente o retirado responde 404 con `noindex`. El sitemap lista los productos.
- **Personalización en Atlas** con bloques componibles: líneas, resumen, cupón, entrega, pago, recibo, secciones del portal, favorito, colección de servicios y selector de reserva.

## Defectos encontrados por el laboratorio real y corregidos

1. **Sobreventa tras un apartado vencido** (`3d2bf2e5c`): el reapartado reutilizaba las claves de operación originales y no descontaba inventario. Ahora usa claves `:late` y la reposición busca el movimiento con capacidad.
2. **Tienda inaccesible en el host del sitio** (`599b26f38`): el guardián de origen solo dejaba pasar GET. Las rutas W6 ahora están ligadas a `X-Site-Id` igual al sitio del host, con métodos explícitos.
3. **Error de hidratación React #418** en `/carrito` y en servicios: el carrito y los parámetros se leen solo después de hidratar (`useHydrated`).
4. **URLs de retorno relativas** (`5eb93f4a9`): sin un origen aceptado, Stripe recibía `/gracias` relativo y el comprador no regresaba. Ahora el checkout se rechaza con `origin_required` antes de crear nada.
5. **SEO ausente en la ficha de la tienda** (`5eb93f4a9`): solo se reconocía la plantilla de producto; el `ProductDetailBlock` de Aurum servía el título genérico y no daba 404.
6. **"Acceso restringido" en Solicitudes y Tienda y servicios** (`5eb93f4a9`): faltaban en las rutas autorizadas del manifiesto. Una prueba fija ahora cada sección del sitio a una ruta.
7. **Recibo que no cuadraba**: las líneas ya traían el descuento y el portal lo restaba otra vez. Recibo, portal y hoja del ERP muestran ahora precio de lista, descuentos, envío y total.
8. **Guardián del ciclo de vida de empresas** (`64e860359`): pasó de unos 15.4 ms a 1.0-1.3 ms por fila escrita, sin desactivar protecciones. Las búsquedas de padres son tipadas e indexadas.

## Verificación ejecutada

| Prueba | Resultado |
| --- | --- |
| Servicios y rutas Website (`node --test` website-*) | 317 aprobados, 0 fallos |
| Integración PostgreSQL de comercio (`website-commerce.integration.test.js`, base desechable) | 10/10: variantes y cupón, precio viejo, última pieza contra una venta POS, idempotencia, webhook y repetición, monto distinto a revisión, vencimiento y pago tardío, reembolsos, aislamiento entre sitios, carrito guardado |
| Guardián del ciclo de vida (`company-deletion.integration.test.js`) | 9/9 antes y después; nuevos casos de hijos por FK y `file_asset_version` |
| Pantallas Website del ERP (lib tests) | 32 aprobados |
| Bloques Website | 9 aprobados; eslint limpio; `pnpm build:web` aprobado |
| Navegador, Aurum en laboratorio desechable, Chromium | 9/9 |
| Navegador, WebKit | 8/8 (la carrera por la última pieza corre solo en Chromium) |
| Privacidad del repositorio | 0 hallazgos |

Recorridos de navegador a 390, 834 y 1440 px:

- comprador: producto, carrito, cupón, entrega, pago y gracias;
- abandono del pago: sin cargo y el carrito se conserva;
- pago sin webhook confirmado preguntando a Stripe, y webhook repetido sin efecto;
- dos compradores por la última pieza: uno gana y el otro recibe aviso antes de pagar;
- cuenta: registro, compra con sesión, pedido y solicitud de devolución;
- ERP: entrega con guía, reembolso parcial con reposición verificada en inventario y respuesta a la solicitud;
- SEO: cabecera del servidor, 404 y sitemap.

Todas las corridas terminaron sin 5xx, sin errores de navegador y sin campos privados.

### Matriz de evidencia

| Capacidad | Demostrado | Simulado | Omitido | Pendiente |
| --- | --- | --- | --- | --- |
| Cotización, cupón, envío, total | Sí (PostgreSQL y navegador) | | | |
| Inventario compartido y concurrencia | Sí (PostgreSQL: POS contra web; navegador: dos compradores) | | | |
| Pago con tarjeta | | Sí: simulador firmado local que el SDK oficial de Stripe acepta | | Stripe test real |
| Webhook firmado, repetición, desorden | Sí (verificación real de firma) | Eventos generados por el simulador | | Eventos reales de Stripe |
| Reembolsos | Sí (lógica, reposición) | Stripe simulado | | Stripe test real |
| Portal del cliente | Sí | | Verificación de correo desactivada en el laboratorio | |
| Servicios y reservas | Sí (PostgreSQL y rutas) | | Recorrido de navegador de reserva | Navegador de reservas |
| SEO de registros | Sí | | | |
| Dispositivos físicos | | Viewports de teléfono y tableta | Sí | iPhone y Android reales |
| Conciliación del worker | Sí (pruebas de servicio) | | Worker real en el laboratorio | |

## Límites conocidos

- **Runtimes publicados antes de W6** no envían clave de idempotencia y vacían el carrito como antes. El riesgo 6 (vaciado a destiempo) sigue en esos sitios hasta que se republiquen con 0.14.0.
- **Repetir un reembolso con la misma clave** no reembolsa dos veces, pero responde con error de validación en lugar del mismo resultado.
- **El laboratorio corrió con `NODE_ENV=test`**, porque `RUNLY_STRIPE_API_BASE` se rechaza en producción por diseño.
- **El guardián del ciclo de vida** sigue costando unos 14 ms por fila en `file_asset`, que revisa 315 tablas. Las demás tablas bajaron a unos 1 ms.
- **Campos `showSearch` obsoletos** de documentos antiguos se conservan sin efecto.
- **Validador del Hub**: la raíz del validador del Hub no se reconstruyó desde un release compartido nuevo, así que la integración del Hub de W6 no se reejecutó.

## Adopción (requiere autorización, en este orden)

1. Push de ERP y Hub a `origin/main`.
2. `npm publish` de Atlas 0.13.0 y luego 0.14.0, desde los tgz exactos de `.artifacts/website-w4-review/package` y `.artifacts/website-w5-review/package`, sin reempaquetar.
3. ERP:
   - subir los pins de `apps/desktop`, `apps/api` y `packages/website-blocks` a 0.14.0;
   - promover `builder-candidates/0.14.0*.json` a catálogos publicados;
   - aceptar 0.14.0 en `scripts/build-website-public-runtime.mjs` y retirar el perfil candidato.
4. Hub: promover la instantánea 0.14.0 con `productionRegistered: true`, reconstruir la raíz del validador y reejecutar su integración Website.
5. `pnpm docker:release`, y luego `./update-local.sh` en cada VPS. Esto aplica las dos migraciones y sincroniza el manifiesto oficial (rutas nuevas).
6. Por sitio:
   - llaves `sk_test`/`pk_test`;
   - webhook en Stripe a `/public/website/payments/stripe/<siteId>` con `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `checkout.session.expired` y `charge.refunded`;
   - el secreto `whsec_…` en Tienda y servicios;
   - republicar el sitio.
7. Probar una compra y un reembolso con Stripe en modo test. El modo live se activa solo con autorización expresa.

**Base de desarrollo:** necesita `pnpm db:migrate` para las dos migraciones nuevas.

## Reversión

- **Código:** revertir los commits W6. Los bloques W6 ya se apagan solos con el pin 0.11.1.
- **Migraciones:**
  - `website_commerce_w6` solo agrega columnas y tablas; puede quedarse sin efecto.
  - `company_lifecycle_indexed_owners` reemplaza `runly_lifecycle.owners()`. Para revertir, crear una migración nueva que restaure la definición de `20261014180000_company_deletion`. Nunca editar la aplicada.
- **Stripe:** desactivar el webhook y retirar las llaves en Tienda y servicios. Los pedidos y su historial se conservan.

## Comandos

```bash
node --test apps/api/src/services/__tests__/website-*.test.js apps/api/src/routes/website/__tests__/*.test.js
WEBSITE_COMMERCE_TEST_DATABASE_URL=<url desechable>/runly_website_commerce_test node --test apps/api/src/services/__tests__/website-commerce.integration.test.js
node scripts/fixtures/website-w6/stripe-simulator.mjs 4290 <api> <whsec> <stopFile>
node scripts/seed-website-w6-store.mjs <lab.json>
WEBSITE_TEST_BROWSER=chromium node scripts/test-website-w6-store.mjs
WEBSITE_TEST_BROWSER=webkit node scripts/test-website-w6-store.mjs
```

Para el simulador:

- Con `SIM_TLS_KEY` y `SIM_TLS_CERT` (certificado autofirmado del laboratorio), sirve la página de pago por HTTPS en el puerto +2, porque la tienda solo sigue URLs de pago `https`.
- Cada corrida del navegador necesita una siembra nueva: crea productos nuevos con inventario fresco.

## Inventario y limpieza

- **Conservado en `.artifacts/website-w6-review/` (no versionado):** runtime candidato, resultados y capturas por motor.
- **Retirado al cerrar:** el laboratorio desechable (Supabase, API, web, proxy, simulador), los contenedores PostgreSQL de las pruebas de comercio y del ciclo de vida, el directorio privado del laboratorio (secretos `whsec` y certificado autofirmado) y los scripts de diagnóstico.
