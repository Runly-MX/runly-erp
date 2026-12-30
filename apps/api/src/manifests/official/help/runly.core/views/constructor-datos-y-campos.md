---
viewKey: /module-builder/datos-y-campos
title: Constructor - Datos y campos
summary: Como crear entidades y campos en el Constructor de módulos - tipos de campo, requeridos, opciones de selección, relaciones y archivos.
---
En la pestaña **Datos** del editor defines qué información guarda tu módulo.

### Entidades

Una entidad es un tipo de registro: Cliente, Pedido, Visita. Con **Añadir entidad** creas una nueva; luego le pones nombre en singular y plural. La opción **Eliminación suave** (recomendada) hace que "Desactivar" oculte el registro en lugar de borrarlo.

### Campos

Con **Crear campo** abres un panel donde eliges etiqueta y tipo. La clave interna se genera a partir de la etiqueta. Puedes cambiarla después desde **Editar campo**: el Constructor actualiza el diseño, las vistas y las demás referencias, y si el campo ya está publicado, al publicar se renombra la columna conservando sus datos (disponible después de la primera publicación del campo).

| Tipo | Para que sirve |
|---|---|
| Texto / Texto largo | Nombres, descripciones, notas |
| Número / Decimal | Cantidades enteras o importes |
| Si/No | Casillas de verdadero o falso |
| Selección única / múltiple | Listas de opciones fijas (estado, categoría) |
| Fecha / Fecha y hora | Vencimientos, citas |
| Correo / Teléfono | Datos de contacto con su formato |
| Relación | Liga el registro con otra entidad del módulo (un Pedido con su Cliente) |
| Archivo | Una foto o un documento concreto (foto del cliente, contrato firmado) |
| Color, Markdown, Texto enriquecido, JSON | Casos especiales |

- **Requerido**: el registro no se puede guardar sin este dato. Si el campo está dentro de algo que se oculta con una condición, solo se exige mientras está visible.
- **Opciones** (selección): cada opción tiene una etiqueta visible y un valor guardado. No repitas valores.

### Campos de relación

Al elegir **Relación** seleccionas la entidad relacionada y dos opciones más:

- **Campo a mostrar**: que dato del registro relacionado se ve en tablas, detalle y selector (por defecto, su primer campo de texto). Así se ve "Juan Perez" y no un código interno.
- **Al desactivar el registro relacionado**: que pasa si alguien desactiva el registro al que apunta. Ver el tema **Relaciones e integridad**.

### Campos de archivo

Al elegir **Archivo** configuras **Tipo de archivo** (Imagen, Documento o Cualquiera), **Permitir cámara** (solo imágenes) y **Tamaño máximo** (hasta 10 MB). Elige **Imagen** si será una foto: permite usar la cámara y mostrarla en el encabezado del detalle. Ver **Archivos, fotos y documentos**.

### Cambios después de publicar

Si un campo ya existe en la versión publicada, el panel te avisa: eliminarlo o cambiar su tipo es un **cambio destructivo** y bloquea la publicación para proteger los datos existentes. Agregar campos nuevos siempre es seguro.
