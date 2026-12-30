---
viewKey: /module-builder/enlaces
title: Constructor - Enlaces y páginas públicas
summary: Compartir una ficha o un formulario por enlace con personas sin cuenta, que campos se exponen, vigencia, límite de usos y revocación.
---
Una **página pública** permite que alguien sin cuenta en Runly abra un enlace para ver un registro o llenar un formulario. Por ejemplo: un cliente consulta el estado de su pedido o un empleado responde una encuesta.

### Crear una página pública

En el Constructor, pestaña **Enlaces**, usa **Nueva página pública** y elige:

- **Ficha pública (solo lectura)**: muestra los campos que marques de un registro.
- **Formulario público**: cada envío crea un registro nuevo. Opcionalmente queda **ligado** al registro compartido; por ejemplo, cada Respuesta queda ligada a su Encuesta. Para ligarlos, la entidad del formulario necesita una relación hacia la entidad compartida.

### Que se expone

Solo los campos que marques. Nunca se muestra "todo" por defecto.

- No se pueden mostrar campos de **Archivo** ni de datos técnicos.
- Las relaciones se muestran solo con su nombre.
- En el formulario se pueden llenar textos, números, fechas, opciones, correo y teléfono. Todos los campos obligatorios de la entidad del formulario deben estar marcados.

### Compartir el enlace

Después de **Publicar**, abre el detalle de un registro y usa **Compartir**. Ahí puedes:

- Crear un enlace con **vigencia** y **máximo de usos** (ambos opcionales).
- Copiarlo o mostrar su **código QR**.
- Ver cuántas veces se ha usado.
- **Revocarlo**: el enlace deja de funcionar de inmediato.

Para compartir se necesita el permiso de editar la entidad compartida.

### Seguridad

- Cada enlace es una clave larga imposible de adivinar.
- Runly limita cuántas solicitudes puede hacer una misma persona y descarta envíos automáticos (bots).
- La página muestra el nombre y logo de tu empresa.
- Si desinstalas el módulo, todos sus enlaces se revocan.

### Problemas frecuentes

- **"Enlace no disponible"**: el enlace venció, fue revocado, ya no tiene usos o el módulo está desactivado.
- **No aparece el botón Compartir**: publica el módulo después de agregar la página pública y revisa que tengas permiso de editar la entidad.
- **Quitar una página pública** hace que los enlaces que ya compartiste dejen de funcionar al publicar.
