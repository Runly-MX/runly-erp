# B3-19/S8: aislamiento de WebView2 con Firewall e identidad dedicada

Estado: **preparado, NO verificado**. La maquina de desarrollo es Windows 11 Home sin Hyper-V ni Windows Sandbox y sin permisos de
administrador; no hay entorno Windows aislado. Produccion y piloto siguen **NO APTO** hasta completar la verificacion de abajo en verde.
Revisado 2026-12-19: el script tenia un fallo que le impedia instalar incluso como administrador (la comprobacion de administrador
usaba un nombre de grupo literal y siempre fallaba); corregido. Sin elevacion, `Install` y `Revert` se niegan sin cambiar nada; `Status` solo lee.

## Por que
Los argumentos de Chromium y el proxy muerto de entorno (`net_contain.rs`) contienen el trafico del NetworkService, pero el proceso
navegador de WebView2 abre una conexion directa tras unos 13 minutos (evidencia: `RUNLY_POS_RELEASE_CERTIFICATION_E5.md`). El unico control que
no depende de WebView2 es el sistema operativo.

## Que hace la solucion
Una regla de Firewall de **bloqueo de salida** por cada `msedgewebview2.exe` instalado para toda la maquina, limitada con `-LocalUser` al
SID de **una cuenta de Windows dedicada a la caja**. No cambia la politica por defecto, no afecta a otras cuentas y todas las reglas llevan el
grupo `RunlyPOS-B319`. La comunicacion autorizada (central, Edge) la hace `runly_local_runtime.exe`, que no esta bloqueado.
`Install` relee cada regla creada (bloqueo, salida, habilitada, cuenta correcta) y falla si alguna no coincide.

Limites conocidos:
- Las reglas son por ruta y la ruta incluye la version de WebView2. Cuando WebView2 se actualiza (Windows lo hace solo), la nueva carpeta queda
  sin regla hasta volver a ejecutar `Install`; `Status` la marca `NOT COVERED`. La revision periodica es parte de la operacion (paso 7).
- Solo cubre el runtime instalado para toda la maquina (Program Files). `Status` lista tambien las rutas de los WebView2 en ejecucion: si
  alguna aparece `NOT COVERED` fuera de Program Files, la regla no la protege.

## Requisitos
- El equipo de la caja con Windows 10/11 y una cuenta de administrador.
- Este repositorio en el equipo, con `node` instalado. En tu cuenta normal anota la ruta de node: `(Get-Command node).Source`.
- El candidato rc.6: producto `apps\local-runtime\dist\product-0.11.0-rc.6\Runly POS_0.11.0-rc.6_x64-setup.exe` y, para la medicion,
  el ejecutable de laboratorio `apps\local-runtime\dist\lab-0.11.0-rc.6\runly_local_runtime.exe` (solo laboratorio, no se instala).

## Forma corta (un doble clic, entre uno y dos minutos)
Con la cuenta dedicada ya creada (paso 1), desde tu sesion normal abre `apps\local-runtime\scripts\Prueba de bloqueo.cmd`. Pide permiso de
administrador y, una vez, la contrasena de `RunlyPOS`. Como esa cuenta, `b319-provoke.mjs` abre la caja de laboratorio con la contencion propia
de WebView2 apagada y le hace pedir dos direcciones de internet: primero sin la regla y despues con ella. Con la regla todavia puesta,
`b319-works.mjs` vincula una caja, vende con y sin red y envia las ventas a un servidor desechable (necesita Docker Desktop abierto; ese servidor
esta en el mismo equipo, por eso tambien comprueba que el proceso de la caja llega a internet mientras WebView2 no). Retira la regla y escribe el
resultado en `Documentos publicos\RunlyPOS-B319\<fecha>`: `PASO` (las tres partes), `PASO A MEDIAS` (bloquea, pero no se pudo probar la venta),
`NO PASO` o `SIN CONCLUSION` (no salio ni sin regla). El 2026-12-29 las dos primeras partes dieron 2 de 2 y 0 de 2 con la cuenta `RunlyPOS`.
Sustituye a los pasos 2 a 7, salvo la venta contra un Edge de la red local: un intento provocado prueba la regla siempre; la fuga espontanea no aparece en todas las corridas (2026-12-28,
cuenta `RunlyPOS`, rc.10 sin regla: ninguna conexion en 1200 muestras, unos 48 minutos; esa corrida no concluye nada). La regla se retira sola (paso 8).
El canario de `webview2-containment-proof.mjs` no cuenta como prueba de red: la politica de la pagina (CSP) lo rechaza antes de salir.

## Procedimiento
En los comandos, `<repo>` es la ruta del repositorio y `<node>` la ruta anotada de node.

1. **Cuenta dedicada** (PowerShell como administrador): `net user RunlyPOS * /add`. Pide la contrasena; no se guarda en ningun lado. Usuario estandar, sin administrador.
2. **Estado inicial** (PowerShell como administrador, desde `<repo>`):
   `powershell -ExecutionPolicy Bypass -File apps\local-runtime\scripts\b319-firewall.ps1 -Action Status -User RunlyPOS`
   Esperado: `rules in group RunlyPOS-B319: 0` y las versiones de WebView2 como `NOT COVERED`.
3. **Corrida de control SIN regla** (prueba que la medicion detecta la fuga). Inicia sesion como `RunlyPOS`, abre PowerShell y:
   ```
   cd $env:USERPROFILE
   $env:PROOF_SKIP_BASELINE = '1'; $env:PROOF_RUNS = '1'
   & '<node>' '<repo>\apps\local-runtime\scripts\webview2-containment-proof.mjs' '<repo>\apps\local-runtime\dist\lab-0.11.0-rc.6\runly_local_runtime.exe' '<repo>\apps\local-runtime\dist\lab-0.11.0-rc.6\runly_local_runtime.exe' 1200
   ```
   Dura 20 minutos. La evidencia queda en `%USERPROFILE%\.artifacts\b319-*`. Esperado: alguna conexion externa del proceso `browser`.
   Si no aparece ninguna, la corrida no prueba nada: repitela (la fuga observada no aparece en todas las corridas).
   Si PowerShell niega acceso al repositorio, desde tu cuenta de administrador da lectura: `icacls <repo> /grant RunlyPOS:(OI)(CI)RX`
   (se revierte en el paso 8).
4. **Instalar las reglas** (tu cuenta, PowerShell como administrador, desde `<repo>`):
   `powershell -ExecutionPolicy Bypass -File apps\local-runtime\scripts\b319-firewall.ps1 -Action Install -User RunlyPOS`
   Esperado: una tabla con una fila `Block / Outbound / True / <equipo>\RunlyPOS` por version y `Installed and read back`. Despues `-Action Status -User RunlyPOS`: todo `covered`.
5. **Auditoria opcional, prueba directa de que bloquea la regla** (administrador). Antes anota el estado:
   `auditpol /get /subcategory:"{0CCE9226-69AE-11D9-BED3-505054503030}"` (Filtering Platform Connection). Activa los fallos:
   `auditpol /set /subcategory:"{0CCE9226-69AE-11D9-BED3-505054503030}" /failure:enable`.
6. **Corrida CON regla**: repite el paso 3 como `RunlyPOS`. Aceptacion: la linea `contained1: external=0` (ninguna conexion externa del arbol de
   procesos de la caja durante 20 minutos) y `canaryReached=0/3`. `containedShowsNone:true` es lo ideal; si sale `false` solo por `newDnsEntries`
   (la cache DNS es de todo el equipo y otros procesos de la sesion la llenan), revisa esas entradas en la evidencia: no cuentan si no son de la caja.
   Si activaste la auditoria, en tu cuenta de administrador:
   `Get-WinEvent -FilterHashtable @{ LogName='Security'; Id=5157 } -MaxEvents 200 | Where-Object { $_.Message -match 'msedgewebview2' } | Select-Object -First 5 TimeCreated, Message`
   muestra los intentos bloqueados de `msedgewebview2.exe` (evento 5157: la plataforma de filtrado bloqueo la conexion). Despues restaura la
   auditoria al valor anotado (si era "Sin auditoria": `auditpol /set /subcategory:"{0CCE9226-69AE-11D9-BED3-505054503030}" /failure:disable`).
7. **Lo autorizado sigue funcionando** (como `RunlyPOS`): instala el instalador de producto rc.6 (se instala por usuario), vincula la caja contra
   una instancia de prueba, vende con y sin red y sincroniza; con Edge, una venta contra el Edge de la red local. Esperado: todo funciona;
   solo WebView2 esta bloqueado. Despues de cada actualizacion de WebView2: `-Action Status -User RunlyPOS` y, si hay `NOT COVERED`, `-Action Install` de nuevo.
8. **Reversion completa** (administrador): `powershell -ExecutionPolicy Bypass -File apps\local-runtime\scripts\b319-firewall.ps1 -Action Revert`
   (esperado: `left: 0`). Si diste lectura al repositorio: `icacls <repo> /remove RunlyPOS`. Si ya no se usa la cuenta: `net user RunlyPOS /delete`
   (su carpeta de perfil local se borra aparte desde Configuracion > Cuentas).

## Dejar el bloqueo fijo en el equipo del negocio
La caja debe usarse con la cuenta dedicada `RunlyPOS`. Desde una cuenta de administrador, copia juntos `Bloqueo fijo.cmd` y `b319-firewall.ps1`
(carpeta `apps/local-runtime/scripts`), haz doble clic en el primero y acepta el permiso. Repite despues de cada actualizacion de WebView2.
Para quitarlo: paso 8. La instalacion real con este acceso directo todavia no se ha probado.

## Criterio para levantar el NO APTO
`PASO` en la forma corta con sus tres partes (y, si se usa Edge, la venta contra el Edge del paso 7), anotado en el informe del candidato que se certifique. Alternativa manual:
Paso 3 con la fuga visible (`external` mayor que 0), paso 6 con `external=0` en la misma maquina (la regla es lo que contiene), paso 7 en verde y el
resultado anotado en `docs/RUNLY_POS_RC6_CERTIFICATION.md` (o el informe del candidato que se certifique). Una corrida con regla sin control previo no basta.
