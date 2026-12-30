---
viewKey: /desactivados
title: Desactivados
summary: "Donde ver, reactivar o eliminar definitivamente los registros desactivados de cada módulo."
---
Cuando desactivas un registro (un artículo, un contacto, un colaborador o un registro de un módulo propio) deja de mostrarse en las listas, pero sus datos se conservan.

Cada módulo que lo admite muestra en su menú la sección **Desactivados**:

- Elige el tipo de registro (si el módulo tiene varios) y busca por nombre.
- **Reactivar** lo devuelve a su lista con todos sus datos. Requiere el mismo permiso que desactivarlo.
- **Eliminar** lo borra para siempre, después de dos confirmaciones. Requiere además el permiso *Eliminar definitivamente registros desactivados* (los administradores lo tienen).

Antes de eliminar, Runly te muestra qué otros registros lo usan:

- **Se eliminarán también**: registros que dependen totalmente de el (por ejemplo, las páginas de un Board).
- **Quedarán sin este dato**: registros que lo mencionan en un campo opcional; se conservan con ese campo vacío (**Desvincular y eliminar**).
- **No se puede eliminar**: registros que lo necesitan (un campo obligatorio o una conexión con *Impedir la eliminación*). Reactívalo o elimina primero lo que lo usa.

### Eliminación automática

Arriba de la lista eliges **Eliminar automáticamente después de** 30, 60, 90 o 180 días, o **Nunca** (por defecto, 90 días; aplica a toda la empresa). Lo que lleve más tiempo desactivado se elimina solo: si otros registros lo usan en un campo opcional, se desvincula; si lo necesitan, se conserva y queda anotado en la bitácora. Los archivos no se eliminan automáticamente. El conteo empezó cuando se activó esta función, así que nada desactivado antes se borra sin haber estado ese tiempo en Desactivados.

Lo admiten Inventario (artículos), Contactos, Recursos humanos (colaboradores), Calendario (eventos), Flota (vehículos y conductores), Documentos (plantillas y documentos generados), Canvas (al eliminar un tablero se archiva y aquí se restaura o se elimina para siempre), Archivos y todos los módulos creados con el Constructor o subidos como ZIP. En Archivos, eliminar definitivamente también borra el archivo guardado; los documentos de Office conservan su historial y no se pueden eliminar desde aquí. En Canvas, eliminar un Board lo manda a Desactivados (con sus páginas y elementos). Compras no tiene desactivados: las compras se cancelan.
