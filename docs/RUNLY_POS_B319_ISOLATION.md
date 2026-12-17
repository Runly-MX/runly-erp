# B3-19/S8: aislamiento de WebView2 con Firewall e identidad dedicada

Estado: **preparado, NO verificado** (la maquina de desarrollo es Windows 11 Home sin Hyper-V ni Windows Sandbox y sin permisos de
administrador; no hay entorno Windows aislado). Produccion y piloto siguen **NO APTO** hasta ejecutar la verificacion de abajo con resultado verde.

## Por que
Los argumentos de Chromium y el proxy muerto de entorno (`net_contain.rs`) contienen el trafico del NetworkService, pero el proceso
navegador de WebView2 abre una conexion directa tras unos 13 minutos (evidencia: `RUNLY_POS_RELEASE_CERTIFICATION_E5.md`). El unico control que
no depende de WebView2 es el sistema operativo.

## Que hace la solucion
Una regla de Firewall de **bloqueo de salida** por cada `msedgewebview2.exe` instalado, limitada con `-LocalUser` al SID de **una cuenta
de Windows dedicada a la caja**. No cambia la politica por defecto, no afecta a otras cuentas ni a otras aplicaciones WebView2 de otras
cuentas, y todas las reglas llevan el grupo `RunlyPOS-B319`. La comunicacion autorizada (central, Edge) la hace `runly_local_runtime.exe`, que no esta bloqueado.
Limite conocido: las reglas son por ruta; tras actualizar el runtime de WebView2 hay que volver a ejecutar `Install` (`Status` lista los directorios sin regla).

## Procedimiento (lo ejecutas tu, PowerShell como administrador)
1. Crear la cuenta dedicada (usuario estandar): `net user RunlyPOS * /add` (te pide la contrasena; no se guarda en ningun lado).
2. Instalar las reglas: `powershell -ExecutionPolicy Bypass -File apps\local-runtime\scripts\b319-firewall.ps1 -Action Install -User RunlyPOS`
3. Comprobar: `... -Action Status -User RunlyPOS` (todo `covered`).
4. Verificar contencion, iniciando sesion como `RunlyPOS` (no como tu cuenta): instalar el candidato, abrirlo y dejarlo 15 min en reposo; despues, en otra
   consola de esa cuenta: `node apps\local-runtime\scripts\webview2-containment-proof.mjs <exe> <exe> 900` con `PROOF_SKIP_BASELINE=1`. Aceptacion: `containedShowsNone:true` (0 conexiones externas del arbol de procesos).
5. Verificar que lo autorizado funciona con la misma cuenta: vincular la caja contra central, vender y sincronizar; con Edge: `edge-pos-lab` o una venta contra el Edge de la red local.
6. Reversion completa: `... -Action Revert` (y `net user RunlyPOS /delete` si ya no se usa la cuenta).

## Criterio para levantar el NO APTO
Paso 4 en verde con la regla instalada **y** una corrida de control sin la regla que muestre la conexion (para probar que la regla es lo que contiene), paso 5 en verde, y el resultado anotado en el informe de certificacion.
