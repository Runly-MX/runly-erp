---
viewKey: /module-builder/automatizaciones
title: Constructor - Automatizaciones
summary: Hacer que tu módulo agende, notifique o registre información en otros módulos (Calendario, Contactos, Inventario, Proyectos, Libro de cuentas, Flota...) al guardar un registro o cuando algo pasa en otro módulo, sin programar.
---
Una **automatización** dice: "cuando pase esto, haz aquello en otro módulo". Por ejemplo:

- Al crear una orden de servicio, agendar la visita en el **Calendario**.
- Al cerrar la orden, **notificar** a quien la cerró.
- Cuando un vehículo de **Flota** entra a mantenimiento, crear el contacto del taller.

Tu módulo nunca modifica las tablas de otro módulo: la acción la hace el módulo dueño, con sus mismas reglas, permisos y bitácora.

### Crear una automatización

En el Constructor, pestaña **Automatizaciones**, usa **Nueva automatización** y completa:

1. **Cuando**: *Cuando se guarda un registro de este módulo* (eliges la entidad y si es al crear, al actualizar o ambos) o *Cuando pasa algo en otro módulo* (eliges el evento).
2. **Solo si** (opcional): una condición sobre un campo: *Es igual a* un valor, *Tiene valor* o *Cambio* (solo al actualizar).
3. **Que hacer**: la acción en el otro módulo, por ejemplo *Calendario - Crear eventos de calendario* o *Notificaciones - Enviar notificaciones*.
4. **Datos que se envían**: para cada dato de la acción eliges de dónde sale:
   - **Valor fijo**: lo escribes tu.
   - **Campo del registro** (o **Dato del evento**).
   - **Texto con campos**: texto con campos entre llaves dobles, por ejemplo `Visita {{folio}}`.
   - **Id del registro**.
   - **Usuario que guarda**: la persona que guardó el registro (útil como destinatario de una notificación).

Los datos marcados **Obligatorio** necesitan un origen. Con el interruptor **Activa** puedes pausar una automatización sin borrarla.

### Que pasa al guardar

- La automatización corre después de guardar. Si falla (por ejemplo, quien guarda no tiene permiso en el Calendario), **el registro se guarda de todos modos** y el error queda registrado.
- Usa los permisos de **la persona que guarda**.
- No se repite dos veces para el mismo registro al crearlo.

### Automatizaciones por eventos de otros módulos

Corren en segundo plano unos segundos después del cambio, sin una persona detrás. Por eso solo ofrecen acciones que no necesitan a alguien: notificaciones, contactos, artículos de inventario y actualizar tareas. Si fallan se reintentan solas y nunca duplican registros.

### Autorización al publicar

Arriba de la pestaña ves qué servicios usará el módulo. Al **Publicar**, si puedes administrar módulos quedan autorizados. Si no, el diálogo avisa que quedaron pendientes y un administrador los autoriza en **Módulos**, en el detalle del módulo.

Si quitas una automatización y publicas, se retira la autorización que ya no se usa; lo que ya se creó en otros módulos se conserva.

Límite: hasta 20 automatizaciones por módulo, una acción por automatización.
