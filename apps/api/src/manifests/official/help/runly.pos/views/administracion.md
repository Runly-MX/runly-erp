---
viewKey: /app/m/runly.pos/pos/admin
title: Administración
summary: Tu negocio, sus sucursales, cajas, formas de pago, logo y color; y cómo eliminar lo que ya no usas.
---
Elige una sección de la lista. En el celular, cada una se abre en su propia pantalla.

- **Tu negocio**: si vendes como tienda, restaurante o los dos, y si usas **Citas** o propinas.
- **Sucursales** y **Cajas**: los lugares donde vendes y dónde cobras en cada uno. Una apagada no se puede usar, pero sigue en la lista.
- **Formas de pago**: con qué te pueden pagar.
- **Terminales de tarjeta**: conecta tu cuenta de Mercado Pago o de Clip y elige qué caja cobra con cada terminal.
- **Restaurante** (solo si alguna sucursal sirve mesas): estaciones de preparación, modificadores y el plano opcional. El bote de basura elimina una estación, un grupo o una opción; las ventas anteriores se conservan. Una estación con comandas sin entregar no se puede eliminar hasta terminarlas.
- **Cajas por enlace**: cobra desde una tableta con PIN, sin entrar al ERP.
- **Apariencia**: sube el logo de tu empresa, que aparece arriba en la caja, y elige el color. Verás cómo queda antes de guardarlo.

## Crear un cajero

Primero crea el rol, una sola vez:

1. En **Identidad > Roles y permisos** pulsa **Nuevo rol** y llámalo «Cajero».
2. Abre el rol, busca el módulo de punto de venta y activa: **Acceder a POS**, **Usar terminal POS**, **Ver órdenes POS**, **Crear órdenes POS**, **Registrar pagos POS**, **Ver puesto de caja**, **Cobrar y registrar movimientos en caja**, **Cerrar caja y recibir cortes** y **Registrar movimientos de efectivo**.
3. Pulsa **Guardar permisos**.

Después, por cada persona:

1. En **Identidad > Usuarios** pulsa **Nuevo usuario**, escribe sus datos y elige el rol «Cajero».
2. En la caja instalada abre **Más > Cajeros > Agregar cajero**, entra con tu cuenta de administrador, elige a la persona y pídele que escriba su PIN.

Para que alguien deje de usar una caja, pulsa **Quitar** en esa misma lista. Si lo desactivas en **Usuarios**, deja de entrar a todas las cajas en cuanto se conecten a internet. Sus ventas se conservan.

## Antes de comprar una terminal

- Elige un modelo que Runly pueda usar: **Point Smart 1 o 2** de Mercado Pago, o **Clip Ultra, Total 3, Stand 2 o PinPad**. Otros modelos cobran por su cuenta y anotas la autorización a mano.
- Cada caja necesita su propia terminal.
- Ten internet estable donde vayas a cobrar.
- Con Mercado Pago puedes ensayar sin terminal: conecta el Access Token de prueba y asigna la terminal de prueba a una caja.
- Con Clip, escribe a sdk@payclip.com antes de comprar y confirma que podrán activar la app PinPad en tu cuenta.

## Cobrar con una terminal Point

1. Enciende la terminal e inicia sesión en ella con tu cuenta de Mercado Pago.
2. En **Terminales de tarjeta** pulsa **Conectar cuenta** y sigue los pasos para pegar tu Access Token.
3. Elige la caja que cobra con esa terminal y reiníciala.

## Cobrar con una terminal Clip

1. Pide a Clip (sdk@payclip.com) que instale la app **PinPad** en tu terminal. Envía su número de serie. Funciona con Clip Ultra, Total 3, Stand 2 y PinPad.
2. En **Terminales de tarjeta** pulsa **Conectar cuenta** en Clip y pega tu clave.
3. Abre la app PinPad en la terminal, pulsa **Buscar** y elige la caja que cobra con ella.

Clip no tiene cobros simulados: cada cobro es real. Clip indica que presta terminales de prueba a los negocios que aprueba; pregúntalo en el mismo correo. Las devoluciones se hacen en tu cuenta o terminal Clip, y en Runly anotas su autorización.

## Con otras terminales

Cobra en tu terminal y registra el número de autorización. En todos los casos necesitas una forma de pago de tipo tarjeta.

## Eliminar una sucursal, una caja o una forma de pago

Pulsa el bote de basura de su renglón y elige:

- **En 7 días**: deja de usarse hoy y pasa a **Eliminadas**. Mientras no llegue su fecha puedes pulsar **Recuperar**.
- **Ahora mismo**: escribe su nombre para confirmar. No se puede deshacer.

Tus ventas, cortes y tickets anteriores se conservan siempre. Las existencias de una sucursal eliminada pasan a «Sin asignar» en Catálogo; si la recuperas, vuelve a asignarlas.

Si algo lo impide (una caja abierta, una cuenta sin cobrar, una computadora conectada), la ventana te dice qué resolver primero.

## Eliminar la empresa completa

Está al final de **Tu negocio** y solo lo ve quien administra la empresa. Queda en solo lectura y tienes 72 horas para arrepentirte; después se borran todos sus datos.
