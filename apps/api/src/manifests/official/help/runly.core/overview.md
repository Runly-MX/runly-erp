---
title: Runly Core
summary: "El núcleo del sistema: administra los módulos instalados, la configuración general de la instancia y la bitácora de auditoría."
---
Runly Core es el módulo base de todo el ERP: no vende, no factura ni administra empleados, pero es lo que hace que los demás módulos se puedan instalar, conectar entre si y funcionar de forma ordenada. Siempre está instalado y no se puede desinstalar ni deshabilitar.

Desde aquí se administra:

- **Módulos**: ver el catálogo completo de módulos disponibles para tu instancia, instalarlos, habilitarlos o deshabilitarlos temporalmente, y desinstalarlos cuando ya no los necesitas (con la opción de conservar o purgar sus datos).
- **Configuración**: ajustes generales de la instancia que aplican a todas las compañías que operan sobre ella (nombre de la empresa por defecto, zona horaria, preferencias de la plataforma).
- **Constructor de módulos**: crear tus propios módulos sin programar (entidades, campos, pantallas con pestañas y secciones, condiciones, relaciones, archivos, vistas, conexiones y automatizaciones con otros módulos) y publicarlos en la instancia.
- **Bitácora de auditoría**: un registro de quién hizo qué y cuando, en cualquier parte del sistema — útil para investigar un cambio inesperado o confirmar que una acción se realizo correctamente.
- **Pantalla de inicio**: el punto de partida al entrar a Runly, con accesos directos a los módulos instalados y a la ayuda contextual.

### Como se conecta con el resto del sistema

- Cada módulo que instalas (Contactos, RRHH, POS, etc.) declara sus propios permisos y su navegación; Runly Core es quien lee esa declaración y arma el menú lateral y el catálogo de permisos que usa el módulo de Identidad para armar roles.
- Si un módulo deja de funcionar como esperas después de una actualización, la pantalla de Módulos es el primer lugar donde revisar su estado (instalado, deshabilitado o con error).

### Alcances y límites

- Runly Core no gestiona datos de negocio (eso lo hacen los demás módulos) — solo administra el sistema en si: que módulos existen, su configuración global y quién hizo qué.
- Instalar, deshabilitar o desinstalar un módulo requiere un permiso específico de plataforma; pídele a un administrador que te lo asigne si no ves la opción.
- Los módulos marcados como **core** (como este, Identidad, Archivos, Empresa, Contactos y RRHH) siempre están instalados y no se pueden desinstalar — son la base mínima para operar una instancia de Runly.
