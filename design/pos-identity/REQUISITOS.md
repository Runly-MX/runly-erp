# Requisitos de integración de Runly POS

Confirmados por el dueño del producto el 17 de diciembre de 2026. Valen para cualquiera de las tres direcciones visuales o su combinación.

**Regla general:** estas cuatro capacidades deben funcionar de verdad en Windows y Android. No se entrega una pantalla que las muestre si el motor todavía no las respalda.

En esta etapa no se modifica ningún motor ni interfaz de producción. El estado de abajo sale de leer el código actual, no de una suposición.

## Resumen

| Requisito | POS web y API central | App instalada (Windows y Android) |
| --- | --- | --- |
| Varias formas de pago | Sí: efectivo, tarjeta, transferencia, crédito y puntos | Solo efectivo |
| Pago mixto | Sí: varios pagos parciales por orden | No: rechaza más de un pago |
| Fotografías de productos | Sí, desde el catálogo | No: la descarga del catálogo envía la imagen vacía |
| Selección de cliente | Sí, con crédito y puntos | No existe en la venta |

## 1. Diferentes formas de pago

**Cómo debe funcionar**

- El cajero elige la forma de pago y el ticket, el corte y los reportes la registran por separado.
- Tarjeta y transferencia guardan su referencia cuando el negocio la exige.
- Solo el efectivo suma al dinero esperado en el cajón y calcula cambio.
- Nunca se guardan números de tarjeta.
- Con un cliente elegido también se ofrecen crédito y puntos, como ya hace el POS web.

**Qué falta**

- La app instalada rechaza tarjeta y transferencia a propósito, para no registrar dinero que nadie verificó.
- La API central rechaza cualquier venta sincronizada que no sea en efectivo.
- Por eso hay que cambiar el contrato de la venta en ambos lados a la vez. Cambiar solo la pantalla no basta.
- El corte, las devoluciones y el ticket deben reconocer cada forma de pago.

**Decisión pendiente:** ¿se puede registrar sin internet un cobro que la terminal bancaria ya aprobó por su cuenta? El prototipo lo bloquea porque es lo que hace hoy el motor.

## 2. Pagos mixtos

**Cómo debe funcionar**

- Una venta se cubre con dos o más pagos, por ejemplo $200 en efectivo y el resto con tarjeta.
- La pantalla siempre muestra cuánto se ha pagado y cuánto falta.
- La venta se confirma completa, una sola vez, cuando el saldo llega a cero.
- Si la app se cierra a la mitad, no se pierde ni se duplica ningún pago.

**Qué falta**

- La app instalada confirma la venta con un único pago. Se necesita guardar los pagos parciales antes de confirmar.
- Hay que definir cómo se deshace un pago con tarjeta ya aprobado si el cliente cancela.
- Las devoluciones deben indicar a qué forma de pago regresa el dinero.

## 3. Fotografías locales de productos

**Cómo debe funcionar**

- Las fotografías se ven sin internet, porque están guardadas en el equipo.
- Se descargan en tamaño pequeño y se actualizan solo cuando cambian.
- Un producto sin fotografía se ve bien: muestra su nombre, no un cuadro roto.
- Que falte una imagen nunca detiene una venta.

**Qué falta**

- La descarga del catálogo hacia la caja envía hoy la imagen vacía.
- Se necesita una copia local de imágenes con límite de espacio y limpieza.
- La política de seguridad de la app solo admite imágenes propias, así que deben servirse desde el equipo y no desde una dirección externa.

**En el prototipo:** los productos son ilustraciones, no fotografías. Con fotos reales cambian el color y el peso visual del catálogo. Conviene probar la dirección elegida con fotos propias antes de aprobarla del todo.

## 4. Selección de clientes

**Cómo debe funcionar**

- Se busca por nombre o teléfono, desde la venta, sin salir de ella.
- El cliente aparece en la venta, el cobro, el ticket y el historial.
- Elegirlo aplica lo que le corresponde: su grupo de precios, sus puntos y su crédito.
- "Público en general" es la opción normal y no exige ningún paso.

**Qué falta**

- La venta de la app instalada no guarda cliente y el catálogo local no incluye la lista.
- Hay que decidir qué datos personales se copian a cada caja y borrarlos si el equipo se da de baja.
- El crédito necesita una regla sin internet, porque dos cajas desconectadas podrían prestar el mismo saldo.

**Decisión pendiente:** sin internet, ¿el crédito se bloquea o se permite hasta un límite por caja? Lo más seguro es bloquearlo.

## Qué demuestra el prototipo

| Requisito | Demostrado | No demostrado |
| --- | --- | --- |
| Formas de pago | Efectivo, tarjeta y transferencia, con referencia | Crédito y puntos no están dibujados en el cobro |
| Pago mixto | Dividir, ver lo que falta, quitar un pago y verlo en el ticket | Recuperación tras un cierre inesperado |
| Fotografías | El espacio, los tamaños y el producto sin imagen | Fotografías reales y su descarga |
| Cliente | Elegirlo y verlo en venta, cobro y ticket | Búsqueda, alta rápida, precios y puntos aplicados |

Los pendientes de certificación de F08 siguen abiertos. Este documento no declara el producto apto para piloto ni para producción.
