# Plan F03-C (sincronización Edge–ERP)

Spec: `docs/superpowers/specs/2026-12-09-edge-f03c-central-sync-design.md`.
Un commit local por checkpoint. Sin push.

## Checkpoint 0
- [ ] `edge-pos-lab`: C0-1a/C0-1b (Edge detenido) y C0-2 (revocación con devolución pendiente) con el binario release-lab y PostgreSQL.

## Checkpoint 1
- [ ] Migración aditiva `20270212000000_edge_central_sync` + modelos Prisma; CHECK de `refund_authority` con `EDGE`.
- [ ] Central: `apps/api/src/edge-central/` (servicio + rutas admin/Edge), montado en `index.js`.
- [ ] `committedQuota` incluye retenciones Edge; devolución en línea bloquea `EDGE`.
- [ ] Edge: modo HYBRID en `init`, `link` (inscripción), almacén de delegación, autoridad por solicitud.
- [ ] Laboratorio `apps/api/scripts/verify-edge-central.mjs`: central y Edge con PostgreSQL separados, venta híbrida, rechazo por exceso.

## Checkpoint 2
- [ ] Importador con `edgeOrigin`; recepción, acuses, dependencias, reintentos.
- [ ] Motor de sincronización Edge (lotes, cursor, backoff con jitter, pausa por revocación).
- [ ] Laboratorio: pérdida de respuesta tras commit central, reinicio, sin duplicados.

## Checkpoint 3
- [ ] Paquete descendente firmado; aplicación atómica; precios; desactivados; delegaciones.

## Checkpoint 4
- [ ] Laboratorio multiestablecimiento (Edge A con dos cajas Windows, Edge B por runtime).
- [ ] Administración central (Dispositivos) y centro de sincronización Edge.
- [ ] Regresiones, rendimiento, informe y anexo del plan maestro.
