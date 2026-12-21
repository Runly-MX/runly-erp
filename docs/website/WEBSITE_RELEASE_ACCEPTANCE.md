# Runly Website — liberación y aceptación comercial (W1–W6)

Fecha: 2026-12-20. Alcance: consolidar ERP, Atlas Web Builder y Developer Hub en un candidato instalable y actualizable. Sin W7, sin MirAI y sin funciones nuevas. Este documento es el manifiesto de liberación: **ninguna acción externa irreversible se ejecuta sin la autorización expresa del propietario.** Eso incluye push, npm, GitHub Packages, imágenes, VPS y Stripe. **Los apartados A y B de §6 se ejecutaron el 2026-12-20 con autorización del propietario; el registro está en §12.** El apartado C (piloto) sigue pendiente.

Antecedentes: `WEBSITE_W4_REVIEW.md`, `WEBSITE_W5_REVIEW.md` y `WEBSITE_W6_REVIEW.md`.

## 1. Veredictos

| # | Ámbito | Veredicto |
|---|---|---|
| 1 | Liberación técnica | **APTO. Publicada** (§12): Atlas 0.14.0 en npm, ERP `426844994`, paquetes compartidos `6b368f19b`, Hub `fc90e95` e imágenes `426844994c88`. |
| 2 | Instancia piloto | **APTO CON CONDICIONES.** Requiere adopción (§6), las dos migraciones, la actualización del Hub en el mismo paso y llaves de Stripe en modo test. |
| 3 | Aceptación visual del constructor | **APTO CON OBSERVACIONES.** Los cuatro sitios se construyeron solo con la interfaz real, en escritorio, tableta y móvil. Tres defectos bloqueantes se corrigieron (§3); las observaciones de §5.3 van al backlog. |
| 4 | Comercio electrónico con Stripe en modo test | **NO CERTIFICADO.** No hay credenciales de prueba de Stripe en este entorno. El escenario está preparado (§7). El simulador local no equivale a una certificación. |
| 5 | Producción comercial | **NO APTO** hasta cerrar el punto 4, el piloto y las pruebas en teléfonos físicos. |

## 2. Estado de los repositorios

| Repo | HEAD local | Respecto de `origin/main` | Árbol |
|---|---|---|---|
| Runly ERP | ver `git log -1` (este documento se agrega encima de `e893a5028`) | 31 adelante (con este documento), 0 atrás | limpio |
| Atlas Web Builder | `953c61e` (0.14.0) | 16 adelante, 0 atrás | limpio |
| Developer Hub | `0ef9e34` | 7 adelante, 0 atrás | limpio |

- Ninguno está detrás de su remoto. No se sobrescribió ni se revirtió trabajo ajeno.
- npm publica `@raulbellosom/atlas-web-builder` hasta **0.11.1**; 0.12.x, 0.13.0 y 0.14.0 nunca se publicaron.
- Producción usa hoy Atlas **0.11.1** en `apps/api`, `apps/desktop` y `packages/website-blocks`. Los bloques W4–W6 se activan solos con 0.14.0. Hasta la adopción, una instancia actualizada se comporta como antes.
- Las imágenes publicadas `raulbellosom/runlyerp:{api,web,worker}-latest` (2026-12-20 06:41 UTC) no incluyen W4–W6.

## 3. Cambios de esta etapa (solo integración y defectos)

| Commit | Qué |
|---|---|
| `cb9b95b23`, `9d26f9b5f` | Repetir un reembolso con la misma clave responde el resultado original (`replayed: true`); un importe distinto da 409 `idempotency_conflict`. `9d26f9b5f` corrige una regresión que yo mismo introduje en `cb9b95b23`: la entrega respondía 500. La detectó la prueba de actualización. |
| `950be85d8` | **Una entrada de blog nueva perdía lo escrito:** el editor reconstruía su página inicial y su tema en cada render y se reiniciaba. **Los bloques de servicios no aparecían en ningún tipo de sitio** que la interfaz ofrece, porque estaban atados a un tipo `bookings` que no existe en el asistente ni en Configuración. |
| `e893a5028` | **Una foto subida o elegida en el inspector no se podía publicar:** el editor guardaba la URL firmada (caduca) en lugar de la referencia `file:<id>`, y la publicación la rechazaba con "Recurso externo". Afectaba al editor de sitio, de página y de entradas. Ahora la URL que ve el editor lleva el id del archivo y se guarda como `file:<id>`, que la publicación fija en la versión. Prueba `website-file-urls.test.js` y la portada de Aurum con foto subida desde el inspector. |
| `cde984f68` | Acentos en los diálogos de página y entrada nuevas. |
| `b45619c44`, `722d9391d` | El laboratorio arranca antes de migraciones elegidas (pruebas de actualización) y se reconstruye por sesión. |
| `1d3009806` | Prueba del tipo `text` de Studio Interchange contra el catálogo 0.14.0. |
| `scripts/test-website-release-demos.mjs` | Aceptación de los cuatro sitios a través de la interfaz real. |

## 4. Pendientes de integración del encargo

| Pendiente | Resultado |
|---|---|
| Validador del Hub e integración | Raíz del validador reconstruida desde los tgz exactos (Atlas 0.14.0 y los paquetes compartidos de `b45619c44`), con `validator.lock.json` y el manifiesto candidato regenerado. Integración Website del Hub: **76 aprobadas, 2 fallos de entorno que pasan solos, 1 omitida** (necesita `WEBSITE_TEST_RESPONSIVE`). W2/W4/W5, incluido el movimiento que W5 dejaba omitido, ahora pasan. |
| Tipo `text` de Interchange | Valida el `fallback` de `_bind` (texto de hasta 120 caracteres, sin caracteres de control). Probado en `website-effects-text.test.js`. **Compatibilidad:** el Interchange que el Hub fija hoy (`df26ec44f`) rechaza ese tipo ("especificación desconocida"). Por eso el Hub debe adoptar el Interchange nuevo **en el mismo paso** en que registra 0.14.0 (§6, paso 4). Los documentos sin `fallback` no se ven afectados. |
| Reembolso idempotente | Resuelto. Prueba de integración sobre PostgreSQL: 10/10, Stripe registra exactamente 2 reembolsos. |
| Reservas desde el sitio público en navegador | Resuelto. Agenda publicada desde Bookings, página elegida en Tienda y servicios, bloques de servicios en el editor y recorrido completo: lista, horario, datos, confirmación, consulta y cancelación. La reserva cancelada se comprueba en la agenda del ERP. |
| Cambio de modo del sitio en la interfaz | Resuelto. Catálogo → informativo en Configuración: las secciones de tienda muestran "Sección de tienda" y la publicación queda bloqueada, con cada bloque de tienda señalado. Regreso a Catálogo: las secciones vuelven. |
| Sitios publicados que vacían el carrito antes de tiempo | Estrategia en §8.4. Sin republicación masiva. |
| Dos migraciones nuevas | Aplicadas sobre una base con datos heredados (producto, tienda y pedidos pendiente, pagado y cancelado) en **1.97 s**. La segunda ejecución responde "No pending migrations". Los pedidos heredados conservan su estado y reciben valores por defecto neutros (`unfulfilled`, `none`, `0.00`). El listado, el detalle y la entrega responden. Un reembolso heredado responde 409, sin 5xx ni movimiento de dinero. |
| Garantías del trigger de empresas | Revisión de `owners()` contra la definición original: igualdad tipada de FK (`p.col = ($1->>col)::tipo`), el mismo predicado de borrado y la búsqueda en chat protegida por uuid. `file_asset` solo hace cast cuando el id es uuid. Se conservan `guard_company_write`, el candado consultivo e `install_guards()`. En la base migrada se bloquean la escritura directa y la escritura hija durante un borrado `PENDING`; la empresa propia queda libre y todo se libera al cancelar. Costo por fila: ~15 ms → ~1 ms; `file_asset` sigue en ~14 ms. |

## 5. Aceptación funcional y visual

### 5.1 Cómo se construyó

`scripts/test-website-release-demos.mjs` maneja el ERP como lo haría una persona:

- asistente de sitio nuevo, "Empezar en blanco" y reserva de la dirección;
- Páginas → Nueva página, Blog → Nueva entrada y el editor de la entrada;
- Formularios → Nuevo formulario y sus campos;
- Catálogo del sitio → "Mostrar en este sitio";
- Tienda y servicios;
- Bookings → Reservas online.

Después usa el editor visual: paleta, inspector, edición en línea, capas, Mis diseños, atajos, dispositivos, guardar, vista previa privada y publicar. Al final visita el sitio publicado de forma anónima en su propio host a 390, 834 y 1440 px.

Por API solo se cargan datos del negocio que viven en otros módulos y que esas pruebas ya manejan así: productos del Catálogo con su foto y la agenda de Bookings (espacio, recurso, servicio y horario). Ninguna página, entrada ni documento del sitio se escribe por código. El laboratorio usa Atlas 0.14.0 desde el tgz exacto y el runtime 0.14.0. Se verifica `rendererVersion` 0.14.0 en cada publicación.

### 5.2 Sitios y resultados

Corrida final (después de `e893a5028`), los cinco casos en ambos motores:

| Motor | Resultado | 5xx | Errores de página |
|---|---|---|---|
| Chromium | **5/5** | 0 | 0 |
| WebKit | **5/5** | 0 | 3: `/health` "due to access control checks". Son peticiones que WebKit aborta al navegar; Chromium no las reporta y el servidor no devolvió ningún 4xx/5xx por ellas. |

Revisión visual de las capturas: los cuatro sitios se ven completos y legibles en 390, 834 y 1440 px. La portada de Aurum muestra la foto subida desde el inspector y fijada en la versión. Las observaciones de diseño están en §5.3 (9 y 10).

| Sitio | Qué demuestra |
|---|---|
| **Aurum Joyería** (tienda) | Productos elegidos en el Catálogo del sitio, Portada editorial reeditada (texto en línea, tamaño, animación de entrada, recorte en arco con foto subida desde el inspector, botones enlazados) y Colección de productos personalizable con un botón libre dentro de la tarjeta vinculado a "Enlace al detalle". Páginas Productos, Producto (ficha personalizable), Carrito, Gracias y Cuenta. El visitante abre la ficha desde la tarjeta y agrega al carrito. |
| **Nimbus Cloud** (landing) | Portada de vidrio, degradado lineal a 135°, sombra propia, elevación al pasar el cursor, copiar y pegar estilo con deshacer y rehacer, y tamaño de texto solo en móvil (comprobado: 30 px a 390 y distinto en 834/1440). El efecto de vidrio se verifica en el sitio público. Formulario de demo creado en Formularios y elegido en el inspector. Vista previa privada. |
| **Vértice Consultores** (corporativo) | Cifras con efecto al desplazarse, duplicar, Cuadrícula 2 × 2, Fila y Lienzo libre con posición desplazada. Agrupar con Ctrl+G y renombrar en Capas. Guardar en Mis diseños y reutilizarlo en Nosotros, conservando su efecto. Formulario en Contacto. Entrada escrita en su editor, Plantilla de artículo e Índice de blog. Un visitante envía el formulario y lee el artículo desde el índice. |
| **Clínica Lumen** (servicios) | Agenda publicada en Bookings, elegida en Tienda y servicios, con Servicios reservables, Reservar un servicio y Consultar mi reserva enlazados entre sí. El visitante reserva en el teléfono, consulta y cancela, y el ERP refleja la cancelación. |
| **Cambio de modo** | Ver §4. |

Evidencia: `.artifacts/website-release/shots/demos-<navegador>/`. Contiene `*-editor-{desktop,tablet,phone}.png`, `*-public-*-{390,834,1440}.png`, `jewelry-public-cart-390.png`, `corporate-public-form-sent-834.png`, `corporate-public-article-1440.png`, `services-public-booked-390.png`, `services-public-cancelled-390.png`, `modes-*.png` y `corporate-blog-post-editor.png`. Los resultados por caso están en `.artifacts/website-release/results/demos-<navegador>.json`.

### 5.3 Facilidad de uso: observaciones para el backlog

Ninguna bloquea el piloto. Todas tienen una forma de resolverse desde la interfaz.

1. **La tarjeta inicial de la colección no lleva a la ficha del producto.** Imagen y nombre no son enlaces. Hay que agregar un Botón libre vinculado a "Enlace al detalle". Una tienda recién armada no deja abrir el producto. Prioridad alta en el backlog (plantilla de Atlas).
2. **El formulario de contacto exige dos lugares:** crear el formulario en Formularios y luego elegirlo en el inspector. Sin formulario, la vista previa responde un "Algo salió mal" genérico, aunque el servidor sabe que el motivo es `form_not_found`.
3. **El editor de entradas** muestra "Runly ERP" en lugar del nombre del sitio y no aplica el tema: el texto nuevo no se ve sobre el lienzo.
4. **Los bloqueos de publicación muestran nombres internos** (`OrderReceiptBlock blk_…`).
5. **El contador "0 campos"** de la lista de formularios no se actualiza al agregar campos.
6. **La "Sección" de Estructuras no ofrece la distribución en cuadrícula** en el inspector del ERP. La cuadrícula se logra con las estructuras "Cuadrícula 2 × 2" o "3 columnas".
7. **Volver a elegir el día ya elegido** en "Reservar un servicio" recarga los horarios y descarta el horario elegido.
8. **La colección de productos ocupa todo el ancho** cuando se inserta suelta: las tarjetas tocan el borde de la página. Se corrige metiéndola en una sección con margen; la plantilla podría traerlo de serie.
9. **Las animaciones de entrada con desenfoque** ("Desenfoque a nítido") se repiten al volver arriba y, si alguien captura o mira la página en ese instante, el contenido se ve borroso. En el sitio publicado el estado final es nítido (`filter: blur(0px)` medido en el navegador); las capturas se toman ya con la animación terminada.
10. **Las casillas "Página de inicio" y la selección de páginas de reserva** están ocultas visualmente y responden al clic en su etiqueta. Funcionan, pero son frágiles para automatización y lectores de pantalla.

## 6. Orden de publicación y adopción (requiere autorización)

Son tres autorizaciones separadas: paquetes, imágenes y VPS.

### A. Paquetes y código

1. **Atlas Web Builder:**
   - push de `main` (`953c61e`);
   - `npm publish .artifacts/website-w5-review/package/raulbellosom-atlas-web-builder-0.14.0.tgz`, sin reempaquetar;
   - verificar que `npm view @raulbellosom/atlas-web-builder@0.14.0 dist.integrity` dé `sha512-rfPcQPiooFhdPtZa+cGdTq+nAZgOuTgsoitcVRHdyh/ZoCmP1F4EEYIjQDOLPXFN4j/lIgDnd3FK1vqGbHVuow==` (sha256 del tgz: `8e86cc767bc42fabafa42757d4497d823a9f8cff7f82f21bbd6a79c8856482e6`).
   - **0.13.0 no se publica:** ningún artefacto ni documento de producción depende de 0.12.x o 0.13.0, y el editor 0.14.0 abre los documentos de laboratorio de esas versiones (pruebas W4/W5). Nunca se reemplaza una versión ya publicada.
2. **Commit de adopción en el ERP** (solo después del paso 1, porque el lockfile registra la integridad del registro):
   - pins a `0.14.0` en `apps/api`, `apps/desktop` y `packages/website-blocks`;
   - `builder-candidates/0.14.0*.json` promovidos a catálogos publicados (son los catálogos oficiales de bloques; la copia del Hub es idéntica byte a byte);
   - 0.14.0 aceptado en `scripts/build-website-public-runtime.mjs`, retirando el perfil candidato;
   - `pnpm install` y comprobar que la integridad del lockfile coincida con la del paso 1;
   - `node --test` (Website, Interchange y comercio contra PostgreSQL desechable), `pnpm build:web` y una corrida de `test-website-release-demos.mjs` sobre la versión instalada desde el registro;
   - push de `main` y CI en verde.
3. **Paquetes compartidos `@runly-mx/*`:** job protegido de GitHub Actions desde el commit del paso 2 (versión `0.1.0-source.<sha>`). Incluye el Interchange con `text` y `website-blocks`.
4. **Developer Hub**, en un solo cambio:
   - pins al `0.1.0-source.<sha>` del paso 3;
   - instantánea 0.14.0 con `productionRegistered: true`;
   - reconstruir la raíz del validador (`prepare-website-validator-consumer`, `validator.lock.json`) y el manifiesto del editor;
   - integración Website;
   - push y CI.
   - **No registrar 0.14.0 con el Interchange actual** (§4).

### B. Imágenes

5. `pnpm docker:release` desde el HEAD del paso 2.
6. Registrar los tags `api/web/worker-<sha12>` y sus digests inmutables (`docker buildx imagetools inspect raulbellosom/runlyerp:api-<sha12>`). El piloto se fija por digest, no por `latest`.

### C. Instancia piloto

7. Respaldo de la base (`pg_dump` con formato custom) y anotar los digests actuales.
8. `./update-local.sh` en el VPS piloto. Aplica `20270309000000_website_commerce_w6` y `20270310000000_company_lifecycle_indexed_owners`, y sincroniza el manifiesto oficial (rutas Pedidos, Solicitudes y Tienda y servicios).
9. Verificación posterior:
   - `GET /health`;
   - `prisma migrate status` sin pendientes;
   - Sitio web → Resumen, Pedidos y Tienda y servicios sin "Acceso restringido";
   - un sitio existente sigue sirviendo su versión activa;
   - publicar una página de prueba (renderer 0.14.0);
   - formulario y reserva en el sitio de prueba.
10. Stripe en modo test por sitio (§7) y la certificación de §7.

## 7. Certificación de Stripe en modo test: preparada y detenida

No hay credenciales de prueba de Stripe en ningún `.env` ni en el entorno, así que la certificación se detiene aquí. El simulador local (W6) cubre el código, pero **no certifica Stripe.**

Lo que el propietario debe configurar, solo modo test y sin dinero real:

1. Una cuenta de Stripe en modo test con `sk_test_…` y `pk_test_…` para el sitio de prueba, guardadas en Sitio web → Tienda y servicios.
2. Un webhook a `https://<host del piloto>/public/website/payments/stripe/<siteId>` con `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `checkout.session.expired` y `charge.refunded`. Su secreto `whsec_…` se guarda en Tienda y servicios.
3. Tarjetas de prueba de Stripe: `4242 4242 4242 4242` (aprobada), `4000 0000 0000 0002` (rechazada) y `4000 0000 0000 9995` (fondos insuficientes).

Matriz a ejecutar con esas credenciales:

- compra aprobada;
- pago rechazado;
- pago cancelado en Checkout;
- cierre del navegador antes de volver (el pedido se confirma solo por webhook);
- webhook firmado;
- webhook repetido (sin efecto doble);
- carrera por la última pieza entre Website y POS;
- pago después de vencer el apartado (`checkout.session.expired`);
- reembolso total y parcial;
- repetición del reembolso con la misma clave;
- conciliación entre pedido, pago, inventario y portal del cliente.

Con el simulador, todos estos casos pasaron en W6 y en esta etapa (comercio contra PostgreSQL 10/10). Ese resultado solo cuenta como evidencia de código.

## 8. Compatibilidad y migración

1. **Instalación nueva:** el laboratorio parte de una base vacía con todas las migraciones y crea los cuatro sitios desde el asistente.
2. **Actualización desde lo publicado:** la base se migró desde un estado anterior a las dos migraciones, con datos heredados (§4).
3. **Releases anteriores:**
   - cada release fija su runtime; en el laboratorio conviven releases 0.12.1 y 0.14.0 y las 0.12.1 se siguen sirviendo;
   - la restauración de versiones históricas se verificó en W4 en ambos sentidos;
   - **Limitación:** si una instancia publica con el catálogo 0.14.0 pero sirve un runtime más viejo, los bloques nuevos se muestran como "Tipo de bloque no permitido". Solo pasó en el laboratorio mal configurado; la adopción del paso 2 sube catálogo y runtime juntos.
4. **Sitios publicados antes de W6 que vacían el carrito:**
   - sus releases son inmutables y fijan el runtime anterior;
   - no hay republicación masiva, porque activaría borradores sin autorización;
   - cada propietario actualiza su sitio publicando **solo una página sin cambios pendientes**, desde "Elegir páginas" y sin "tema y menús";
   - el servicio de publicación copia las demás rutas tal como están publicadas y toma el runtime nuevo, así que no se activa ningún borrador (verificado en el código de `website-release-service.js`, no en una corrida).
   - Hasta entonces, el carrito de esos sitios se comporta como antes.
5. **Documentos 0.11.1:** los bloques y props de 0.11.1 siguen en los catálogos 0.14.0. W3–W5 abrieron, editaron y republicaron documentos anteriores sin migrarlos. No se modifican documentos de forma destructiva.

## 9. Reversión

- **Aplicación:** volver a los digests anotados en el paso 7. Los sitios conservan su release activa, porque cada release lleva su runtime.
- **Base de datos:**
  - `website_commerce_w6` solo agrega, y la aplicación anterior la ignora;
  - `company_lifecycle_indexed_owners` reemplaza `runly_lifecycle.owners()`; para revertirla se crea una migración nueva que restaure la definición de `20261014180000_company_deletion`. Nunca se edita la aplicada;
  - restaurar el respaldo del paso 7 solo si hay pérdida de datos.
- **Paquetes:** npm y GitHub Packages no se reemplazan. Se revierte el commit de adopción y se vuelve al pin 0.11.1.
- **Stripe:** desactivar el webhook y retirar las llaves.

## 10. Pruebas

| Prueba | Resultado |
|---|---|
| Servicios y rutas Website (`node --test`) | 317/317 |
| Comercio contra PostgreSQL 17 desechable | 10/10 |
| Interchange `text` | 1/1 |
| Integración Website del Hub con el validador reconstruido | 76 aprobadas, 2 de entorno (pasan solas), 1 omitida |
| Actualización con datos heredados | migraciones en 1.97 s, segunda ejecución sin pendientes, guardas 4/4 |
| Cuatro sitios y modos en navegador | Chromium 5/5 y WebKit 5/5, 0 5xx |
| Referencias de medios del editor (`website-file-urls.test.js`) | 1/1 |
| `pnpm check:privacy` | 0 hallazgos |

## 11. Limitaciones reales

- Sin certificación real de Stripe (§7).
- Sin pruebas en iPhone ni Android físicos: solo Chromium y WebKit emulados a 390/834/1440.
- El orden de adopción del Hub es estricto (§4).
- La validación del lockfile con el registro real solo puede hacerse después de publicar.
- La estrategia de §8.4 depende de que cada propietario actúe.
- Las observaciones de facilidad de uso de §5.3 van al backlog.

## 12. Publicación (2026-12-20)

Ejecución autorizada de §6 A y B. Sin VPS, sin DNS, sin Stripe real, sin push forzado y sin reemplazar versiones publicadas.

### 12.1 Versiones y commits

| Pieza | Resultado |
|---|---|
| Atlas Web Builder | `main` empujado a `953c61e`; tag anotado `v0.14.0` sobre ese commit (el CI del Hub hace checkout por tag). `npm publish` del tgz certificado, sin reempaquetar; tag npm `latest` = 0.14.0. 0.12.x y 0.13.0 no se publicaron. |
| Integridad npm | `npm view` = `sha512-rfPcQPiooFhdPtZa+cGdTq+nAZgOuTgsoitcVRHdyh/ZoCmP1F4EEYIjQDOLPXFN4j/lIgDnd3FK1vqGbHVuow==`, idéntica al manifiesto y a la del lockfile del ERP y del Hub. |
| ERP | `6b368f19b` adopción (pins, catálogos 0.14.0 por digest, runtime 0.14.0 aceptado, perfil candidato 0.14.0 retirado); `426844994` instantánea del contrato SDK de Website con los métodos W6. CI 4/4 en verde en ambos. |
| Paquetes compartidos | `@runly-mx/*@0.1.0-source.6b368f19be0621c34386668883dfe04315297d38` (8 paquetes, incluidos `studio-interchange` con `text` y `website-blocks`), job protegido `Shared packages controlled release` (prepare y publish en verde). |
| Developer Hub | `4b16079` adopción en un solo cambio: toolchain `6b368f19b` (`shared:adopt`, tres instalaciones congeladas desde el registro), Atlas 0.14.0, catálogos 0.14.0 registrados por digest (canónico `54ba7609…`, ERP `1cdc0de7…`, idénticos a los del ERP), instantánea 0.14.0 `published` y `productionRegistered: true`, y la prueba de Medios con la pestaña "Mis diseños". `fc90e95`: el CI del Hub resuelve el Atlas fijado del ERP (el servicio de borradores W4+ lo importa). |

El catálogo de bloques del ERP regenerado desde el paquete instalado del registro es idéntico al catálogo ERP certificado (188 bloques).

### 12.2 Pruebas sobre lo publicado

| Prueba | Resultado |
|---|---|
| Website, Interchange y `website-blocks` (`node --test`) | 511/511 |
| Comercio contra PostgreSQL 17 desechable | 10/10 |
| Suite amplia de API y paquetes | 4865/4883 antes de `426844994`. Quedaba 1 fallo ajeno: `health-routes` espera el cuerpo de `/health` sin el campo `build` que agregó `fa6217278` (2026-12-14); se reproduce en cualquier checkout desde ese commit. `sdk-website-domain` se corrigió en `426844994`. |
| `pnpm build:web` y `pnpm check:privacy` | correcto; 0 hallazgos |
| Cuatro sitios y modos, en navegador, con Atlas del registro | Chromium 5/5 y WebKit 5/5, 0 respuestas 5xx. Los avisos de WebKit son el `/health` abortado al navegar (§5.2). Evidencia: `.artifacts/website-publication/shots/` y `results/`. |
| Hub, mismo conjunto de §10 más su integración, con validadores construidos desde los paquetes publicados y Atlas del registro | 87/94 aprobadas y 1 omitida (`WEBSITE_TEST_RESPONSIVE`). Fallaban la prueba de Medios, corregida en `4b16079` (1/1), y las 5 de interoperabilidad W2/W4. Esas 5 pasan con su perfil candidato de laboratorio (`WEBSITE_EDITOR_CANDIDATE=true`, 5/5), porque recorren el historial de candidatos 0.12.1/0.13.0. |
| Hub, CI `Hub tests with registry toolchain` sobre `fc90e95` | 856/870, 10 omitidas, 4 fallos explicados (abajo) |
| Hub, CI `Shared registry clean install` | correcto |

Fallos explicados del Hub, ninguno bloquea:

1. `tests/website-elements-browser.test.js` (chromium, firefox, webkit) recorre el inspector de Atlas 0.11 y elige la distribución del Contenedor libre en un `select`. En 0.14.0 ese grupo no aparece en el inspector del Frame del Hub; es la observación 6 de §5.3, que queda en el backlog.
2. `tests/production-config.test.js` es intermitente: firma un JWT de ejemplo con `exp` = ahora + 1 h y el validador trata como placeholder cualquier valor que contenga `TBD` o `TODO` sin distinguir mayúsculas. Reproducido de forma determinista: 25 de cada 20 000 segundos generan un token que contiene `Tbd`. No toca Website. En local pasa 40/40.

Las dos fallas de entorno de §10 (`website-capabilities-browser` y `website-distribution`) no se repitieron: ambas pasaron en local y en el CI. La integración del Hub necesita su stack local (Auth y buzón en 8051/8026); con el stack detenido, falla al crear la cuenta sintética.

### 12.3 Verificaciones adicionales

1. **Un sitio antiguo adopta el runtime nuevo sin activar borradores** (corrida real en el laboratorio):
   - se publicó un sitio con el runtime 0.11.1 extraído de la imagen `api-latest` anterior;
   - después se guardó un borrador pendiente en otra página;
   - el API pasó al runtime 0.14.0 y se publicó **solo la portada sin cambios**, sin tema ni menús.
   - Resultado: el release nuevo tiene `rendererVersion` 0.14.0. Ambas rutas cargan el runtime nuevo, la página con borrador sirve el texto publicado y el borrador sigue pendiente en el editor. Evidencia: `.artifacts/website-publication/old-site-adoption.json`.
2. **Reversión de imágenes con un release 0.14.0:** la imagen anterior (`build 9d7c02219d32`, Atlas 0.11.1) arrancó contra la base migrada y sirvió el sitio publicado con 0.14.0. El HTML y su runtime 0.14.0 salen del almacenamiento del release (`runtime/<digest>`), no de la imagen, y la página se pinta en Chromium sin errores. Evidencia: `rollback-image.json` y `rollback-previous-image-390.png`.
   - **Límite durante una reversión:** el editor y la validación vuelven al catálogo 0.11.1. No se deben editar ni republicar páginas que usen bloques W4–W6 hasta volver a las imágenes nuevas. Lo publicado no se ve afectado.
3. **Imagen desde el editor de entradas del blog:** la corrida de los cuatro sitios sube una foto desde el inspector del editor de la entrada. Verifica que se guarda como `file:<id>`, que se publica con el artículo, que el lector anónimo la carga y que no es una URL firmada. Pasa en Chromium y WebKit (`corporate-public-article-1440.png`).
4. **El piloto usa exactamente las imágenes certificadas:** el instalador hace `docker pull` de la referencia que recibe en `RUNLY_*_LOCAL_IMAGE`, verifica el contrato `studio-realtime-1` y registra referencia e `Id` en `.runly-installer/images.json`. Con la referencia `tag@sha256:<digest>` no puede tomar otro `latest`. Además, la imagen API certificada se arrancó contra la base del laboratorio: `/health` respondió `build: 426844994c88` y sirvió y pintó los sitios (`certified-image-serve.json`).
5. **Observaciones de usabilidad:** las diez de §5.3 están en el backlog de `docs/TASKS.md` ("Runly Website: backlog after the W1-W6 release"), sin fase nueva.

### 12.4 Imágenes

Construidas y publicadas con `pnpm docker:release` desde `426844994` (árbol limpio, igual a `origin/main`), linux/amd64. Los tags inmutables se crearon con `docker buildx imagetools create` sobre el mismo digest, sin recompilar.

| Imagen | Tag inmutable | Digest | `latest` |
|---|---|---|---|
| API | `raulbellosom/runlyerp:api-426844994c88` | `sha256:be52465edb45255dbbae8d516fcf0dd1f357b2c3f27708ca85f7e83bb16697cc` | mismo digest |
| Worker | `raulbellosom/runlyerp:worker-426844994c88` | `sha256:10b20484c976dabd6203b1243b24d538eebb913e5d7b44bdfc9382f9652fe8ee` | mismo digest |
| Web | `raulbellosom/runlyerp:web-426844994c88` | `sha256:75819fab3b776d29d98c63a1108c003e4d6f99f24126eec587b8d901855b755b` | mismo digest |

Contenido verificado en las imágenes descargadas por digest:

- **API:** `RUNLY_BUILD_SHA=426844994c88`, Atlas 0.14.0 y runtime público 0.14.0 con los mismos hashes probados en el laboratorio (`entry.js` `36441c25…`, `style.css` `256965be…`) y catálogos 0.14.0.
- **Worker:** Atlas 0.14.0, catálogos 0.14.0 y `builder-catalogs.js` idéntico al del commit.
- **Web:** `build.json` = `426844994c88`.

Imágenes anteriores (destino de reversión, `build 9d7c02219d32`, siguen descargables por digest):

| Imagen | Digest |
|---|---|
| API | `sha256:a9efdedaf9f2e191ddb71caa441059756e2c89ba7c2ae05c4474e1c2c46660ee` |
| Worker | `sha256:f2163383957b67f2b2921f43676783acb7d681bb546d3d401ba1861b4a7b7634` |
| Web | `sha256:2fb499f60922c758d761db8f7e7e586666dce334bb6e5694e1b5f4e7b8f79edd` |

### 12.5 Actualización del piloto (§6 C, cuando se autorice)

1. Respaldo y digests actuales:

```bash
docker exec <contenedor supabase-db> pg_dump -U postgres -Fc postgres > runly-before-website-release.dump
docker inspect --format '{{.Config.Image}} {{.Image}}' <contenedor api> <contenedor worker> <contenedor web>
```

2. En la carpeta de la instancia, fijar las imágenes en `.env.local` (reemplazar las líneas si existen):

```bash
RUNLY_API_LOCAL_IMAGE=raulbellosom/runlyerp:api-426844994c88@sha256:be52465edb45255dbbae8d516fcf0dd1f357b2c3f27708ca85f7e83bb16697cc
RUNLY_WORKER_LOCAL_IMAGE=raulbellosom/runlyerp:worker-426844994c88@sha256:10b20484c976dabd6203b1243b24d538eebb913e5d7b44bdfc9382f9652fe8ee
RUNLY_WEB_LOCAL_IMAGE=raulbellosom/runlyerp:web-426844994c88@sha256:75819fab3b776d29d98c63a1108c003e4d6f99f24126eec587b8d901855b755b
```

3. Actualizar con el instalador del mismo commit:

```bash
RUNLY_INSTALLER_REF=426844994c88c6d059633275efea9f3371063856 ./update-local.sh
```

4. Comprobar:

```bash
cat .runly-installer/images.json
curl -fsS https://<host del piloto>/api/health
```

   `images.json` debe mostrar las tres referencias anteriores y `/health` debe responder `"build":"426844994c88"`. Después siguen las verificaciones de §6 paso 9.

### 12.6 Reversión

1. **Aplicación:** en `.env.local`, apuntar a las imágenes anteriores por digest y volver a ejecutar el instalador. `/health` debe responder `"build":"9d7c02219d32"`.

```bash
RUNLY_API_LOCAL_IMAGE=raulbellosom/runlyerp@sha256:a9efdedaf9f2e191ddb71caa441059756e2c89ba7c2ae05c4474e1c2c46660ee
RUNLY_WORKER_LOCAL_IMAGE=raulbellosom/runlyerp@sha256:f2163383957b67f2b2921f43676783acb7d681bb546d3d401ba1861b4a7b7634
RUNLY_WEB_LOCAL_IMAGE=raulbellosom/runlyerp@sha256:2fb499f60922c758d761db8f7e7e586666dce334bb6e5694e1b5f4e7b8f79edd
```

```bash
RUNLY_INSTALLER_REF=426844994c88c6d059633275efea9f3371063856 ./update-local.sh
```

   Las migraciones no se revierten (§9). Los releases publicados con 0.14.0 siguen sirviéndose (§12.3, punto 2). No se deben editar páginas con bloques W4–W6 mientras dure la reversión.

2. **Base de datos:** restaurar el respaldo del paso 1 solo si hay pérdida de datos:

```bash
pg_restore --clean --if-exists -U postgres -d postgres runly-before-website-release.dump
```

3. **Paquetes:** npm y GitHub Packages no se reemplazan. Para volver a 0.11.1 en el código, se revierten con commits nuevos `6b368f19b` (ERP) y `4b16079` (Hub).

## 13. Liberación de Atlas 0.15.0 (2026-12-21)

Autorizada por el propietario: Aurum como plantilla de referencia, el estándar Atlas Next y WX1–WX3 (revisado como APTO CON CORRECCIONES, con las correcciones en `main`). Sin VPS, DNS, sitios de clientes ni cobros reales. No abre fases nuevas ni empieza Mercado.

### 13.1 Versiones y commits

| Pieza | Resultado |
|---|---|
| Atlas Web Builder | `main` empujado a `b06d8e2` (incluye las composiciones globales "Sustituir por"); tag anotado `v0.15.0`. `npm publish` del tgz certificado sin reempaquetar (`npm pack` de `b06d8e2` reproduce el mismo sha256 `375e84cf1083f63c42a296f3ad2b50fc3a5a94f9df61bf19a5654273dd1449a4`). Tag npm `latest` = 0.15.0. Lint, 410/410 pruebas y build sobre el commit. |
| Integridad npm | `sha512-MGpJr0ea6yR690bf3d16ejsg7eYoawKrt4tC6uUEt3osZB9rIUeYz9I+4jiMCihoe/6A+Y7MWd9RpO+HoGQduQ==`: registro, tgz certificado y lockfiles del ERP y del Hub. |
| ERP | `8457e83ce` adopción (pins, catálogos 0.15.0 por digest: canónico `693d0ade…`, ERP `6652dcfa…`; runtime 0.15.0 aceptado; perfil candidato 0.15.0 retirado). El catálogo regenerado desde el paquete del registro es idéntico al certificado (188 bloques). `1900b83fa`: las demos de liberación siguen los estados vacíos de WX. `main` empujado a `1900b83fa`; CI 4/4 en verde. |
| Paquetes compartidos | `@runly-mx/*@0.1.0-source.1900b83fa67c54a15a8b6bcd535b956d9cd540ac` (8 paquetes), run 50861948411 (prepare y publish en verde). Una ejecución anterior con una revisión mal escrita se canceló antes de publicar (50861818836, sin paquetes). |
| Developer Hub | `500b539` adopción en un solo cambio (toolchain `1900b83fa67c` con `shared:adopt`, Atlas 0.15.0, catálogos 0.15.0 registrados por digest e idénticos a los del ERP, instantánea 0.15.0 `published` y `productionRegistered: true`). `5f7a79b`: instantánea `ui-exports.json` del toolchain. |

### 13.2 Pruebas sobre los commits definitivos

| Prueba | Resultado |
|---|---|
| Website, Interchange, `website-blocks` y plantillas (`node --test`) | 537/537 |
| PostgreSQL desechable de Website y plantillas (13 originales, empresa nueva, sitio existente sin sobrescritura, carrito y pago simulado) | 92/0 |
| `vite build` del escritorio y `pnpm check:privacy` | correcto; 0 hallazgos |
| Aurum con Atlas del registro y el runtime que construye la imagen (sin perfil candidato) | construcción 13/13, visita Chromium 14/14 y WebKit 14/14, 0 errores de servidor y de navegador: asistente, edición, composiciones globales, ocultar y sustituir por página, publicar, restaurar v1 y reactivar v2, 19 páginas a 390, 834 y 1440 px, variantes, filtros, carrito y pago simulado, aislamiento |
| Demos de liberación (joyería, landing, corporativo, servicios, modos) desde `1900b83fa` | Chromium 5/5 y WebKit 5/5, 0 respuestas 5xx. Los avisos de WebKit son `/health` abortado al navegar. |
| Sitio existente | publicado con el runtime 0.14.0 de la imagen anterior (`36441c25…`); tras cambiar el API a 0.15.0 sigue sirviendo su versión 0.14.0; al republicar solo la portada, todas las páginas pasan a 0.15.0. 0 errores en ambos. |
| Hub, CI `Hub tests with registry toolchain` sobre `5f7a79b` | 859/872, 10 omitidas, 3 fallos: `website-elements-browser` en chromium, firefox y webkit, el mismo fallo conocido de §12.2 (backlog 6). Todas las identidades de catálogo 0.9.0–0.15.0 pasan con el validador construido desde los paquetes publicados. |
| Hub, CI `Shared registry clean install` | correcto |

En Windows el validador del Hub no carga `sharp` (su lockfile solo admite Linux); esas pruebas se certifican en el CI.

Evidencia: `.artifacts/atlas-015-release/` (`results/`, `aurum/`, `demos/`, `results/old-site-adoption.json`).

### 13.3 Imágenes

`pnpm docker:release` desde `1900b83fa` (árbol limpio, igual a `origin/main`), linux/amd64. Los tags inmutables se crearon con `docker buildx imagetools create` sobre el mismo digest.

| Imagen | Tag inmutable | Digest (`latest` igual) |
|---|---|---|
| API | `raulbellosom/runlyerp:api-1900b83fa67c` | `sha256:64e59f90f35af758bc6498aff8b2a6a315bfbf17d2c5a67d7cf6304cd0e0a47f` |
| Worker | `raulbellosom/runlyerp:worker-1900b83fa67c` | `sha256:415bc1e909353098274f4bcb41acf5392abc3cf505fc4313f26955a256d7f372` |
| Web | `raulbellosom/runlyerp:web-1900b83fa67c` | `sha256:80d3228c833bc32daeda7b7b6e1d9ec9feba2cd61f194aa0c1bd8c54ccc8ae63` |

Contenido verificado en las imágenes descargadas por digest: API con `RUNLY_BUILD_SHA=1900b83fa67c`, Atlas 0.15.0, catálogos 0.15.0 y runtime público 0.15.0 con los mismos hashes probados en el laboratorio (`entry.js` `4a68742c…`, `style.css` `0c130997…`); Worker con Atlas 0.15.0 y catálogos 0.15.0; Web con `build.json` = `1900b83fa67c`.

### 13.4 Migraciones

Ninguna. Entre `426844994` y `1900b83fa` no cambian `prisma/migrations` ni los manifiestos oficiales. Los sitios existentes conservan su versión publicada; las plantillas nuevas solo crean composiciones globales en instalaciones nuevas.

### 13.5 Actualización de una instancia (cuando el propietario lo decida)

Igual que §12.5, con estas referencias:

```bash
RUNLY_API_LOCAL_IMAGE=raulbellosom/runlyerp:api-1900b83fa67c@sha256:64e59f90f35af758bc6498aff8b2a6a315bfbf17d2c5a67d7cf6304cd0e0a47f
RUNLY_WORKER_LOCAL_IMAGE=raulbellosom/runlyerp:worker-1900b83fa67c@sha256:415bc1e909353098274f4bcb41acf5392abc3cf505fc4313f26955a256d7f372
RUNLY_WEB_LOCAL_IMAGE=raulbellosom/runlyerp:web-1900b83fa67c@sha256:80d3228c833bc32daeda7b7b6e1d9ec9feba2cd61f194aa0c1bd8c54ccc8ae63
```

```bash
RUNLY_INSTALLER_REF=1900b83fa67c54a15a8b6bcd535b956d9cd540ac ./update-local.sh
```

`/health` debe responder `"build":"1900b83fa67c"`.

### 13.6 Reversión

1. **Aplicación:** volver a las imágenes de §12.4 (`build 426844994c88`, Atlas 0.14.0) por digest y ejecutar el instalador de ese commit. No hay migraciones que revertir. Las publicaciones hechas con 0.15.0 siguen sirviéndose desde el almacenamiento de cada release; mientras dure la reversión no se deben editar ni republicar páginas con composiciones globales o referencias de color al tema.

```bash
RUNLY_API_LOCAL_IMAGE=raulbellosom/runlyerp@sha256:be52465edb45255dbbae8d516fcf0dd1f357b2c3f27708ca85f7e83bb16697cc
RUNLY_WORKER_LOCAL_IMAGE=raulbellosom/runlyerp@sha256:10b20484c976dabd6203b1243b24d538eebb913e5d7b44bdfc9382f9652fe8ee
RUNLY_WEB_LOCAL_IMAGE=raulbellosom/runlyerp@sha256:75819fab3b776d29d98c63a1108c003e4d6f99f24126eec587b8d901855b755b
```

```bash
RUNLY_INSTALLER_REF=426844994c88c6d059633275efea9f3371063856 ./update-local.sh
```

2. **Paquetes:** npm y GitHub Packages no se reemplazan. Para volver a 0.14.0 en el código se revierten con commits nuevos `8457e83ce` (ERP) y `500b539` + `5f7a79b` (Hub).

### 13.7 Pendiente

- Actualizar instancias o el piloto (§13.5): decisión del propietario.
- Fotografía definitiva de Aurum: dirección artística aparte.
- `website-elements-browser` del Hub (backlog 6) y la certificación de Stripe en modo test (§7) siguen abiertos.
