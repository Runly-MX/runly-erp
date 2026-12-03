---
viewKey: /app/home
title: Bienvenida
summary: "Tu punto de partida en Runly: busca, escribe comandos, pregunta a MirAI y revisa lo importante."
---
El Inicio tiene tres vistas, que cambias con el selector de arriba (en el telefono, abajo): **Inicio**, **Mi espacio** y **Aplicaciones**. Runly recuerda la que usaste por ultima vez.

### Inicio

- **Barra de busqueda y comandos** ("Busca o ve a cualquier parte"): es la misma que abre Ctrl+K. Escribe y ves resultados de los modulos a los que tienes acceso (contactos, activos y numeros de serie, archivos, mensajes, cursos, vehiculos, registros de modulos propios...). La busqueda ignora acentos y mayusculas, y si no hay coincidencia exacta sugiere las mas cercanas.
- **Frases**: escribe lo que quieres hacer, como "mis mensajes", "ver calendario", "crear nota" o "buscar equipo cisco". Solo aparecen las acciones de los modulos que tienes instalados y autorizados, con el nombre del modulo. Nada se ejecuta mientras escribes: eliges la opcion.
- **Comandos con "/"**: `/nota`, `/tarea`, `/reunion`, `/activo`, `/chat`, `/archivo` y `/calendario`, con alias (por ejemplo `/junta`). Algunos modulos propios agregan los suyos.
- **Menciones con "@"**: `@Inventario cisco` busca solo en ese modulo; `@` seguido del nombre de una persona busca solo personas; `@MirAI` abre a MirAI.
- **Borradores**: una frase de varias palabras puede convertirse en una nota o en una tarea. Se abre el editor con el texto y no se guarda nada hasta que tu lo confirmas.
- **Lo importante ahora**: una pila corta de tarjetas con lo que requiere atencion (un evento que empieza pronto, aprobaciones pendientes, tareas vencidas o de hoy, mensajes sin leer, y contadores que un modulo propio haya pedido mostrar aqui). Cada tarjeta dice por que esta ahi. Se cambia de tarjeta deslizando o con las flechas, se abre al tocarla y se descarta con la X (vuelve si cambia). Si no hay nada pendiente, no se muestra.
- **Accesos rapidos**, recientes y favoritos.

### MirAI en la barra

El boton de MirAI (o escribir `@MirAI `) cambia la barra a modo MirAI. Entrar a ese modo no envia nada: la pregunta se envia solo cuando tu la mandas. La conversacion se queda en el Inicio, usa los mismos hilos que el panel lateral ("Abrir en el panel" continua el mismo hilo) y el boton **Detener** corta la respuesta en curso. Las respuestas pueden incluir tablas, que se desplazan de lado en el telefono, listas y referencias a registros que puedes abrir. Una respuesta de MirAI nunca ejecuta nada por si sola: las acciones son propuestas que confirmas en una tarjeta. Si cambias de empresa o cierras sesion, la respuesta en curso se detiene. MirAI necesita estar configurado en tu instancia; sin eso, el boton no aparece y todo lo demas sigue funcionando.

### Mi espacio y Aplicaciones

- **Mi espacio** es tu tablero de widgets. Usa **Personalizar** para agregar widgets de los modulos a los que tienes acceso (por ejemplo **Mis tareas**, conteos o listas de modulos propios), ordenarlos y cambiar su tamaño. El orden y el tamaño son solo tuyos, y el mismo tablero aparece en **Mi trabajo**.
- **Aplicaciones** muestra cada modulo instalado con su icono y descripcion; puedes marcar favoritos con la estrella.

### Otros

- **Ctrl+K** funciona en cualquier pantalla con el mismo motor, e incluye comandos como mostrar u ocultar el boton de MirAI y el chat flotante, cambiar el tema, pantalla completa o copiar el enlace de la pantalla.
- Si prefieres el diseno anterior, el menu de preferencias del Inicio permite volver al **Inicio clasico**.
- El icono de **ayuda** (arriba a la derecha) muestra la ayuda de donde estas y te deja preguntar algo en tus propias palabras, con IA si esta configurada o con busqueda por palabra clave si no.
- **Modulos** (dentro de Runly Core, menu lateral) es donde instalas, habilitas o deshabilitas modulos, y **Configuracion** donde ajustas los datos generales de tu instancia.
