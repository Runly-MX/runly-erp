# Runly Edge: lista de piloto y de certificación física

Estado: plantillas para cuando el propietario autorice un piloto. Ninguna casilla está marcada: nada de esta lista se
ha ejecutado en sucursal ni en hardware físico. Marque `[x]` solo con evidencia y `Verificado: AAAA-MM-DD (...)`.

## 1. Antes del piloto (bloqueantes)

- [ ] Instalador por máquina con servicio de Windows bajo cuenta dedicada, probado en máquina virtual limpia.
- [ ] Ejecutable e instalador firmados; huella SHA-256 publicada junto al artefacto.
- [ ] DPAPI: el servicio abre sus claves tras reiniciar el equipo; otra cuenta de Windows no las abre (evidencia).
- [ ] Respaldo restaurado en un segundo equipo físico distinto.
- [ ] Prueba de actualización y de actualización fallida sobre la instalación del piloto (copia).
- [ ] Decisión sobre la investigación WebView2 (B3-19/S8): conmutadores aplicados en la caja o riesgo aceptado por escrito.
- [ ] Plan de reversión: versión anterior del instalador y respaldo previo a la mano.

## 2. Día del piloto

- [ ] Equipo servidor con UPS, disco con 20 GB libres, IP fija o reservada en el router.
- [ ] Custodia raíz y clave de recuperación en unidad externa; dos copias en lugares distintos; nadie de caja con acceso.
- [ ] Respaldos a un disco distinto del de datos; primer respaldo verificado en Protección.
- [ ] Firewall: regla solo para redes privadas, puerto del Edge; ninguna otra apertura.
- [ ] Dos cajas vinculadas por el asistente comparando la huella en voz alta.
- [ ] Venta, devolución, corte y reimpresión en cada caja.
- [ ] Desconectar el cable de red del servidor: las cajas muestran "Edge no disponible"; contingencia preparada y activada con supervisor; regreso consolidado.
- [ ] Reiniciar el servidor (apagado real): el servicio vuelve solo y las cajas reconectan.

## 3. Seguimiento (primera semana)

- [ ] Inicio sin alertas cada día; respaldos al día.
- [ ] Diagnóstico exportado al final del día 1 y del día 7 (sin secretos).
- [ ] Incidencias de sincronización revisadas (modo híbrido).

## 4. Certificación física (red y hardware)

| Prueba | Evidencia requerida | Resultado |
|---|---|---|
| LAN cableada: 2 cajas + servidor, latencia de confirmación p95 | Métricas de la administración | pendiente |
| Wi-Fi del comercio con interferencia | Igual, más pérdidas de paquetes | pendiente |
| Corte de energía del servidor sin UPS | Arranque, integridad de PostgreSQL, sin ventas perdidas | pendiente |
| Disco lleno en la carpeta de respaldos | Alerta en Inicio, servicio sigue vendiendo | pendiente |
| Equipo modesto (4 GB, disco mecánico) | Tiempo de arranque y de respaldo | pendiente |
| Reloj del servidor desfasado | Concesiones y recuperación sin depender del reloj de caja | pendiente |
| Impresoras y cajón | Fuera de alcance: F04 Device Hub | no aplica |
