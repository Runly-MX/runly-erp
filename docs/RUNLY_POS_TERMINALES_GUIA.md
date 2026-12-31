# Terminales de tarjeta para Runly POS: qué pedir y qué hacer al recibirlas

Revisado: 2026-12-30. Confirma precios y comisiones en la tienda oficial antes de pagar.

## Cuál pedir

| | Mercado Pago Point Smart 2 | Clip Total 3 o Clip Ultra |
|---|---|---|
| Trámite previo | Ninguno | Clip instala la app PinPad a distancia, por correo |
| Ensayar sin terminal | Sí, con el Access Token de prueba | No |
| Devoluciones | Desde Runly | Desde tu cuenta o terminal Clip; anotas la autorización en Runly |

Empieza con una Point Smart 2. No compres Point Mini, Point Air ni Point Smart Flex: la
documentación de Mercado Pago solo confirma la conexión con Point Smart 1 y 2.
Cada caja necesita su propia terminal. Para probar basta una.

## Antes de que llegue

### Mercado Pago
1. Crea la cuenta que recibirá el dinero del negocio y completa la verificación de identidad.
2. Compra la terminal con esa misma cuenta.
3. En [Tus integraciones](https://www.mercadopago.com.mx/developers/panel/app) crea una aplicación para pagos presenciales con Point.
4. Copia el Access Token **de prueba** y pégalo en Runly: Punto de venta > Administración > Terminales de tarjeta > Conectar cuenta.
5. Asigna la terminal de prueba a una caja que no uses con clientes y ensaya un cobro aprobado (**Simular aprobado**), uno rechazado
   (**Simular rechazado**) y una devolución. No se
   mueve dinero, pero las ventas de ensayo sí quedan en tus reportes.

### Clip
1. Crea la cuenta en clip.mx y verifica tu identidad.
2. Envía el **correo 1**, antes de comprar.
3. Crea tu clave en el [panel de desarrolladores](https://dashboard.developer.clip.mx/credentials). Guárdala; nadie más debe verla.

## Cuando llegue

### Mercado Pago
1. Enciende la terminal, conéctala a internet e inicia sesión con la misma cuenta.
2. En Runly desconecta la cuenta de prueba y conecta el Access Token **de producción**.
3. Pulsa **Buscar**, elige la caja y reinicia la terminal.

### Clip
1. Envía el **correo 2** con el número de serie y espera a que confirmen la instalación.
2. Abre la app PinPad en la terminal. Clip pide Wi-Fi estable de al menos 10 Mb/s.
3. En Runly conecta tu clave, pulsa **Buscar** y elige la caja.

### Primera prueba, con cualquiera de las dos
1. Cobra un importe pequeño con tu propia tarjeta. Revisa el importe en la terminal antes de acercarla.
2. Confirma que la venta se cierra sola y que el cobro aparece en tu cuenta.
3. Cancela un cobro desde la caja antes de acercar la tarjeta.
4. Devuelve el primer cobro. En Mercado Pago, desde Runly; en Clip, desde tu cuenta, y anota la autorización.
5. Abre Conciliación: no debe quedar ningún cobro pendiente.

Si un cobro queda en duda, no lo repitas: revisa primero tu cuenta y Conciliación.

## Correos para Clip (sdk@payclip.com)

### Correo 1: antes de comprar

Asunto: Activación de PinPad para integrar un punto de venta

> Hola:
>
> Quiero cobrar con una terminal Clip conectada a mi punto de venta, Runly POS, mediante la API de PinPad.
>
> Antes de comprar, les pido confirmar:
>
> 1. ¿Pueden activar la app PinPad en mi cuenta? ¿Qué requisitos debo cumplir y cuánto tarda?
> 2. ¿Qué modelo recomiendan para un mostrador: Clip Total 3, Clip Ultra, Clip Stand 2 o Clip PinPad?
> 3. Su documentación menciona terminales de prueba sin costo para comercios aprobados. ¿Cómo solicito una?
> 4. ¿La integración tiene algún costo o cambia la comisión por cobro?
> 5. ¿Se puede devolver un cobro de PinPad mediante la API, o solo desde la cuenta o la terminal?
>
> Negocio: [nombre del negocio]
> Correo de la cuenta Clip: [correo]
> Teléfono: [teléfono]
>
> Gracias.
> [Tu nombre]

### Correo 2: cuando tengas la terminal

Asunto: Instalar PinPad en mi terminal, serie [número de serie]

> Hola:
>
> Les pido instalar la app PinPad en mi terminal para conectarla con mi punto de venta.
>
> Modelo: [modelo]
> Número de serie: [número de serie]
> Correo de la cuenta Clip: [correo]
> Negocio: [nombre del negocio]
>
> Mi identidad ya está verificada y la terminal está encendida y conectada a internet. ¿Me avisan cuando quede instalada o si falta algo?
>
> Gracias.
> [Tu nombre]

Nunca envíes la clave de API, contraseñas ni datos de tarjetas por correo.

## Fuentes
- [Mercado Pago Point para desarrolladores](https://www.mercadopago.com.mx/developers/es/docs/mp-point/landing)
- [Clip PinPad](https://developer.clip.mx/guides/pinpad-api)
