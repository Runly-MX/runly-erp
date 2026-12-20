# Runly Website — liberación y aceptación comercial (W1–W6)

Fecha: 2026-12-20. Alcance: consolidar ERP, Atlas Web Builder y Developer Hub en un candidato instalable y actualizable. Sin W7, sin MirAI y sin funciones nuevas. Este documento es el manifiesto de liberación: **ninguna acción externa irreversible se ejecuta sin la autorización expresa del propietario.** Eso incluye push, npm, GitHub Packages, imágenes, VPS y Stripe.

Antecedentes: `WEBSITE_W4_REVIEW.md`, `WEBSITE_W5_REVIEW.md` y `WEBSITE_W6_REVIEW.md`.

## 1. Veredictos

| # | Ámbito | Veredicto |
|---|---|---|
| 1 | Liberación técnica | **APTO CON CONDICIONES.** El candidato está completo y verificado en local. La validación final del lockfile solo puede hacerse después de publicar Atlas 0.14.0 (§6). |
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
