# Runly POS: operacion prolongada sin conexion (F08)

Estado: **72 h reales NO ejecutadas**. Preparado: el laboratorio de un comando `soak-72h.mjs` (probado solo en una corrida corta de humo, que
el propio laboratorio declara "NOT a 72 h result") y el monitor de recursos `soak-monitor.mjs`. El reloj de los laboratorios
(`RUNLY_LR_CLOCK_OFFSET_MS`) acelera reglas de caducidad pero **no** equivale a 72 h de funcionamiento y no se usa como prueba.

## Procedimiento (caja Windows real, instancia de prueba)
1. Instalar el candidato, vincular y descargar catalogo (asistente). Anotar `store.db` en `%LOCALAPPDATA%\mx.runly.pos\local-identity\`.
2. Iniciar el monitor en otra ventana: `node apps/local-runtime/scripts/soak-monitor.mjs sample runly_local_runtime.exe <ruta store.db> soak.jsonl 60`.
3. Cortar la red (cable o modo avion). Durante 72 h seguidas: ventas en efectivo y con folio, una devolucion permitida por turno,
   corte de caja diario, reiniciar la caja (cierre normal y forzado) al menos una vez por dia, reiniciar Windows una vez.
4. Cada dia anotar: ventas hechas, devoluciones, folios consecutivos, corte, operaciones pendientes (Dispositivos > Estado).
5. Al cumplirse las 72 h, volver la red y consolidar. Contar en la instancia: ventas y devoluciones consolidadas = las anotadas,
   ningun folio repetido ni salto, ninguna operacion en revision sin explicacion.
6. `node soak-monitor.mjs report soak.jsonl`: `reached72h` debe ser true, sin huecos largos, sin crecimiento de memoria/handles
   mayor al 50 % ni del almacen mas alla de lo que explican las ventas.

## Criterio
Aprobado solo si ninguna operacion se pierde, duplica o corrompe y el consumo no crece sin control. La autoridad offline
(concesiones, cupos, credito y puntos) se comprueba contra lo que la caja tenia concedido; lo no concedido sigue exigiendo conexion.
Si se interrumpe entre sesiones, `soak.jsonl` conserva el estado: el reporte muestra el tiempo real y los huecos, no los rellena.

## Laboratorio de un comando (automatico)
```
node apps/local-runtime/scripts/soak-72h.mjs start
```
Requisitos: `node apps/local-runtime/scripts/build-pos.mjs lab` y `cargo build` (preflight de laboratorios), Docker para la instancia desechable, el equipo
sin suspension (`powercfg /change standby-timeout-ac 0` y reponerla despues) y una sola sesion abierta durante 72 h. Todo corre en un proceso:
instancia desechable, caja de laboratorio vinculada, instancia **inalcanzable** durante todo el lapso, una venta cada 10 min (`SOAK_TICK_MIN`),
reinicio cada 6 h (`SOAK_RESTART_H`, alternando cierre normal y forzado), una muestra de memoria/handles/almacen por minuto, y al final
reconexion, sincronizacion y comparacion con la instancia (ventas = ordenes, sin folios repetidos, sin pendientes).
Evidencia en `.artifacts/soak-72h-<id>/`: `events.jsonl`, `samples.jsonl`, `state.json`, `verdict.json`. El tiempo nunca se simula:
`verdict.json` trae `realHoursOffline` y `reached72h`; con `SOAK_HOURS` menor de 72 el resultado se declara "NOT a 72 h result".

Consultar: `soak-72h.mjs status` (ultimo estado) y `soak-72h.mjs report` (tendencia de recursos).
Detener sin perder evidencia: `soak-72h.mjs stop` (el laboratorio termina el paso en curso, reconecta, verifica y escribe el veredicto).
Si el proceso muere (reinicio de Windows, corte de luz): la evidencia hasta ese momento queda en disco y `status` muestra la fase; la instancia
desechable y la caja no se reanudan solas, hay que iniciar otra corrida (no se suman horas de corridas distintas). Un veredicto valido de 72 h exige una corrida ininterrumpida.
No cubre devoluciones ni cierre de turno diario (siguen siendo manuales del procedimiento de arriba).
