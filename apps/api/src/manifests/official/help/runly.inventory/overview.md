---
title: Inventario
summary: Activos y equipo de la empresa (laptops, mobiliario, herramientas) y a quien se le asignó cada uno.
---
Runly Inventario lleva el control de los activos físicos de tu compañía: laptops, mobiliario, herramientas y cualquier equipo que necesites rastrear — que hay, en que estado, y quien lo tiene asignado.

- **Inventario**: la lista completa de activos, con nombre, número de activo, número de serie, estado y a quien está asignado.
- **Registro con IA**: da de alta un activo tomándole una foto — la IA ayuda a llenar los datos (requiere IA configurada en la instancia).
- **Bajas**: el registro de los activos que salieron del inventario, con su motivo y su acta firmada.
- **Multimedia**: las fotos y documentos de todos los activos en una sola vista.
- **Mapa**: donde están los activos que tienen geolocalización.
- **Áreas**: carpetas para organizar los activos y decidir quién ve cada una (incluye invitar proveedores).
- **Etiquetas y Escanear**: diseña e imprime etiquetas con QR y consulta un activo escaneando su código.
- **Asignaciones**: a que colaborador o área se le asignó cada activo, con su historial de asignaciones anteriores.
- **Catálogos**: tipos (con icono, color y campos personalizados), marcas, modelos y ubicaciones. Un modelo agrupa tipo, marca, nombre y año; al elegirlo en un activo se completan el tipo y la marca. Cada catálogo se puede importar desde una plantilla CSV o Excel.

Este módulo está conectado a MirAI, el asistente de IA del ERP: aparece como pestaña lateral en cualquier pantalla de Inventario. Puede responder con cifras exactas sobre tus equipos, dar de alta varios a la vez a partir de un archivo adjunto, y editar o eliminar un equipo conversando en vez de llenar un formulario (siempre te muestra una tarjeta de confirmación antes de guardar nada).

Ejemplos:

- Selecciona varios equipos en la lista y pregunta: "¿cuántos tienen la garantía vencida?"
- "¿cuántas laptops Dell hay, por modelo?"
- Adjunta una factura en PDF y pide "da de alta estos equipos" — te muestra una tarjeta con la propuesta antes de crear nada.
- Con un equipo abierto: "busca las especificaciones de este modelo en internet".

### Alcances y límites

- El registro con foto (IA) es opcional; sin IA configurada, das de alta un activo llenando el formulario a mano desde Inventario.
- Este módulo es para activos y equipo propios de la empresa, no para productos que vendes — eso lo maneja el módulo de Catálogo (con su propia pestaña de existencias).
- MirAI en este módulo requiere que la instancia tenga un motor de IA configurado (igual que el resto de MirAI); sin eso, el cuadro de MirAI muestra "no configurado". La búsqueda de especificaciones en internet necesita además un proveedor de búsqueda configurado.
