---
viewKey: /app/home
title: Bienvenida
summary: "Tu punto de partida en Runly: busca, escribe comandos, pregunta a MirAI y revisa lo importante."
---
El Inicio tiene tres vistas, que cambias con el selector de arriba (en el teléfono, abajo): **Inicio**, **Mi espacio** y **Aplicaciones**. Runly recuerda la que usaste por última vez.

### Inicio

- **Barra de búsqueda y comandos** ("Busca o ve a cualquier parte"): es la misma que abre Ctrl+K. Escribe y ves resultados de los módulos a los que tienes acceso (contactos, activos y números de serie, archivos, mensajes, cursos, vehículos, registros de módulos propios...). La búsqueda ignora acentos y mayúsculas, y si no hay coincidencia exacta sugiere las más cercanas.
- **Frases**: escribe lo que quieres hacer, como "mis mensajes", "ver calendario", "crear nota" o "buscar equipo cisco". Solo aparecen las acciones de los módulos que tienes instalados y autorizados, con el nombre del módulo. Nada se ejecuta mientras escribes: eliges la opción.
- **Comandos con "/"**: `/nota`, `/tarea`, `/reunion`, `/activo`, `/chat`, `/archivo` y `/calendario`, con alias (por ejemplo `/junta`). Algunos módulos propios agregan los suyos.
- **Menciones con "@"**: `@Inventario cisco` busca solo en ese módulo; `@` seguido del nombre de una persona busca solo personas; `@MirAI` abre a MirAI.
- **Borradores**: una frase de varias palabras puede convertirse en una nota o en una tarea. Se abre el editor con el texto y no se guarda nada hasta que tú lo confirmas.
- **Lo importante ahora**: una pila corta de tarjetas con lo que requiere atención (un evento que empieza pronto, aprobaciones pendientes, tareas vencidas o de hoy, mensajes sin leer, y contadores que un módulo propio haya pedido mostrar aquí). Cada tarjeta dice por qué está ahí. Se cambia de tarjeta deslizando o con las flechas, se abre al tocarla y se descarta con la X (vuelve si cambia). Si no hay nada pendiente, no se muestra.
- **Accesos rápidos**, recientes y favoritos.

### MirAI en la barra

El botón de MirAI (o escribir `@MirAI `) cambia la barra a modo MirAI. Entrar a ese modo no envía nada: la pregunta se envía solo cuando tú la mandas. La conversación se queda en el Inicio, usa los mismos hilos que el panel lateral ("Abrir en el panel" continua el mismo hilo) y el botón **Detener** corta la respuesta en curso. Las respuestas pueden incluir tablas, que se desplazan de lado en el teléfono, listas y referencias a registros que puedes abrir. Una respuesta de MirAI nunca ejecuta nada por si sola: las acciones son propuestas que confirmas en una tarjeta. Si cambias de empresa o cierras sesión, la respuesta en curso se detiene. MirAI necesita estar configurado en tu instancia; sin eso, el botón no aparece y todo lo demás sigue funcionando.

### Mi espacio y Aplicaciones

- **Mi espacio** es tu tablero de widgets. Usa **Personalizar** para agregar widgets de los módulos a los que tienes acceso (por ejemplo **Mis tareas**, conteos o listas de módulos propios), ordenarlos y cambiar su tamaño. El orden y el tamaño son solo tuyos, y el mismo tablero aparece en **Mi trabajo**.
- **Aplicaciones** muestra cada módulo instalado con su icono y descripción; puedes marcar favoritos con la estrella.

### Otros

- **Ctrl+K** funciona en cualquier pantalla con el mismo motor, e incluye comandos como mostrar u ocultar el botón de MirAI y el chat flotante, cambiar el tema, pantalla completa o copiar el enlace de la pantalla.
- Si prefieres el diseño anterior, el menú de preferencias del Inicio permite volver al **Inicio clásico**.
- El icono de **ayuda** (arriba a la derecha) muestra la ayuda de donde estás y te deja preguntar algo en tus propias palabras, con IA si está configurada o con búsqueda por palabra clave si no.
- **Módulos** (dentro de Runly Core, menú lateral) es donde instalas, habilitas o deshabilitas módulos, y **Configuración** donde ajustas los datos generales de tu instancia.
