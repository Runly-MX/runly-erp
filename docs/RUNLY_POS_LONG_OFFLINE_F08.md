# Runly POS: operacion prolongada sin conexion (F08)

Estado: **72 h reales NO ejecutadas**. Lo unico preparado y probado es el monitor de recursos
(`apps/local-runtime/scripts/soak-monitor.mjs`, verificado con muestras sinteticas). El reloj de los laboratorios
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
