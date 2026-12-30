---
viewKey: /module-builder
title: Constructor de módulos
summary: Crea tus propios módulos sin programar - define entidades y campos, diseña pantallas, vistas, menú y permisos, y publícalos en tu instancia.
---
El Constructor de módulos te permite crear un módulo completo de Runly sin escribir código: una "Agenda de citas", un "Registro de visitas", un "Control de equipos"... Tu defines qué datos guarda y cómo se ven; Runly genera las tablas, las pantallas, la API, los permisos y el menú.

### Como se trabaja

1. **Crear módulo**: desde esta pantalla, botón **Crear módulo**. Eliges cómo empezar: **Desde plantilla** (Visitas a clientes, Préstamo de herramientas, Mantenimiento de equipos, Solicitudes internas, Inventario ligero o Lista simple), **Con IA** (describes lo que necesitas y MirAI arma el borrador para que lo revises) o **En blanco**. Después pones nombre y clave (por ejemplo `custom.visitas`); la clave no se puede cambiar después.
2. **Editar el borrador**: el editor tiene ocho pestañas:
   - **General**: nombre, descripción, versión, icono, color y nombre corto para la app.
   - **Datos**: las **entidades** (las "tablas" del módulo, como Cliente o Pedido) y sus **campos**. Cada entidad tiene además un botón **Diseño** para organizar su formulario y su detalle.
   - **Vistas**: pantallas extra como Dashboard, Kanban, Tarjetas, Calendario, Línea de tiempo o Reporte.
   - **Navegación**: las entradas del menú lateral del módulo.
   - **Permisos**: los permisos que se generan (ver, crear, editar, desactivar por entidad).
   - **Enlaces**: páginas públicas para compartir una ficha o un formulario con personas sin cuenta.
   - **Conexiones**: mostrar y guardar datos de tu módulo dentro de las fichas de Inventario, Contactos, Recursos humanos o Proyectos.
   - **Automatizaciones**: al guardar un registro (o cuando algo pasa en otro módulo), agendar en el Calendario, notificar, crear contactos, registrar movimientos y más, sin programar.
3. **Preview**: muestra cómo se verán las pantallas con datos de ejemplo, sin instalar nada.
4. **Validar**: revisa el borrador y lista cualquier problema con la ruta exacta de dónde está.
5. **Publicar**: instala o actualiza el módulo en tu instancia.

Todo se guarda solo mientras editas (el indicador de abajo a la izquierda muestra "Guardando" o "Guardado"). Nada cambia en el módulo instalado hasta que publicas.

### Temas relacionados

- **Datos y campos**: tipos de campo, requeridos, opciones, relaciones y archivos.
- **Diseño de formulario y detalle**: pestañas, secciones, columnas, encabezado, indicadores.
- **Condiciones**: mostrar pestañas, secciones o campos solo en ciertos casos.
- **Relaciones e integridad**: que pasa al desactivar un registro que otros usan.
- **Archivos, fotos y documentos**: campos de archivo, cámara y documentos adjuntos.
- **Vistas adicionales** y **Publicar y actualizar** (incluye el **modo desarrollador** para agregar pantallas propias en React descargando el ZIP; botón **Modo desarrollador** arriba del editor).

### Alcances y límites

- Necesitas el permiso **Use Module Builder** (`core.modules.builder`); pídeselo a un administrador si no ves esta pantalla.
- Los módulos creados aquí conviven con los módulos oficiales; su clave no puede usar los prefijos reservados del sistema (como `runly.`).
- Las relaciones pueden apuntar a entidades de tu módulo o de módulos del sistema (Flotilla, Inventario, Contactos, RR. HH., Proyectos, Calendario, Cuentas, Archivos).
