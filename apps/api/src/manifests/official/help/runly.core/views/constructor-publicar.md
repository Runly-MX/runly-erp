---
viewKey: /module-builder/publicar
title: Constructor - Validar, publicar y actualizar
summary: Como validar un borrador, publicarlo en la instancia y actualizar un módulo ya publicado sin perder datos.
---
### Validar

El botón **Validar** revisa el borrador completo y lista los problemas encontrados, cada uno con la ubicación exacta (entidad, campo, pestaña o sección). Ejemplos: una condición que usa un campo de texto, una foto de encabezado que no es de tipo Imagen, una relación "Dejar vacío" en un campo requerido. Mientras haya errores no se puede publicar; los avisos (como "campos sin colocar") no bloquean.

### Publicar

**Publicar** muestra un resumen del impacto (entidades, campos, vistas y permisos) y luego:

1. Crea o actualiza las tablas del módulo.
2. Genera las pantallas, la API y los permisos.
3. Instala el módulo o lo actualiza a la nueva versión, y aparece en el menú.

Después de publicar, asigna los permisos del módulo a los roles que lo usarán desde el módulo de **Identidad**.

### Versiones

Cada publicación lleva una versión `mayor.menor.correccion` (por ejemplo 1.3.0). No tienes que calcularla: al publicar cambios, el diálogo compara el borrador con lo publicado y te recomienda una de tres opciones, explicando por que:

- **Corrección** (1.2.0 a 1.2.1): cambiaste textos, diseño, condiciones u opciones.
- **Mejora** (1.2.0 a 1.3.0): agregaste entidades, campos o vistas.
- **Cambio mayor** (1.2.0 a 2.0.0): quitaste algo o cambiaste el tipo de un campo.

Puedes elegir otra opción; la versión elegida se guarda sola al publicar. Si escribiste una versión a mano en la pestaña General, también aparece como opción.

### Actualizar un módulo publicado

Sigue editando el mismo proyecto y vuelve a publicar. Son **seguros** (no afectan datos): agregar entidades, campos, vistas, cambiar el diseño, condiciones, etiquetas y reglas de relaciones.

Son **destructivos** y bloquean la publicación: eliminar un campo o una entidad que ya tienen datos, o cambiar el tipo de un campo publicado. Si la publicación se bloquea, el módulo instalado y tu borrador quedan intactos; el aviso indica qué cambio revertir.

### Modo desarrollador: pantallas propias en React

Si necesitas algo que el Constructor no hace (una pantalla a la medida, una gráfica especial), trabaja el módulo como código. En el editor, botón **Modo desarrollador** (arriba, junto a "Volver"); también está en la pestaña General y en el menú (···). Ahí se explica el flujo y puedes descargar el paquete:

1. **Descarga el ZIP**. Incluye **GUIA_DESARROLLO_RUNLY.md**: como crear una pantalla React paso a paso, que librerías puedes usar (con su versión exacta), como llamar a la API de tu módulo y las reglas de diseño de Runly.
2. **Programa en tu editor** (VS Code u otro) siguiendo la guía. No hace falta publicar antes.
3. **Súbelo** con **Subir actualización** (en el editor) o en **Módulos > Subir módulo** (permiso `core.modules.upload`). Antes de aplicar, Runly lo **revisa**: valida el paquete, lista los cambios en la estructura de datos (y bloquea los que perderían datos) y muestra una **vista previa de tus pantallas React** con tus datos reales. Nada se aplica hasta que confirmas con **Aplicar actualización**. Si el módulo ya estaba instalado se actualiza al momento; si es la primera vez, después dale **Instalar** en su tarjeta del catálogo. Repite 2 y 3 las veces que quieras.

**Pantallas React sin salir del modo visual.** Si tu ZIP solo **agrega** pantallas (archivos en `components/`, vistas `*.custom.js` y sus entradas de menú), el Constructor las guarda en el proyecto y las incluye en cada publicación; sigues editando todo lo demás visualmente. Aparecen en la pestaña **Vistas**, sección **Pantallas propias (código)**, donde también puedes quitarlas.

**Modo desarrollador.** Si el ZIP cambia otros archivos (por ejemplo `api/`, los modelos o archivos que genera el Constructor), el proyecto pasa solo a modo desarrollador: el Constructor deja de editarlo y publicarlo para no borrar tu código. La revisión te avisa antes de aplicar. También puedes cambiarlo a mano: en el diálogo **Modo desarrollador**, arriba en **Modo de edición**, usa **Cambiar a modo desarrollador** en la tarjeta Desarrollador. El módulo necesita al menos una entidad.

**Volver al modo visual.** En el mismo diálogo, la tarjeta **Visual** muestra **Volver al modo visual**. Conserva tus pantallas React. Si hay otros cambios de código que se perderían en la siguiente publicación, te los lista y te deja **Descargar respaldo** del paquete instalado antes de confirmar.

### Errores frecuentes

- **"No tienes permiso para usar el Module Builder"**: falta el permiso `core.modules.builder`.
- **Publicación bloqueada por cambios destructivos**: revierte el cambio indicado o crea un campo nuevo en lugar de cambiar el tipo del existente.
- **Diferencia entre el esquema instalado y el esperado**: alguien modificó las tablas fuera del Constructor; contacta a un administrador.
