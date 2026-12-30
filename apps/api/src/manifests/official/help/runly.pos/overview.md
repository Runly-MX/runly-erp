---
title: POS
summary: Punto de venta para tienda, restaurante u operación mixta, con cajas por enlace, citas y cocina en tiempo real.
---
Runly POS es la terminal de venta: abre y cierra caja, cobra ventas de mostrador, atiende mesas, manda comandas a cocina y agenda citas que se cobran desde la caja.

- **Caja**: se cobra. Escanea o toca productos, cobra un monto libre, aplica descuentos, divide el pago y genera el comprobante. En restaurante también cobras las cuentas de las mesas.
- **Citas**: agenda servicios con tus clientes y cóbralos desde la caja; también aparecen en el Calendario.
- **Comandero**: las mesas del restaurante; el mesero abre la cuenta, captura el consumo y lo envía a cocina.
- **Reservas**: reservaciones de mesas por horario, con la capacidad de cada mesa (requiere activar Reservaciones en la sucursal).
- **Cocina**: las comandas por estación (Cocina, Barra, Postres...), en tiempo real.
- **Órdenes**: el historial de ventas, comprobantes y devoluciones.
- **Administración**: tu negocio, sucursales, cajas, formas de pago, cajas por enlace y, si sirves mesas, lo de restaurante.

Cada sucursal se define como **tienda**, **restaurante** o **mixta**; lo de restaurante (mesas, comandero, cocina) solo aparece donde hace falta.

### Cajas por enlace

Una caja puede abrirse fuera del ERP, en el dispositivo del mostrador, con un enlace (en **Administración > Cajas por enlace**). Al abrirlo aparece un código que un administrador autoriza; desde entonces ese dispositivo queda vinculado a la caja. Si activas **PIN de cajeros**, cada persona entra con su PIN de 4 a 6 dígitos.

### Como se conecta con el resto del sistema

- Los productos y servicios que vendes vienen del módulo de Catálogo.
- Una venta o una cita puede vincularse a un contacto de Contactos.
- Las citas se reflejan en el Calendario.

### Con MirAI

MirAI responde sobre las ventas de tus cajas con las mismas cifras de Analítica:

- "¿Cuánto vendimos hoy?" o "¿Cómo vamos contra la semana pasada?"
- "¿Qué producto se vendió más este mes?" o "¿A qué hora vendemos más?"
- "¿Hubo diferencia en los cortes de ayer?"

Necesitas permiso para ver la analítica del POS. Si solo puedes ver tus propias ventas, MirAI te lo dice. No puede cobrar, devolver ni cerrar cajas.

### Alcances y límites

- Para vender se necesita una caja abierta. El cierre compara el efectivo contado contra el esperado y deja registrada la diferencia; un turno cerrado queda fijo para reportes.
- Comandero y Cocina son opcionales: una tienda cobra directo en Caja.
- El plano del salón es opcional; las mesas se crean con nombre y capacidad sin dibujar nada.
