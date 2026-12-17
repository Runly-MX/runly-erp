# AirFlow: especificación corta de integración

Estado: propuesta visual, sin aprobar. Nada de esto está implementado. Producción y piloto siguen NO APTO y los pendientes de certificación F08 se conservan.

## Estructura

Un paquete `packages/pos-ui` (`@runly/pos-ui`) con tokens, componentes y pantallas en React y CSS, sin Tailwind ni recursos remotos. Se compila a archivos estáticos que cumplen la CSP actual del runtime (`img-src 'self' data:`).

Las pantallas no conocen el transporte. Reciben un adaptador con las mismas operaciones:

| Adaptador | Usa | Dónde |
| --- | --- | --- |
| IPC | Comandos de Rust y SQLite locales | Windows y Android |
| Edge | API del servidor de la tienda | Cajas conectadas a Edge |
| API central | `@runly/sdk` | POS web |

El adaptador informa qué puede hacer (`capabilities`). Una forma de pago o acción sin respaldo del motor no se puede usar y explica el motivo. Los importes, promociones, folios e inventario los calcula siempre el motor; la aritmética del prototipo es solo demostración.

## Qué falta en los motores

| Función del diseño | Hoy | Necesita |
| --- | --- | --- |
| Tarjeta sin internet | `charge_confirm` acepta un solo pago en efectivo y la importación central rechaza lo demás | Método `CARD` registrado, con autorización y referencia, y estado «por conciliar» |
| Transferencia | Igual | `TRANSFER` pendiente hasta que alguien la verifica; la venta no se cierra antes |
| Pago dividido | `SPLIT_NOT_ENABLED` en el runtime; la API web ya admite varios pagos | Guardar cada pago al confirmarlo, con clave de idempotencia, recuperación tras un cierre y devolución por forma de pago |
| Crédito y puntos | Solo en la API central | Nada nuevo: siguen en línea y no se ofrecen sin internet |
| Fotos locales | La proyección del catálogo envía `imageUrl: null` | Identificador y huella por foto, descarga verificada, caché con límite y reemplazo por versión |
| Clientes sin internet | No se proyectan | Nombre, final del teléfono y lista de precios de clientes autorizados; sin crédito ni puntos |
| Precios de mayoreo | Los motores local y central ya admiten `customerGroups` | Llevar el grupo del cliente al carrito y respetar la vigencia de la autoridad |
| Conciliación | No existe | Lista de pagos con tarjeta pendientes y acción para conciliarlos |

Reglas que el diseño ya refleja:

- Registrar una tarjeta no es procesarla. Para quitarla, primero se cancela en la terminal bancaria.
- Una venta con pagos confirmados no puede cambiar productos ni cliente.
- Partidas, piezas y kilogramos se cuentan por separado.

## Teclas

Se conservan las del producto: F2 buscar, F3 cajero, F4 en espera, F6 entrada o salida, F7 corte, F8 preparar y abrir el cobro, F9 cobrar, F10 ventas, F11 impresiones, F12 devolución, Esc, Ctrl+P y Ctrl+E. Son nuevas las flechas para elegir una partida, `+`, `−` y Supr. Ctrl+E no tiene demostración en el prototipo.

## Orden sugerido

1. Crear `@runly/pos-ui` y llevar la venta en efectivo a Windows y Android con el motor actual, conservando los `id` que usan los 22 scripts de laboratorio o actualizándolos en el mismo cambio.
2. Fotos locales, clientes y precios de mayoreo.
3. Tarjeta, transferencia y pago dividido, con sus devoluciones y conciliación.
4. POS web y administración con los mismos componentes.

Cada paso necesita su propia especificación aprobada y se puede publicar por separado.

## Equipos modestos

`data-lite` quita desenfoques y sombras sin cambiar la distribución. Falta medirlo en una caja y un teléfono reales.
