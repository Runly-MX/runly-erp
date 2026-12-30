---
viewKey: /module-builder/relaciones
title: Constructor - Relaciones e integridad
summary: Como protege Runly las relaciones entre entidades de tu módulo - registros válidos al guardar y que pasa al desactivar un registro que otros usan (Bloquear, Dejar vacío, Desactivar también).
---
Un campo de **Relación** liga un registro con otro de la misma aplicación: el Pedido con su Cliente, la Visita con su Sucursal. Runly cuida que esas ligas siempre sean validas.

### Al guardar

Al crear o editar un registro, el servidor revisa que el registro relacionado **exista, esté activo y pertenezca a la misma empresa**. Si no, no guarda y avisa: *El registro seleccionado en "Cliente" no existe o está inactivo.* Elige otro registro o reactiva el original.

### Al desactivar un registro que otros usan

Cada campo de relación define qué pasa cuando alguien desactiva el registro al que apunta. Se configura en el campo, opción **Al desactivar el registro relacionado**:

| Opción | Que hace | Cuando usarla |
|---|---|---|
| **Bloquear** (por defecto) | No deja desactivar y muestra cuántos registros lo usan: *No se puede desactivar: 3 Pedidos lo usan.* | Cuando el registro relacionado es indispensable (un Pedido siempre necesita su Cliente). |
| **Dejar vacío** | Desactiva el registro y limpia la relación en los que lo usaban. | Cuando la relación es opcional (una Etiqueta que puede quedarse sin Cliente). No disponible si el campo es requerido. |
| **Desactivar también** | Desactiva en cascada los registros que lo usaban; cada uno aplica a su vez sus propias reglas. | Cuando los registros no tienen sentido sin el principal (las Notas de un Cliente). |

Todo ocurre en una sola operación: si algo falla (por ejemplo, una regla "Bloquear" en un registro hijo), **no se desactiva nada**.

### Que hacer si no puedes desactivar

El mensaje dice cuántos registros lo usan. Puedes reasignarlos a otro registro, desactivarlos primero, o pedir a quien administra el módulo que cambie la regla a "Dejar vacío" o "Desactivar también".

### Mostrar el nombre y listas relacionadas

- **Campo a mostrar**: tablas, detalle y selectores muestran ese dato del registro relacionado (por ejemplo, el nombre del cliente).
- **Registros relacionados**: en el Diseño de la entidad principal puedes agregar una sección que liste, en su detalle, los registros que apuntan a ella (los Pedidos del Cliente), cada uno con enlace a su propia ficha.

### Relaciones con otros módulos del sistema

Un campo de relación también puede apuntar a registros de **otros módulos**: Contacto, Colaborador (RR. HH.), Vehículo (Flotilla), Artículo de inventario, Proyecto, Tarea, Evento de calendario, Cuenta y Archivo. En el campo, **Relacionar con** muestra primero las entidades de tu módulo y después las de otros módulos (por ejemplo "Flotilla · Vehículo"); las de módulos no instalados aparecen deshabilitadas.

- El formulario busca en ese módulo (por placa, nombre, etc.) y la tabla y el detalle muestran el registro con su detalle (por ejemplo "ABC-123 · Nissan NP300") y un **enlace** a su ficha original.
- Al guardar, Runly valida que el registro exista, esté activo y sea de tu empresa, con las mismas reglas de ese módulo.
- Quien use tu módulo necesita permiso para ver esos registros (por ejemplo, ver vehículos). Si no lo tiene o el registro se desactivo, se muestra "No disponible".
- Tu módulo pasa a depender de ese módulo, para que no se pueda desinstalar mientras lo uses.
- Las reglas "Bloquear / Dejar vacío / Desactivar también" solo aplican a relaciones dentro de tu módulo: los registros de otros módulos los administra su propio módulo.

### Límites

- Por ahora tus registros no aparecen dentro de las fichas de los otros módulos (por ejemplo, dentro del vehículo); se ven desde tu módulo.
- El Constructor no permite reglas "Desactivar también" que formen un ciclo (A desactiva a B y B desactiva a A).
- Reactivar un registro no reactiva en cascada a los que se desactivaron con el.
