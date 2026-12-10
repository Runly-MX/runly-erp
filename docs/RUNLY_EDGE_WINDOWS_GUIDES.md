# Runly Edge para Windows: guías de instalación y operación (candidata 0.1.0-rc.1)

Estado: candidata de laboratorio. El instalador es el **instalador de laboratorio** (`mx.runly.edge.lab`, por usuario,
sin firma). No se distribuye ni se instala en sucursales hasta cerrar las condiciones de
`docs/RUNLY_EDGE_F03E_RELEASE_CANDIDATE.md`. Producción: NO APTO.

Los procedimientos de emergencia detallados siguen en `docs/RUNLY_EDGE_RUNBOOKS.md`; estas guías describen el producto
instalado.

## 1. Qué se instala

| Componente | Ubicación (instalador de laboratorio) |
|---|---|
| Programa: servicio, Edge, asistente, migraciones | `%LOCALAPPDATA%\Programs\Runly Edge Lab\app` |
| PostgreSQL 18.6 (binarios EDB, sin servicio de Windows propio) | `...\Runly Edge Lab\pgsql` |
| Node.js (runtime privado) | `...\Runly Edge Lab\runtime\node.exe` |
| Datos: base de datos, identidad, registros, configuración | `%LOCALAPPDATA%\Runly Edge Lab\data` (o `/DATA=`) |
| Accesos directos | Menú Inicio, carpeta "Runly Edge Lab": Iniciar, Administrar, Detener |

La base de datos es un clúster propio dentro de la carpeta de datos, escucha solo en `127.0.0.1`, usa contraseña
generada en la instalación (protegida con DPAPI de la cuenta que ejecuta el servicio) y nunca se expone a la red. Las
cajas hablan solo con la API del Edge (HTTPS con la CA propia del Edge).

Requisitos: Windows 10/11 x64, 4 GB de RAM (8 recomendados), 2 GB libres como mínimo en el disco de datos, puertos
libres (por omisión 8443 para cajas, 8640 de administración local, 55432 de PostgreSQL local). El asistente no
modifica el firewall: si Windows pregunta, permita el acceso en **redes privadas** únicamente.

## 2. Instalación

1. Ejecute `RunlyEdge-Lab-Setup-<versión>.exe`. Silencioso: `Setup.exe /S [/DATA=<carpeta de datos>] [/D=<carpeta del programa>]` (`/D` al final y sin comillas).
2. Abra "Iniciar Runly Edge" (en el instalador de laboratorio el servicio corre como proceso de su usuario; el modo servicio de Windows está pendiente, ver sección 9).
3. Abra "Administrar Runly Edge": el navegador entra al asistente con un enlace de un solo equipo (token local, cookie `HttpOnly`). Desde otro equipo la administración local no está disponible.
4. Siga el asistente (8 pasos): bienvenida, modo, custodia raíz, clave de recuperación, establecimiento o vinculación o restauración, respaldos, red, inicio.

Prepare antes una **unidad externa** (memoria USB) para la custodia raíz y la clave de recuperación. El asistente
rechaza guardarlas dentro de la carpeta de datos. Al terminar, retire la unidad y resguárdela.

## 3. Modo permanente (sin nube)

Pasos del asistente: "Permanente". Datos: empresa, sucursal, administrador (nombre, correo), moneda, impuesto, usuario
y contraseña (10 caracteres o más). El asistente aplica la cadena real de migraciones y crea empresa, sucursal, roles
de caja (cajero, supervisor, administrador), configuración y forma de pago en efectivo.

Si el asistente se interrumpe, al reabrirlo retoma: el establecimiento no se crea dos veces y la identidad solo se crea
una vez.

Después: en la administración del Edge cree operadores, cajas, productos, existencias (siempre por ajuste con motivo) y
una serie de folios por caja.

## 4. Modo híbrido (con instancia central)

1. En la instancia central: Edge, Registrar servidor para la sucursal. Anote el código de vinculación y la huella.
2. En el asistente: "Híbrido". Capture la dirección `https://` de la central, el certificado de la central si usa uno propio, el código, los identificadores de empresa, sucursal y de su perfil, y sus credenciales locales.
3. El Edge queda "Esperando la aprobación". Compare la huella que muestra el asistente con la de la central y apruebe en la central.

Un código mal escrito o ya usado se rechaza; genere otro en la central.

## 5. Vincular cajas

En la caja (Runly POS para Windows), asistente de vinculación: dirección `https://<IP del Edge>:8443`, huella del Edge
(Sistema o Establecimiento en la administración), usuario y contraseña del administrador, caja asignada, operadores y
PIN. La caja confía solo en la huella capturada. Las direcciones disponibles se ven en Sistema > Direcciones en la red.

## 6. Respaldos y restauración

- **Programación**: Protección > Respaldos (carpeta, cada cuántas horas, copias a conservar). El servicio toma un primer respaldo justo al terminar el asistente y después según la frecuencia.
- **Respaldar ahora** y **Verificar** desde Protección. Cada respaldo se cifra con la clave de recuperación (cuya parte privada está fuera del servidor), se firma por la identidad del Edge y se verifica antes de que la retención borre copias antiguas.
- Si la carpeta está en el mismo disco que los datos, la pantalla lo advierte: copie los respaldos fuera periódicamente.
- Fallas (sin espacio, carpeta no disponible) se muestran en Inicio y Protección y quedan en el diagnóstico.

**Restaurar en un equipo nuevo** (el anterior apagado o perdido): instale, abra el asistente, elija "Restaurar",
indique el archivo `.rbk`, la clave privada de recuperación y la custodia raíz. El Edge arranca en
`RECOVERY_REQUIRED`: las cajas renuevan, re-declaran folios con evidencia firmada y re-entregan lo posterior al respaldo.
En Protección se ve cada caja ("pendiente"/"informó"). Cierre la recuperación cuando todas informen; si una caja se
perdió, el cierre exige aceptarla explícitamente (queda auditado como posible pérdida).

## 7. Actualización

Ejecute el instalador de la versión nueva sobre la instalada. Antes de reemplazar un solo archivo, el instalador detiene
el servicio y escribe un **respaldo previo verificado** en `data\upgrade\backups`. Si ese respaldo no puede escribirse,
el instalador se detiene con error y la versión anterior queda intacta. Al iniciar, la versión nueva aplica sus
migraciones solo si existe ese respaldo previo; si una migración falla, el servicio queda **BLOQUEADO** (no atiende
cajas) y Sistema muestra el motivo. Recuperación de una actualización fallida: reinstale la versión anterior en otra
carpeta de datos y restaure el respaldo previo (sección 6).

## 8. Desinstalación y diagnóstico

- Desinstalar conserva los datos. `Uninstall.exe /S /PURGE` borra también la carpeta de datos (irreversible; respalde antes).
- Sistema > Exportar diagnóstico del equipo: versiones, estado, esquema, espacio y registros recientes, sin contraseñas, claves, token ni datos de ventas.
- Línea de comandos: `runly-edge.cmd status|preflight|diagnostics|stop --data <carpeta>`.

## 9. Pendiente antes de una distribución real

Instalador por máquina con servicio de Windows bajo una cuenta dedicada, firma de código, prueba en máquina virtual
limpia, prueba de DPAPI entre cuentas y en equipo nuevo, red y hardware físicos. Ver el informe de la candidata.
