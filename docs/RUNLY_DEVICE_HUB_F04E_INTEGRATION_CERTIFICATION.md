# F04-E - Integración, consolidación y preparación de liberación del Device Hub

Fecha de cierre: 2026-12-12. SHA inicial: `f5857e70f`. SHA final de código: `a87039499`. Todo local: sin push, sin PR, sin despliegue, sin publicación, sin migraciones a bases compartidas, sin controladores, sin cambios globales de Windows, sin cambiar la impresora predeterminada, sin impresiones hacia OneNote, sin limpieza masiva de TEMP, sin terminar procesos ajenos y sin hardware personal. Producción, piloto y certificación física siguen **NO APTO**.

Coordinación: el único cambio ajeno en el árbol fue `.artifacts/bump-f04/netlab.json` (borrado por otra sesión), que no se tocó ni entró en ningún commit. No se encontró trabajo de F05-A en el árbol, en `docs/` ni en el plan maestro (último anexo: 43); el anexo 44 se tomó tras comprobarlo de nuevo al cerrar. F04-E no modificó Commerce Analytics.

Documentos de esta fase (carpeta `docs/device-hub/`):

| Documento | Contenido |
|---|---|
| `CONFIGURACION_PERIFERICOS.md` | Guía de configuración, indicadores de evidencia, persistencia, exportar/importar |
| `MATRIZ_COMPATIBILIDAD.md` | Matriz central (implementado / verificado por software / probado con hardware / certificado) y consumidores |
| `CERTIFICACION_FISICA_CHECKLIST.md` | Banco físico de referencia con fuentes oficiales y lista de comprobación reproducible |
| `GUIA_DIAGNOSTICO.md` | Diagnóstico unificado y exportación saneada |
| `CONTRATO_TICKET_DESIGNER.md` | Contrato para F05-B |
| `ESPEC_VENTA_POR_PESO.md` | Especificación (no implementada) de la venta por peso |
| `CONTRATOS_ANDROID_PENDIENTES.md` | Contratos Android pendientes |

## Commits

| Commit | Contenido |
|---|---|
| `b33229160` | CP0: `commands.rs` dividido por dominio (identidad, impresión y dispositivos, periféricos, sincronización, recuperación) con nombres, firmas y registro intactos; prueba de superficie de comandos; identidad de compilación embebida; preflight compartido de labs; auditoría de TEMP con `--expect` |
| `236ead561` | CP0: la pantalla del cliente sigue el veredicto de Edge (`edge_sale_commit`); lab híbrido de Edge con venta Edge, carrera, contingencia, recuperación, tiempo en release y cierre de la ventana por el operador |
| `a87039499` | CP1-CP3: evidencia por dispositivo y diagnóstico unificado, UI de evidencia, dos correcciones del cambio de caja (proyección del catálogo y serie de folios), lab integrado |
| (este commit) | Informe, guías y anexo 44 |

## 1. Dictámenes

| Ámbito | Dictamen | Base |
|---|---|---|
| Arquitectura Device Hub | APTO | Un solo Hub en el runtime local; comandos divididos por dominio sin cambiar la superficie (32 comandos, igualdad lib.rs = manifiesto ACL = permisos = `#[tauri::command]` probada); ninguna capacidad genérica de hardware |
| Mantenibilidad | APTO CON CONDICIONES | `commands.rs` de 800 a ~125 líneas; preflight que rechaza binarios desactualizados; quedan archivos grandes de UI y de labs (sección 11) |
| Impresoras | APTO CON CONDICIONES | Verificado por software (sumidero, receptor TCP, COM simulado); spooler real NO EJECUTADO; ningún modelo físico |
| Cajones | APTO CON CONDICIONES | Un pulso por venta, ninguno por reimpresión, UNKNOWN nunca se repite (lab integrado W4/W6/W9/Z1); sin cajón físico |
| Escáneres | APTO CON CONDICIONES | Motor compartido, bloqueos sensibles, consumidor de Inventario revalidado (12/12); sin lector físico |
| Básculas | APTO CON CONDICIONES | MT-SICS contra simulador; lectura forzada a PREVIEW sin tocar la venta; venta por peso NO APTO (bloqueada, especificada) |
| Pantallas | APTO CON CONDICIONES | Proyección cerrada, veredicto de Edge reflejado (defecto real corregido), contingencia y recuperación; monitor secundario simulado |
| Etiquetas | APTO CON CONDICIONES | ZPL/TSPL saneados, lote único, cola persistente; sin impresora de etiquetas física |
| SDK | APTO CON CONDICIONES | Contrato cerrado (`device-hub.js`) sin cambios; solo cubre impresión; básculas, pantalla y etiquetas existen solo dentro de Runly POS |
| Consumidores externos | NO APTO | Ningún consumidor fuera de Runly POS integra el Hub (Desktop, navegador, RME3, Android); es intencional y queda documentado |
| Seguridad | APTO CON CONDICIONES | Matriz de ataques de la sección 6 cubierta por labs; RAW TCP sin cifrado ni autenticación del equipo; cambio de empresa sin lab dedicado |
| Diagnóstico | APTO | Informe unificado sin abrir dispositivos; exportación saneada verificada valor por valor (I3); cajero rechazado |
| Rendimiento | APTO CON CONDICIONES | Release-lab: confirmación desde la UI p95 18 ms, captura a carrito p95 82 ms (objetivo 300 ms); ningún tiempo de hardware físico |
| Integración comercial | APTO CON CONDICIONES | Autónoma, Edge permanente, Edge híbrido y contingencia; un resultado físico nunca valida una venta; B3-19/S8 abierto |
| Compatibilidad | APTO CON CONDICIONES | Matriz central completa; nada certificado |
| Hardware físico | NO APTO | Sin evidencia física; banco de referencia preparado |
| Android | NO APTO | Solo adaptador probado en JVM; contratos documentados |
| Preparación de Ticket Designer | APTO | Contrato para F05-B sin editor visual |
| Cierre técnico de F04 (desarrollo) | APTO CON CONDICIONES | Todo el recorrido verificado por software en el binario Windows real; ver condiciones en la sección 12 |
| Certificación física de F04 | NO APTO | No ejecutada |
| Piloto | NO APTO | Bloqueos globales de la sección 13 |
| Producción | NO APTO | Igual que piloto |

## 2. CP0: división de comandos, preflight y pendientes de F04-D

### 2.1 División de `commands.rs`

| Archivo | Dominio |
|---|---|
| `commands.rs` (~125 líneas) | Utilidades compartidas, catálogo, carrito, caja, documentos, historial, `app_info` |
| `identity_cmd.rs` | Aprovisionamiento, inicio y cierre de sesión, autorización, renovación, opciones de aprovisionamiento |
| `print_cmd.rs` | `pos_print` (impresión, cola, cajón, diagnóstico) |
| `peripheral_device_cmd.rs` | Básculas, pantalla del cliente y etiquetas (acciones delegadas desde `pos_print`) |
| `sync_cmd.rs` | Sincronización, sincronización comercial, estado |
| `recovery_cmd.rs` | Respaldo, restauración, verificación, exportación de recuperación |

Nombres, firmas, serialización, permisos, registro en Tauri y contratos del SDK sin cambios. `tests/command_surface.rs` exige que el conjunto de `#[tauri::command]`, el `generate_handler!` de `lib.rs`, el manifiesto de `build.rs` y la lista de permisos sean iguales (32), que todos sean públicos y que la capacidad solo cubra la ventana `main`. La prueba encontró que `app_info` e `identity_provision_options` faltaban en el manifiesto ACL (se registraban pero no estaban declarados): corregido. Ningún comando quedó expuesto por accidente.

### 2.2 Identidad de compilación y preflight de labs

- `build.rs` embebe `RUNLY-LR-BUILD{id;schema;app;kind;files}`: huella FNV-1a 64 de las fuentes que afectan al binario (Rust, UI empaquetada, Cargo, capacidades, permisos, configuración de Tauri), esquema SQLite máximo, aplicación y tipo (debug, release-lab, release). Los cambios solo de documentación no la cambian.
- `scripts/lab-preflight.mjs` lee esa marca del ejecutable y rechaza con instrucciones de recompilación (código de salida 3): binario ausente, sin identidad, tipo o aplicación incorrectos, esquema distinto, fuentes cambiadas desde la compilación, comando requerido no permitido, TEMP no escribible. No recompila solo ni toca bases de datos de binarios viejos. Todos los labs de Device Hub, POS, caja, recibos, devoluciones, comercio y Edge lo usan; `lab-release.mjs` exige un release-lab actual.
- Pruebas: 3/3 (vectores FNV, casos de rechazo, binario debug aceptado).

### 2.3 TEMP

`lab-temp-audit.mjs` sigue en simulación por defecto. F04-E añadió: carpetas con enlaces o uniones internas pasan a UNKNOWN (nunca se borran) y `--execute` exige `--expect=N` igual al plan de una simulación previa (si no, sale con 4 sin borrar). Prueba: `--execute` sin `--expect` abortó sin borrar nada. Diagnóstico al cerrar, **sin borrar nada**:

| Clase | Carpetas | Tamaño |
|---|---|---|
| Total `runly-*` | 4804 | 2731 MB |
| LEGACY | 3944 | 2006 MB |
| RECENT | 663 | 414 MB |
| PROTECTED | 11 | 252 MB |
| UNKNOWN | 151 | 39 MB |
| ACTIVE (pid vivo) | 35 | 19 MB |

La limpieza de LEGACY queda a decisión del dueño (`--include-legacy --execute --expect=N`). Los labs de F04-E usan marcadores de propiedad y no dejaron carpetas (paso Z3).

### 2.4 Pendientes de F04-D

| Pendiente | Resultado | Evidencia |
|---|---|---|
| Cierre manual del POS y ventanas secundarias | La ventana del cliente se cierra con la del POS y el proceso termina; sin ventanas huérfanas | Lab híbrido HX6, lab integrado W7/Z2 (WM_CLOSE a la ventana del propio proceso del lab) |
| Venta en contingencia visible en la pantalla del cliente | Correcto | Lab híbrido HX4 |
| Pantalla tras reconexión de Edge | Correcto | Lab híbrido HX5 |
| Medición en release de la pantalla | p95 13 ms (híbrido, n=20) y 9 ms (integrado, n=20) | HX3, M1 |
| Código truncado del lector | No reaparece: lecturas consecutivas sin truncar en scan-engine-lab y lab integrado W2 | Regresiones |
| Consumidor de escaneo de Inventario | 12/12 | `inventory-scan-consumer-lab` |
| **Defecto real encontrado** | La venta Edge confirmada dejaba la pantalla del cliente en "procesando": el veredicto de `edge_sale_commit` no llegaba a la proyección | Corregido (`display::after_edge`, solo para la venta que la pantalla muestra); HX1/HX2 |

## 3. CP1: Device Hub como producto

- Pestañas (sin cambiar nombres para no romper labs ni hábitos): Impresoras (tickets), Cajón de dinero, Lectores, Básculas, Pantalla del cliente, Etiquetas, Trabajos e incidencias (actividad), Diagnóstico.
- Cada dispositivo muestra nombre, propósito, transporte, perfil, capacidades, última comprobación, restricciones y **evidencias separadas** calculadas en Rust (`device_evidence.rs`): Configurado, Detectado por Windows / No detectado ahora / Sin detección automática, Accesible, Simulado, Trabajo enviado, en espera, resultado desconocido, Confirmado por una persona, Sin certificación física. No hay un indicador verde único. Nivel resumido: CONFIGURED < DETECTED < REACHABLE < SENT < CONFIRMED_BY_PERSON; `physicallyCertified` siempre falso.
- Configuración sin editar archivos; flujos existentes reutilizados (sin modal dentro de modal; el Hub es una sección). Modo claro/oscuro y teclado: estilos existentes; **no se tomaron capturas nuevas en esta fase**.
- Persistencia: tabla de la sección 4 de `CONFIGURACION_PERIFERICOS.md`. Lo verificado en el lab integrado: reinicio (W8), cambio de operador (W1/W8), cambio de caja sin heredar dispositivos (S1), desconexión de báscula (C3), impresora lenta e incierta (C1/C2). Cambio de empresa: garantizado por el filtrado por empresa y caja en cada consulta; sin lab dedicado de dos empresas.
- **Dos defectos reales del cambio de caja** (anteriores a F04, encontrados por el paso S1):
  1. La revocación borraba los artículos del catálogo y el cursor, pero conservaba el estado de la proyección y el conjunto de productos vistos; al aprovisionar de nuevo, la pasada completa omitía todos los productos y el manifiesto nunca coincidía: la caja quedaba **sin catálogo para siempre**. Corregido en `apply_revocation` (se borra toda la proyección reconstruible); prueba `f04e_revocation_drops_the_whole_catalog_projection`.
  2. La necesidad de lote de folios contaba las series de toda la empresa: la serie activa de la caja anterior ocultaba que la nueva no tenía ninguna y nunca se pedía lote: la caja **no podía vender** ("Sin serie de folios"). Corregido: solo cuentan las series de la caja actual (`lease_due`, prueba unitaria), también en la concesión de contingencia.
- Exportar/importar: exportación del diagnóstico saneada; importación **no implementada a propósito** (podría autorizar destinos nuevos). Criterio para el futuro en la guía.

## 4. CP2: consumidores y seguridad

### 4.1 Capacidades por consumidor

| Consumidor | Declarado (SDK `device-hub.js`) | Real |
|---|---|---|
| Runly POS Windows | `runly-pos-windows`, nativo | Todo el Hub: impresión, cajón, lectores, básculas, pantalla, etiquetas, diagnóstico; autorización en Rust en cada llamada |
| Runly Desktop Windows | `runly-desktop-windows`, nativo | Ninguna integración: el host carga un origen remoto y no expone comandos del Hub (ADR-04 pendiente) |
| Inventario (ERP web) | `browser`, sin runtime | Motor de escaneo compartido por teclado en el navegador; revalidado 12/12. Sin impresión de etiquetas desde la web |
| Navegador en general | `browser` | `checkDeviceRequest` devuelve `NO_NATIVE_RUNTIME` |
| Vistas CUSTOM de RME3 | `rme3-custom-view` | Ninguna; `NO_NATIVE_RUNTIME`; claves prohibidas (`bytes`, `raw`, `command`, `host`, `port`, `path`, `usb`, `serial`...) |
| Android futuro | - | Solo adaptador de captura (sección 3 de la matriz) |

Consumidor interno de referencia para etiquetas (Inventario web → runtime local): **no viable en F04-E** sin un canal autenticado entre el ERP web y el runtime local (ADR-04). Un agente local privilegiado sin autenticación está prohibido; se deja como contrato: el ERP pediría una etiqueta por plantilla y código de catálogo (nunca bytes), el runtime la validaría con el usuario de la caja y la encolaría en la cola existente.

### 4.2 Revisión de seguridad de los comandos

Todos los comandos pasan `guard()` (solo ventana `main`), resuelven empresa, caja y usuario desde la concesión firmada, comprueban capacidad, validan argumentos con límites y auditan las acciones administrativas. No hay ningún comando de USB, Bluetooth, TCP, COM, archivos, shell ni RAW genéricos: los destinos se eligen de listas (impresoras y puertos que Windows ve, direcciones privadas 9100-9109) por un supervisor.

| Ataque | Resultado | Evidencia |
|---|---|---|
| Lectura durante cobro o PIN | Rechazada; no escribe importe ni confirma | scan-engine-lab P1, P3, P5 |
| Lectura con el Hub abierto (cajón, resolución) | Rechazada | scan-engine-lab P6 |
| Peso durante una operación sensible | La lectura se fuerza a `PREVIEW`, nunca `SALE`, y no toca el carrito | scale-lab P1, lab integrado W3 |
| Cajón por reimpresión | No abre | f04b-lab L2, lab integrado W6 |
| Pulso dentro de un documento | Nunca | f04b-lab X1 |
| Inyección en etiquetas | Escape hexadecimal / comillas; un solo `^XA`/`^XZ` | label-lab T3 |
| Datos de producto falsificados por la página | Ignorados: nombre, SKU y precio vienen del catálogo | label-lab T2 |
| Impresión de otra empresa o caja | Imposible por construcción (consultas por `company_id` y `terminal_id`); cambio de caja no hereda nada | Lab integrado S1; código |
| Reenvío repetido | Un solo reenvío por trabajo; el segundo se rechaza | label-lab Q2 |
| Resolver UNKNOWN sin autorización | Cajero rechazado, PIN de supervisor erróneo rechazado | f04b-lab U2b, K2, lab integrado W6 |
| Comandos desde la ventana secundaria | Rechazados (sin capacidades) y sin navegación remota | display-lab O2 |
| COM arbitrario | Solo puertos que Windows lista (o simulados de lab); a la báscula solo llegan `SI`, `T`, `TA` | scale-lab T2, P2 |
| TCP no autorizado | Dirección pública, puerto fuera de 9100-9109, metadatos link-local y sondeo como escáner rechazados | f04b-lab B5 |
| Cajero configurando o exportando | Rechazado (`printer.manage`) | f04b-lab B7, lab integrado I3 |
| Más de 50 etiquetas sin supervisor | Rechazado | label-lab A1 |
| Lectura sobredimensionada o con controles | Rechazada antes de cualquier consumidor | scan-engine-lab X1 |

### 4.3 Aislamiento de la pantalla del cliente

Proyección cerrada desde Rust (sin costos, márgenes, PIN, tokens, operadores, datos administrativos ni clientes anteriores); la ventana no tiene capacidades. Verificado: cierre por el operador (C4), cierre de sesión y cambio de operador (F04-D), cambio de caja con cierre (S1), contingencia (HX4), recuperación (HX5), cierre del POS sin ventanas huérfanas (W7, HX6).

### 4.4 Diagnóstico unificado

Ver `GUIA_DIAGNOSTICO.md`. No abre dispositivos ni transmite comandos; exportación sin direcciones, puertos, nombres de puertos, monitores ni impresoras, PIN, texto de bienvenida ni códigos de producto (I3 lo comprueba buscando cada valor).

## 5. CP3: laboratorio integrado

`apps/local-runtime/scripts/device-hub-integrated-lab.mjs`. Backend real desechable (PostgreSQL en Docker), binario debug para aprovisionar y configurar, binario **release-lab** para el recorrido, la coexistencia y los tiempos. Evidencia SIMULADA / CONTROLADA: receptor TCP en loopback (tickets y cajón), sumidero RAW (etiquetas), simulador MT-SICS, monitor de laboratorio `LAB-MONITOR-2`, ráfagas de teclado en la ventana del POS. Resultado: **22/22** y un paso NO EJECUTADO (spooler real sin impresora de laboratorio autorizada; cualquier dispositivo físico).

| Paso | Cubre |
|---|---|
| S1 | Cambio de caja: revocación, aprovisionamiento como otra caja, pantalla cerrada, ningún dispositivo heredado, catálogo reconstruido |
| I1-I3 | Pasos 1-6 por el contrato del Hub; evidencia por dispositivo; exportación saneada; cajero rechazado |
| W1 | Configuración sobrevive al cambio de binario; pantalla abre una vez; caja abierta |
| W2 | Pasos 7-9: lecturas, carrito, pantalla sin SKU |
| W3 | Paso 10: peso válido sin alterar la venta entera |
| W4 | Pasos 11-14: venta por la pantalla, ticket una vez (SUBMITTED, nunca "impreso"), un pulso, confirmación con cambio |
| W5 | Paso 15: etiquetas en un lote ZPL `^PQ2` |
| W6 | Pasos 16-17: cola, confirmación permitida al cajero, "no impreso" solo supervisor, reimpresión sin pulso |
| W7-W9 | Pasos 18-20: cierre como una persona, reinicio con configuración recuperada, ningún efecto repetido |
| C1-C5 | Coexistencia: impresora lenta no bloquea captura, UNKNOWN no bloquea otros, báscula desconectada no bloquea venta, pantalla cerrada no bloquea cobro, una suscripción, solo ventanas propias, sin OneNote |
| Z1-Z3 | Integridad tras reinicio (UNKNOWN no reenviado), cierre final, sin residuos |

Lab híbrido de Edge ampliado (`edge-hybrid-pos-lab.mjs`, release-lab): HX1 venta Edge en pantalla, HX2 veredicto en carrera, HX3 tiempo de pantalla en release, HX4 contingencia, HX5 tras volver el Edge, HX6 cierre del POS por el operador.

### 5.1 Modalidades comerciales

| Modalidad | Evidencia |
|---|---|
| Autónoma | Lab integrado W4, Z1; pos/till/receipt/refund-lab |
| Edge permanente | edge-pos-lab (48/49, B3-19) |
| Edge híbrido | edge-hybrid-pos-lab incluido HX1-HX6 |
| Contingencia | HX4; devoluciones bloqueadas en contingencia (edge-hybrid, F03-D) |

Un resultado físico nunca valida una venta (la venta se confirma antes y sin esperar al dispositivo; W4, C1); la reconexión no repite nada (Z1, HX5).

## 6. Rendimiento (release-lab, mismo equipo, dispositivos simulados)

| Medida | n | p50 | p95 | Nota |
|---|---|---|---|---|
| Captura (ráfaga de teclado) a línea en carrito | 20 | 34 ms | 82 ms | Incluye una ida y vuelta CDP por tecla de la inyección |
| Captura a carrito con impresora LAN colgada 4 s | 10 | 41 ms | 81 ms | Coexistencia C1 |
| Confirmación comercial, invocación (Rust + IPC, sin UI) | 15 | 10 ms | 12 ms | `pos_till charge` |
| Confirmación comercial completa desde la UI | 10 | 16 ms | 18 ms | Enter en el cobro hasta la venta listada (incluye programar el ticket AUTO) |
| Generación de recibo (vista previa) | 10 | 5 ms | 11 ms | |
| Encolado de reimpresión | 10 | 6 ms | 15 ms | |
| Reclamar, generar ESC/POS y enviar por TCP | 10 | 27 ms | 30 ms | Receptor en loopback |
| Lectura de peso MT-SICS | 20 | 6 ms | 7 ms | Simulador en loopback, sin tiempos de serie reales |
| Actualización de la pantalla del cliente | 20 | 7 ms | 9 ms | Integrado; híbrido: p50 8 / p95 13 ms (n=20) |
| Generación de etiqueta (catálogo + ZPL) | 20 | 5 ms | 6 ms | |
| Envío de etiqueta al sumidero | 5 | 14 ms | 14 ms | |
| Confirmación en caja con Edge híbrido | 15 | 64 ms | 91 ms | Lab híbrido (pasada final) |
| CPU del proceso POS durante el bloqueo de impresora | - | - | 250 ms en ~4 s | Solo el proceso POS (WebView2 aparte); memoria 34 → 36 MB |

Objetivo de referencia 300 ms p95: cumplido. Los tiempos internos de Rust no se confunden con los de la UI (filas separadas) y ningún tiempo de simulador se atribuye a hardware.

## 7. Regresiones (secuenciales, código final, con preflight)

Ejecutadas una a una con el código final (`a87039499`); el preflight aceptó los binarios debug y release-lab antes de cada lab. Los recuentos son las líneas `OK` impresas por cada lab (los conjuntos de pasos de los labs de F04-D no cambiaron: solo se añadió el preflight; el informe de F04-D usó otro recuento).

| Suite | Resultado |
|---|---|
| `cargo test` completo (target-pos) | 132 pasadas, 0 fallidas, 6 ignoradas (incluye superficie de comandos, evidencia, revocación de proyección y lote por caja) |
| `packages/core` | 35/35 |
| `packages/local-identity` (contrato del SDK) | 45/45; SDK sin cambios |
| Escritorio `scanEngine.test.js` | 1/1 |
| Pruebas de scripts de lab (preflight, destinos de impresión, auditoría de TEMP) | 11/11 |
| inventory-scan-consumer-lab | 12/12 |
| pos-lab | 57/57 |
| till-lab | 31/31 |
| receipt-lab | 21/21 |
| refund-lab | 21/21 |
| commerce-lab | 23/23 |
| https-lab | 21/21 |
| device-hub-lab (F04-A) | 20/20 + 1 NO EJECUTADO (spooler real sin impresora autorizada) |
| device-hub-f04b-lab | 33/33 |
| device-hub-f04b-perf-lab (release-lab) | PF1/PF2 correctos: confirmación p95 6.6 / 8.8 / 9.8 ms; spooler RAW NO EJECUTADO |
| scan-engine-lab (F04-C) | 35/35 |
| scale-lab | 23/23 |
| display-lab | 25/25 + 1 NO EJECUTADO (monitor físico) |
| label-lab | 17/17 + 1 NO EJECUTADO (impresora de etiquetas física) |
| edge-pos-lab | 48/49: el único fallo es B3-19 (conexión WebView2 no loopback; abierto, igual que en F04-B a F04-D) |
| edge-hybrid-pos-lab (release-lab) | 24/24 (incluye HX1-HX6) |
| device-hub-integrated-lab (F04-E) | 22/22 + 1 NO EJECUTADO |
| `pnpm --filter ./apps/desktop build:web` | correcto |
| `pnpm lint` | sin errores |

Saltado no es aprobado: cada NO EJECUTADO queda como tal. B3-19/S8 sigue abierto.

## 8. OneNote, ventanas ajenas y limpieza

- Procesos `ONENOTE.EXE`: 0 antes y después del lab integrado (C5, Z2) y de cada lab con esa comprobación. Ningún trabajo fue a la impresora predeterminada ni a la primera; el RAW de Windows fue solo al sumidero de laboratorio.
- Ventanas: el cierre "como una persona" envía `WM_CLOSE` solo a la ventana principal del proceso que lanzó el lab (enumerada por pid); ninguna tecla a ventanas ajenas; ningún monitor físico del dueño usado.
- Docker Desktop estaba detenido al iniciar; esta sesión lo arrancó para los backends desechables de los labs (anotado en el registro de sesiones). Ningún contenedor ajeno se tocó.

## 9. Especificaciones y contratos (sin implementación)

- Venta por peso: `docs/device-hub/ESPEC_VENTA_POR_PESO.md` (coordinar con F05-A).
- Ticket Designer: `docs/device-hub/CONTRATO_TICKET_DESIGNER.md` (F05-B).
- Android: `docs/device-hub/CONTRATOS_ANDROID_PENDIENTES.md`.
- Banco físico: `docs/device-hub/CERTIFICACION_FISICA_CHECKLIST.md`.

## 10. Defectos encontrados y corregidos en F04-E

| Defecto | Origen | Corrección |
|---|---|---|
| `app_info` e `identity_provision_options` fuera del manifiesto ACL | F02 | `build.rs` y permisos generados (b33229160) |
| Veredicto de Edge no reflejado en la pantalla del cliente | F04-D | `display::after_edge` (236ead561) |
| Caja sin catálogo tras revocación y nuevo aprovisionamiento | F01-E | `apply_revocation` borra toda la proyección (a87039499) |
| Caja sin serie de folios tras cambio de caja | F02-C | Necesidad de lote y contingencia por caja (a87039499) |

## 11. Riesgos residuales

- Ningún dispositivo físico probado: papel, corte, QR, pulso eléctrico, Bluetooth real, básculas, monitores secundarios e impresoras de etiquetas siguen sin evidencia.
- RAW TCP sin cifrado ni autenticación del equipo.
- Cambio de empresa sin lab dedicado (garantía por consultas).
- Capturas claro/oscuro no repetidas en F04-E.
- Archivos grandes cercanos al límite (UI del Hub y labs extensos); siguientes candidatos a dividir.
- B3-19/S8 (tráfico WebView2) abierto, fuera de F04-E.

## 12. Cierre técnico de F04

F04 queda **cerrada en desarrollo con condiciones**: impresión, cajón, lectores, básculas, pantalla del cliente y etiquetas están implementados, organizados en un solo Hub, con evidencia por dispositivo, diagnóstico, preflight de binarios y un lab integrado en el binario Windows real. Condiciones: certificación física con el banco de referencia, venta por peso como fase propia, consumidores externos y Android sin integración, B3-19/S8. La certificación física es una fase separada y sigue **NO APTO**.

## 13. Bloqueos globales de piloto (consolidados, sin repetir F03-E)

| Bloqueo | Estado |
|---|---|
| Edge como servicio de Windows | Pendiente (F03-E) |
| Instaladores firmados y Authenticode | Pendiente |
| Protección de claves entre cuentas (DPAPI de máquina / TPM) | Pendiente |
| Tráfico WebView2 (B3-19 / S8) | Abierto |
| Recorrido comercial desde un Edge instalado | Pendiente |
| Red física real (no loopback) | Pendiente |
| Windows limpio | Pendiente |
| Hardware real (banco de referencia) | Pendiente |
| Respaldos externos | Pendiente |
| Estabilidad de varios días | Pendiente |

F04-E termina con este informe. No se inició F05-B ni se modificó Commerce Analytics.
