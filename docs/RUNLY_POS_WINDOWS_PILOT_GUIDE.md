# Runly POS para Windows: guía del piloto controlado

Versión candidata: `0.9.0-rc.1` (sin firmar). Uso exclusivo en un piloto autorizado, con datos reales limitados y acompañamiento de soporte. No es una versión de distribución pública.

## 1. Alcance del piloto

| Incluido | Fuera del piloto |
|---|---|
| Un comercio minorista, Windows 10/11 de 64 bits | Restaurante, mesas, comandas |
| Cobro **solo en efectivo** | Tarjeta, transferencia, pagos mixtos |
| Cantidades **enteras** (piezas) | Productos a granel o con peso |
| Folio del dispositivo, comprobante no fiscal | CFDI |
| Caja: apertura, movimientos, arqueo y corte | Varias monedas |
| Devoluciones en efectivo con supervisor | Reembolsos bancarios |
| Venta sin conexión con sincronización posterior | Android, iPad, Edge |
| 1 sucursal, 1 o 2 cajas | Varias empresas en el mismo equipo |

La venta sin conexión **no se habilita en producción general**: el piloto usa una instancia y una empresa autorizadas expresamente.

## 2. Requisitos

- Windows 10 u 11 de 64 bits, una cuenta de usuario de Windows propia para la caja.
- WebView2 (Windows 11 ya lo trae; en Windows 10 el instalador lo descarga).
- La instancia de Runly con **HTTPS válido** y actualizada (si no, la caja muestra "La instancia necesita actualizarse").
- En el ERP: una sucursal del punto de venta, una caja, la **serie de folios del dispositivo** de esa caja y usuarios con permisos de caja.
- Un administrador de la empresa con el permiso de aprovisionar dispositivos.

## 3. Instalación

1. Ejecutar `Runly POS_0.9.0-rc.1_x64-setup.exe` con la cuenta de Windows de la caja. Se instala solo para ese usuario; no pide permisos de administrador.
2. Windows SmartScreen puede advertir que el editor no está verificado: la candidata no está firmada. Continuar solo si el archivo coincide con el SHA-256 publicado en el informe de la versión.
3. Abrir **Runly POS** desde el menú Inicio.

## 4. Vincular la caja (una sola vez)

La caja abre en "Vincular esta caja con la instancia".

1. Escribir la dirección de la instancia (`https://...`), el correo y la contraseña del administrador. Las credenciales no se guardan en el equipo.
2. Elegir la sucursal y la caja. Si aparece "Esta caja no tiene serie de folios del dispositivo", crearla en el ERP antes de continuar.
3. Elegir la vigencia sin conexión (7 días recomendado en el piloto).
4. Marcar a las personas que usarán la caja. Cada una escribe su PIN de 6 a 12 dígitos dos veces, en el propio equipo.
5. Pulsar "Vincular esta caja". La caja descarga catálogo, folios, cupos y formato de comprobante, y muestra la lista de comprobación.
6. Solo cuando todo esté en verde aparece "Ir a la caja". Si falta algo indispensable, la caja **no vende**: corregir en el ERP y pulsar "Reintentar descarga".

## 5. Operación diaria

- **Iniciar sesión:** cada persona con su PIN. "Cambiar operador" (F3) al relevarse.
- **Abrir caja** con el fondo inicial.
- **Vender:** escanear o escribir el código, F8 preparar cobro, efectivo recibido, F9 cobrar. La venta queda confirmada en el equipo aunque no haya red.
- **Movimientos** (F6), **ventas del turno** (F10), **devolución** (F12, requiere supervisor), **reimpresiones** (F11).
- **Arqueo y corte** (F7) al terminar el turno.
- **Sin conexión:** la caja sigue vendiendo con su folio y sus cupos. Al volver la red, sincroniza sola cada minuto, o con "Sincronizar ahora".

## 6. Qué vigilar en el piloto

| Señal | Qué significa | Qué hacer |
|---|---|---|
| "Autorización: vence en N h" en rojo | La vigencia sin conexión está por terminar | Conectar la caja a la red para renovar |
| Folios bajos | Quedan pocos folios reservados | Conectar; la caja reserva más al sincronizar |
| "Requiere conciliación" | Una operación no pudo aplicarse sola | Revisar en ERP > Punto de venta > Cajas conectadas |
| "La instancia necesita actualizarse" | La instancia no tiene las migraciones del POS | Avisar al administrador; las ventas pendientes se conservan |
| "El certificado de la instancia no es válido" | HTTPS mal configurado o red interceptada | No continuar; avisar a soporte |
| Caja revocada | El administrador retiró la caja | Las ventas no se pierden; seguir la recuperación supervisada |

## 7. Soporte y diagnóstico

Botón **Diagnóstico** (arriba a la derecha): genera un informe sin PIN, contraseñas, tokens, nombres ni contenido de ventas. Copiarlo o guardarlo y enviarlo solo al soporte autorizado.

## 8. Actualizar, desinstalar y retirar datos

- **Actualizar:** cerrar Runly POS con la ventana (no desde el Administrador de tareas) y ejecutar el instalador nuevo. Conserva identidad, caja abierta y ventas pendientes.
- **Desinstalar** no borra los datos de la caja (ventas, cortes, identidad): las operaciones pendientes nunca se pierden por desinstalar.
- **Retirar datos del equipo** es un procedimiento aparte y autorizado: primero sincronizar hasta "nada pendiente" (o exportar el paquete de recuperación), revocar la caja en el ERP y solo entonces borrar `%LOCALAPPDATA%\mx.runly.pos`. Ver `docs/RUNLY_POS_WINDOWS_UPGRADE_RUNBOOK.md`.

## 9. Criterios para terminar o detener el piloto

- **Detener** ante cualquier diferencia de dinero no explicada, folio duplicado, venta perdida o fallo de certificado no explicado.
- **Terminar con éxito** tras el periodo acordado sin incidencias abiertas, con todas las ventas consolidadas y los cortes cuadrados en el ERP.
