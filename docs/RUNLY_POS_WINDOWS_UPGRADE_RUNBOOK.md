# Runly POS Windows: procedimiento de actualización, recuperación y retiro de datos

Para el operador que actualiza una instancia de Runly con cajas Runly POS en uso. Todas las direcciones son ejemplos. Nada de este procedimiento se ejecutó en staging ni en producción: está verificado en stacks desechables (`scripts/verify-pos-migrations-upgrade.mjs`, `scripts/verify-pos-compat-erp.mjs`) y en el laboratorio de instalación (`apps/local-runtime/scripts/install-lab.mjs`).

## 1. Orden general

1. Actualizar **la instancia primero** (API y base de datos).
2. Comprobar la compatibilidad.
3. Después actualizar las cajas, una por una.

Una caja nueva contra una instancia vieja recibe `SCHEMA_INCOMPATIBLE` (503) y conserva sus operaciones (verificado). Una caja anterior contra una instancia nueva debe seguir funcionando mientras la instancia acepte sus protocolos (lista en `GET /pos-compat`). Es diseño, no prueba: todavía no existe una versión anterior publicada de Runly POS con la cual probarlo.

## 2. Actualizar la instancia

1. **Respaldo** completo de la base de datos antes de empezar. Es el plan de vuelta atrás: las migraciones no tienen bajada automática.
2. Aplicar las migraciones **desde la imagen publicada** (Linux), nunca desde una copia del repositorio en Windows: con `core.autocrlf` algunas migraciones quedan con fin de línea CRLF y las funciones SQL guardarían retornos de carro distintos a los de una instalación limpia.
3. `prisma migrate deploy` aplica todo lo pendiente. Desde `commerce-pilot-candidate` son 87 migraciones; las del POS offline son:
   - `20270126000000_offline_device_identity`
   - `20270128000000_pos_commercial_foundation`
   - `20270129000000_pos_terminal_allocations`
   - `20270130000000_pos_receipt_profile`
   - `20270131000000_pos_commerce_sync`
   - `20270203000000_pos_offline_refunds`
4. Arrancar la API y comprobar: `GET /pos-compat` (con sesión) debe responder `ok: true` y `missing: []`.
5. En el ERP, Identidad > Dispositivos offline debe listar las cajas sin el aviso "La instancia necesita actualizarse".

Mientras falte alguna migración, las rutas del POS y de dispositivos responden 503 `SCHEMA_INCOMPATIBLE` con la lista de faltantes. Los demás módulos siguen funcionando. Al completar el esquema, la API se recupera sola en 30 segundos, sin reiniciar.

## 3. Si una migración falla a mitad

Comportamiento verificado: la cadena se detiene en la migración fallida, las anteriores quedan aplicadas y un nuevo `migrate deploy` se niega a continuar (P3009). **Prisma no revierte las sentencias que la migración fallida ya ejecutó.**

1. No reintentar a ciegas.
2. Leer el error y la migración fallida (`_prisma_migrations`, fila sin `finished_at`).
3. Revertir a mano lo que esa migración alcanzó a crear, o restaurar el respaldo del paso 2.1.
4. `prisma migrate resolve --rolled-back <migración>`.
5. Corregir la causa y repetir `prisma migrate deploy`.
6. Repetir las comprobaciones del paso 2.4 y 2.5.

Los datos existentes del POS (órdenes, pagos, sesiones) se conservan en una actualización completa (verificado con datos escritos en el esquema anterior).

## 4. Actualizar una caja

1. Sincronizar la caja si hay red (no es obligatorio: las pendientes se conservan).
2. **Cerrar Runly POS con la ventana.** Si se cerró por la fuerza (fallo, Administrador de tareas), el desinstalador silencioso puede abortar sin aviso en su comprobación de "aplicación en uso"; repetirlo funciona.
3. Ejecutar el instalador nuevo con la misma cuenta de Windows.
4. Abrir Runly POS: misma identidad, la caja sigue abierta, las ventas pendientes siguen pendientes y se consolidan una sola vez al sincronizar.

Un instalador interrumpido no daña los datos: el almacén vive fuera de la carpeta del programa. Basta con volver a ejecutar el instalador.

## 5. Volver a una versión anterior de la caja

No soportado en la candidata. El almacén local solo migra hacia adelante y una versión anterior rechaza un almacén más nuevo (`SCHEMA_TOO_NEW`) en lugar de dañarlo. Si hace falta volver atrás: sincronizar hasta que no quede nada pendiente, revocar la caja, retirar los datos (sección 7) y aprovisionar de nuevo.

## 6. Desinstalar

Desinstalar quita el programa, el acceso del menú Inicio y la entrada de Windows. **No borra** `%LOCALAPPDATA%\mx.runly.pos` aunque se marque la opción de borrar datos: el instalador la anula a propósito. Reinstalar la misma versión retoma la identidad y las pendientes.

## 7. Retiro autorizado de los datos de una caja

Solo con autorización del responsable de la empresa:

1. Conectar la caja y sincronizar hasta que el diagnóstico muestre `salesPending: 0` y nada en conciliación.
   - Si no es posible, exportar el paquete de recuperación y entregarlo en el ERP (recuperación supervisada).
2. Revocar la caja en el ERP (Identidad > Dispositivos offline).
3. Cerrar Runly POS y desinstalarlo.
4. Borrar `%LOCALAPPDATA%\mx.runly.pos` (contiene la base sellada, su WAL, los respaldos y la identidad protegida con DPAPI de esa cuenta de Windows).
5. Registrar en el ERP la nota del retiro.

## 8. Claves de firma de la instancia

- La clave operativa va en `RUNLY_OFFLINE_SIGNING_KEY`, en el almacén de secretos del servidor. Nunca en `instance_config` fuera de laboratorio (`RUNLY_OFFLINE_ALLOW_DB_KEY=true` es solo de laboratorio).
- **Rotación:** poner la nueva clave en `RUNLY_OFFLINE_SIGNING_KEY` y la anterior en `RUNLY_OFFLINE_SIGNING_KEY_RETIRING`. La anterior endosa a la nueva y las cajas la aceptan en su próxima renovación. Retirar `..._RETIRING` cuando todas las cajas hayan renovado.
- **Clave comprometida:** hoy no hay una lista de claves revocadas. La clave comprometida sigue en la lista de claves anteriores hasta salir de ella, y podría endosar otra clave. Ver el informe F02-F, sección de claves: es una condición antes de producción.
