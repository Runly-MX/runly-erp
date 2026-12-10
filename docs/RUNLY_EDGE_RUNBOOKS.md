# Runly Edge: runbooks de operación (F03-D, F03-E)

Para técnicos que instalan y operan un Edge de establecimiento. Todos los
comandos se ejecutan en el equipo del Edge desde la raíz del repositorio o de la
instalación. Las rutas, direcciones y nombres son ejemplos. Nunca copies claves,
contraseñas ni archivos de custodia a tickets, chats o documentos.

Tres secretos distintos, guardados en lugares distintos:

| Secreto | Para qué sirve | Dónde vive |
|---|---|---|
| Custodia raíz (`root.json`) | Restablecer administradores, retirar la clave operativa y restaurar | Fuera del equipo del Edge (USB cifrada en caja fuerte) |
| Clave privada de recuperación (`recovery.json`) | Descifrar respaldos | Fuera de línea, separada de la custodia raíz |
| Contraseña de administrador | Administración diaria del Edge | La persona responsable |

## 1. Inicialización permanente (sin nube)

1. Prepara una base PostgreSQL vacía con el esquema actual.
2. Crea el establecimiento. La contraseña del administrador va por la entrada estándar:

   ```bash
   node apps/api/scripts/edge.mjs bootstrap --data D:/runly-edge/data --custody E:/custodia/root.json --database postgresql://edge@127.0.0.1:5432/edge --company-name "Abarrotes La Esquina" --outlet-name "Sucursal Esquina" --admin-name "Responsable" --admin-email responsable@ejemplo.test --identifier responsable@ejemplo.test --tax 16
   ```

3. Guarda la huella que imprime. Las cajas la piden al vincularse.
4. Retira la custodia (`E:/custodia/root.json`) del equipo y guárdala en su lugar.
5. Arranca el servicio:

   ```bash
   node apps/api/scripts/edge.mjs start --data D:/runly-edge/data --database postgresql://edge@127.0.0.1:5432/edge --host 0.0.0.0 --port 8443 --name edge.sucursal.local
   ```

6. En `https://edge.sucursal.local:8443/edge/admin`:
   - crea operadores (cajero, supervisor) y terminales;
   - da de alta productos con precio e impuesto;
   - registra existencias por ajuste;
   - crea una serie de folios por caja.
7. Vincula cada caja con el asistente: dirección del Edge, huella y credenciales de administrador.

## 2. Contingencia de caja

**Preparación** (con el Edge disponible, por ejemplo al abrir el día):

1. El administrador reserva un cupo por caja y producto, con vigencia en horas (máximo 168). Lo reservado deja de estar disponible para las demás cajas:

   ```
   POST /edge/terminals/<terminalId>/contingency  {"hours": 24, "quotas": [{"productId": "...", "quantity": 20, "requestId": "<uuid>"}]}
   ```

2. En cada caja: Espacio Edge > Contingencia > «Preparar contingencia». La caja instala el cupo y folios de contingencia.

**Si el Edge cae:**

1. En la caja: Espacio Edge > Contingencia. Revisa el estado:
   - **Lista para contingencia**: un supervisor usa «Activar con supervisor» (ID y PIN).
   - **Bloqueada: hay operaciones sin resultado confirmado**: no se activa. Espera al Edge. No repitas cobros.
   - **Sin cupo de contingencia preparado**: la caja no puede vender en contingencia.
2. En contingencia:
   - se vende solo dentro del cupo;
   - no hay devoluciones;
   - el efectivo pertenece a la misma sesión de caja.

**Cuando el Edge vuelve:**

1. «Volver al Edge». La caja entrega cada venta de contingencia.
2. Si una queda «Requiere revisión administrativa», el administrador la concilia en el Edge. La venta nunca se anula: el dinero ya se cobró.

## 3. Respaldos

1. Una sola vez, en un equipo seguro y **no** en el Edge, genera la clave de recuperación:

   ```bash
   node apps/api/scripts/edge.mjs recovery-keygen --out F:/fuera-de-linea/recovery.json --public recovery.pub.json
   ```

2. Copia solo `recovery.pub.json` al Edge. `recovery.json` se guarda fuera de línea.
3. Respalda, conservando los últimos 14:

   ```bash
   node apps/api/scripts/edge.mjs backup --data D:/runly-edge/data --database postgresql://edge@127.0.0.1:5432/edge --out D:/runly-edge/respaldos --recipient recovery.pub.json --keep 14
   ```

4. Programa el respaldo con el programador de tareas del sistema, al menos diario y además antes de cerrar el día.
5. Copia la carpeta de respaldos fuera del equipo (otro disco o almacenamiento externo). El archivo va cifrado; sin `recovery.json` no se puede leer.
6. Si `pg_dump`/`pg_restore` no están en el PATH, define `EDGE_PG_DUMP` y `EDGE_PG_RESTORE` como listas JSON con el comando. `{url}` y `{db}` se sustituyen.

Lo que se pierde ante un desastre son los cambios de administración posteriores al último respaldo (productos, ajustes, operadores). Las ventas de las cajas se recuperan desde las propias cajas (sección 4).

## 4. Restauración

1. Prepara un equipo con **directorio vacío** y **base vacía** (sin tablas). Debe usar la misma dirección o nombre que el Edge anterior: las cajas conservan la huella, porque la CA se restaura.
2. Detén el Edge anterior si sigue encendido.
3. Restaura con el respaldo, la clave privada de recuperación y la custodia raíz:

   ```bash
   node apps/api/scripts/edge.mjs restore --data D:/runly-edge/data --database postgresql://edge@127.0.0.1:5432/edge --backup D:/respaldos/runly-edge-xxxx.rbk --recovery F:/fuera-de-linea/recovery.json --custody E:/custodia/root.json
   ```

   La restauración rechaza, sin modificar nada:

   | Código | Causa |
   |---|---|
   | `BACKUP_DAMAGED` | Archivo dañado o truncado |
   | `BACKUP_OTHER_EDGE` | Respaldo de otro Edge u otra empresa |
   | `RECOVERY_KEY_MISMATCH` | Clave de recuperación equivocada |
   | `DATABASE_NOT_EMPTY` / `ALREADY_INITIALIZED` | El destino no está vacío |

4. Arranca el servicio (sección 1, paso 5). El Edge queda en **Requiere recuperación**:
   - las ventas nuevas esperan;
   - la administración de existencias está bloqueada.
5. En cada caja, renueva la concesión (credenciales de administrador) y sincroniza. La caja:
   - re-declara sus rangos de folios;
   - vuelve a entregar sus operaciones posteriores al respaldo.
6. En `/edge/admin` > Recuperación tras restauración, revisa «Operaciones entregadas desde el respaldo». Cuando **todas** las cajas aparezcan, usa «Cerrar recuperación».
7. Edge híbrido: sigue con la sección 5 antes del paso 5.

## 5. Reemplazo de servidor (Edge híbrido)

1. La restauración imprime un bloque `replacement` con la identidad nueva y la clave pública. Solo contiene datos públicos.
2. En el ERP central: Identidad > Dispositivos > Edge de establecimiento > «Reemplazar servidor». Pega el bloque e indica el motivo.
3. La central:
   - verifica la firma raíz;
   - acepta solo la clave nueva;
   - pasa a la siguiente generación y retira las delegaciones anteriores.
4. Sincroniza el Edge (`/edge/admin` > Centro de sincronización > «Sincronizar ahora»).
5. El equipo anterior queda rechazado por la central y por las cajas aunque vuelva a encenderse. Bórralo o aíslalo.

## 6. Recuperación de claves y autoridad

**Administrador sin contraseña.** Con el servicio en marcha, usa la custodia raíz (la contraseña nueva va por la entrada estándar). No hay credencial universal:

```bash
node apps/api/scripts/edge.mjs admin-reset --data D:/runly-edge/data --custody E:/custodia/root.json --database postgresql://edge@127.0.0.1:5432/edge --identifier responsable@ejemplo.test
```

**Clave operativa expuesta o equipo comprometido.**

1. Detén el servicio y ejecuta:

   ```bash
   node apps/api/scripts/edge.mjs recover-key --data D:/runly-edge/data --custody E:/custodia/root.json --database postgresql://edge@127.0.0.1:5432/edge
   ```

2. Arranca el servicio.
3. Renueva cada caja. Hasta entonces, sus ventas quedan pendientes de verificar y se confirman solas después de renovar.
4. Edge híbrido: además usa «Reemplazar servidor» (sección 5), porque la central solo acepta la clave registrada.

**Custodia raíz perdida.**

- No hay recuperación: la raíz es la autoridad del Edge.
- Sigue operando, pero no podrás restablecer administradores, retirar claves ni restaurar respaldos.
- Planea una reinstalación: Edge nuevo, cajas vinculadas otra vez y existencias trasladadas por ajuste auditado.

**Clave de recuperación perdida.**

1. Los respaldos existentes no se pueden leer.
2. Genera una nueva (sección 3, paso 1).
3. Haz un respaldo inmediato con la nueva y conserva los anteriores hasta tener al menos uno nuevo verificado.

## 7. Instalación nativa de Windows (F03-E)

Con el producto instalado (guía completa: `docs/RUNLY_EDGE_WINDOWS_GUIDES.md`) los comandos anteriores los ejecuta el
servicio; el técnico usa la administración local y `runly-edge.cmd` en la carpeta del programa. `<datos>` es la carpeta
de datos (por omisión `%LOCALAPPDATA%\Runly Edge Lab\data` en el instalador de laboratorio).

| Situación | Qué hacer |
|---|---|
| Ver el estado | `runly-edge.cmd status --data <datos>` o Sistema en la administración |
| Detener de forma ordenada | `runly-edge.cmd stop --data <datos>` (Edge primero, luego PostgreSQL) |
| El servicio se cerró de golpe | Volver a iniciarlo: termina el proceso Edge huérfano y reutiliza PostgreSQL |
| Estado `BLOCKED` con `MIGRATION_FAILED` | No forzar. Reinstalar la versión anterior en otra carpeta de datos y restaurar `<datos>\upgrade\backups\*.rbk` (sección 4) |
| Estado `BLOCKED` con `MIGRATIONS_PENDING` | Se copió un programa nuevo sin el instalador. Ejecutar el instalador (hace el respaldo previo) |
| Estado `BLOCKED` con `SCHEMA_TOO_NEW` | Los datos son de una versión más nueva: instalar esa versión, nunca degradar sobre los mismos datos |
| El instalador se detuvo al actualizar | El respaldo previo no pudo escribirse (espacio, permisos). La versión anterior sigue intacta; corregir y repetir |
| `PG_PORT_IN_USE` en el primer arranque | Otro programa usa el puerto: cambiar `pgPort` en `<datos>\config.json` antes del primer arranque |
| Respaldos atrasados (alerta en Inicio) | Protección: revisar carpeta y espacio; "Respaldar ahora" y "Verificar" |
| Soporte | Sistema > Exportar diagnóstico del equipo (sin secretos) |

Restaurar en el producto instalado se hace desde el asistente ("Restaurar"), no con `edge.mjs restore` a mano: el
asistente crea los roles de la base, restaura, vuelve a aplicar la compatibilidad y marca la recuperación.
