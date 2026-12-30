---
title: Identidad
summary: Usuarios del sistema, roles y permisos, y reportes de moderación del chat.
---
Runly Identidad administra quien puede entrar al sistema y qué puede hacer una vez adentro. Es un módulo **core**: siempre está instalado, porque es la base del control de acceso de toda la instancia.

- **Usuarios**: las cuentas que pueden iniciar sesión en esta instancia (nombre, correo, teléfono, avatar, estado activo/inactivo).
- **Roles**: conjuntos de permisos con nombre (ej. "Administrador", "Ventas"). Cada usuario tiene un rol por compañía a la que pertenece.
- **Reportes de chat**: mensajes reportados por otros usuarios para que un administrador los revise y decida si hay que actuar.

### Como funciona el control de acceso

- Un permiso es una acción concreta sobre un módulo (por ejemplo, "crear contactos" o "instalar módulos"). Los permisos no se asignan uno por uno a cada persona: se agrupan en roles, y a cada usuario se le asigna un rol.
- Cada módulo que instalas declara sus propios permisos en su manifiesto; Identidad los junta todos en un catálogo único que ves al armar un rol.
- Si a alguien le falta acceso a algo, la solución casi siempre es ajustar su rol (o el rol en si, si afecta a todo un equipo) en vez de tocar permisos individuales.

### Alcances y límites

- Un usuario puede pertenecer a varias compañías con un rol distinto en cada una (membresías) — el mismo usuario puede ser "Administrador" en una compañía y "Ventas" en otra.
- Crear/editar roles y asignar permisos requiere permisos de administración; un usuario normal solo ve y edita su propio perfil.
- Desactivar un usuario le impide iniciar sesión pero no borra su historial ni los registros que creó — la información que generó sigue intacta en los demás módulos.
