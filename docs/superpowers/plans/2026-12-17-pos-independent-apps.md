# Plan: POS independiente y apps (Entrega 4)

Spec: `docs/superpowers/specs/2026-12-17-pos-independent-apps-design.md`. Bloques secuenciales, cada uno con commit local propio.

1. F06a API: migracion `pos_app_domain` + triggers, servicio de dominios POS, guard de host, `/public/pos/host`, compuerta nginx, rutas admin, pruebas (unitarias + PostgreSQL desechable).
2. F06a UI: `PosShell` (host POS), administracion de dominios en Configuracion POS, SDK.
3. Kiosco web + readiness compartido + asistente (paso de preparacion).
4. Integridad apartados/cupos: auditoria, correccion si hay brecha, prueba.
5. Windows: kiosco + autoarranque, identidad/icono, version/compatibilidad, reconstruccion y laboratorio real.
6. Android: inspeccion, decision, implementacion, emulador.
7. Documentacion de continuidad (18.21), cierre funcional, Entrega 5 (certificacion local).
