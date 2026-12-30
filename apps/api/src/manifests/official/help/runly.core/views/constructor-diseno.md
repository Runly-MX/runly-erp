---
viewKey: /module-builder/diseno
title: Constructor - Diseño de formulario y detalle
summary: Organiza el formulario y la ficha de detalle de una entidad en pestañas y secciones, con columnas, encabezado con foto, indicadores y vista previa en vivo.
---
Cada entidad tiene un botón **Diseño** (en la pestaña Datos, junto a "Crear campo"). Ahí decides cómo se ve el **formulario** (crear y editar) y el **detalle** (la ficha de solo lectura) de esa entidad. Si nunca abres el Diseño, Runly usa un diseño automático con todos los campos en una sola sección.

### Pestaña, sección y campo

- **Pestaña**: divide la pantalla en páginas ("General", "Facturación", "Documentos"). Con una sola pestaña no se muestra barra de pestañas.
- **Sección**: agrupa campos bajo un título ("Datos de contacto") y define en cuántas **columnas** se acomodan (1, 2 o 3).
- **Campo**: un dato del registro. Se reordena arrastrándolo y se mueve a otra sección con su menú (···).

Los campos que no coloques aparecen en el recuadro **Campos sin colocar** y, si los dejas así, se muestran al final en una sección "Otros datos". Ningún campo se pierde.

### Que puedes agregar a una pestaña

Con el botón **Agregar a "..."**:

- **Sección de campos**: un grupo de campos con título.
- **Documentos adjuntos**: una lista para adjuntar varios archivos sueltos al registro (solo una por entidad). Puedes ponerla dentro del formulario o en la columna lateral.
- **Registros relacionados**: en el detalle, la lista de registros de otra entidad que apuntan a este (por ejemplo, los Pedidos de un Cliente). No aparece en el formulario.

### Encabezado del detalle y apertura

En el panel plegable **Encabezado del detalle y apertura**:

- **Modo**: Automático (página completa si el formulario es grande), **Página completa** o **Ventana lateral (modal)**.
- **Encabezado**: título, subtítulo, estado (un campo de selección que se muestra como etiqueta) y **foto**. La foto debe ser un campo de Archivo de tipo Imagen; si eliges uno que acepta cualquier archivo, aparece un botón para convertirlo.
- **Indicadores (KPIs)**: hasta 4 cifras destacadas (números, fechas o selecciones).
- **Detalle en dos columnas**: los documentos adjuntos pasan a una columna lateral.

### Formulario y detalle con diseños distintos

Arriba del editor eliges **Formulario** o **Detalle**. Por defecto el detalle usa las mismas pestañas y secciones que el formulario. Si activas **Detalle con diseño propio**, se copia el diseño actual del formulario como punto de partida y a partir de ahí lo organizas por separado.

### Vista previa en vivo

A la derecha del editor (o en la pestaña "Vista previa" en pantallas chicas) ves el formulario o el detalle reales con datos de ejemplo. Se actualiza al instante con cada cambio. Los cambios se aplican al guardar con **Guardar diseño**; **Usar diseño automático** descarta el diseño personalizado.
