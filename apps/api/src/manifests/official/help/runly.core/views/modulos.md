---
viewKey: /modules
title: Módulos
summary: Instala, habilita, deshabilita o desinstala los módulos disponibles en esta instancia.
---
En esta pantalla ves el catálogo completo de módulos disponibles para tu instancia de Runly, con su versión, categoría y estado actual (instalado, deshabilitado o disponible para instalar).

- Los módulos **core** (como Runly Core, Identidad, Archivos, Empresa, Contactos y RRHH) siempre están instalados y no se pueden desinstalar.
- Los módulos **opcionales** se pueden instalar, deshabilitar temporalmente o desinstalar desde la tarjeta de cada uno.
- Si un módulo depende de otro (por ejemplo, POS depende de Catálogo), Runly te avisa y no te deja instalarlo hasta resolver la dependencia.
- Al desinstalar puedes elegir conservar los datos o purgarlos por completo, con una confirmación explícita antes de borrar cualquier cosa.
- Deshabilitar un módulo no borra sus datos: solo lo oculta de la navegación y le impide seguir funcionando hasta que lo vuelvas a habilitar.
- **Subir módulo** recibe un ZIP y primero lo revisa: valida el paquete, muestra qué cambiará en la estructura de datos (te pide un valor cuando un cambio lo necesita y guarda un respaldo antes de aplicar), avisa si no subiste la versión y muestra una vista previa de las pantallas React del módulo. Solo se aplica cuando confirmas.
- La pestaña **Disponibles** muestra los módulos oficiales de Runly. **Instalar** o **Actualizar** te muestra qué datos de otros módulos podrá usar el módulo y qué avisos recibirá; autorizas solo lo que quieras. Runly verifica que el paquete sea autentico antes de instalarlo.
- **Sincronizar** vuelve a leer el manifiesto de un módulo (útil después de una actualización) sin perder los datos que ya tenía guardados.
