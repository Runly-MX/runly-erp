---
viewKey: /module-builder/condiciones
title: Constructor - Condiciones de visibilidad
summary: Muestra una pestaña, una sección o un campo solo cuando otro campo tiene cierto valor, por ejemplo la sección Fiscal solo si el Tipo es Empresa.
---
Las condiciones hacen que partes del formulario y del detalle aparezcan solo cuando aplican. Ejemplo: la sección **Datos fiscales** se muestra solo si **Tipo = Empresa**; la pestaña **Crédito** solo si **Con crédito = Si**.

### Como agregar una condición

En el **Diseño** de la entidad:

- **Pestaña o sección**: botón con el icono de ojo ("Mostrar solo si...").
- **Campo**: menú (···) del campo, opción **Mostrar solo si...**.

En el diálogo eliges:

1. **Campo** que controla la condición. Solo se pueden usar campos de **Selección** o **Si/No**, y no puede ser un campo que está dentro del mismo elemento que se oculta.
2. **Condición**: *es igual a*, *no es igual a*, *es uno de*, *tiene valor* o *está vacío* (para Si/No: *es Si* o *es No*).
3. **Valor** (o varios valores con *es uno de*).

Lo que tiene condición muestra una etiqueta como "Visible si Tipo = Empresa". **Quitar condición** la elimina.

### Como se comporta

- En el formulario, las partes aparecen y desaparecen al momento en que el usuario cambia el valor.
- En el detalle se evalúa con los datos guardados del registro.
- Un campo **requerido** que está oculto **no se exige**: solo es obligatorio mientras está visible. El servidor aplica exactamente la misma regla, así que no se puede saltar desde fuera de la pantalla.
- Ocultar un campo no borra su valor: si ya tenía un dato guardado, se conserva.
- Si la pestaña que estabas viendo se oculta, el formulario pasa a la primera pestaña visible.

### Probarlo

En la vista previa del **formulario** cambia el valor del campo de control y observa el efecto. En la del **detalle** usa la franja **Valores de prueba**.

### Límites

- Una sola condición por elemento (no se combinan con "y" / "o").
- Si la entidad tiene una sola pestaña, esa pestaña no puede tener condición.
