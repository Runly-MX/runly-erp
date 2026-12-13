# Diagnósticos y aceptación MI00

Estado de aceptación posterior MI01-E (2026-12-13): consultar [certificación E](26-MI01E-CERTIFICATION.md) y [matriz integrada](27-MI01E-INTEGRATION-MATRIX.md). La evidencia MI00 de este archivo conserva su alcance y no se convierte retrospectivamente en integración autenticada. Proveedor comercial, Realtime y entorno autorizado de piloto siguen gates independientes.

MI01-D: **514/514** pruebas dirigidas (29 nuevas),59 archivos,54 fuentes estables; **27 checkpoints** PostgreSQL/Hono/Prisma/Chromium/JWT y11 capturas reales con datos sintéticos. No equivalen a login GoTrue, RBAC o certificación productiva. [Matriz detallada y pendientes](25-MI01D-TEST-MATRIX.md), [informe](24-MI01D-REPORT.md).

Requisitos: dependencias del workspace ya instaladas, Node compatible con el repositorio. No ejecutar `pnpm install`, Docker ni migraciones para estos diagnósticos. Ejecutar desde raíz. Ningún comando siguiente llama a proveedores externos; el test inyecta `fetchImpl` y el corpus no ejecuta SQL.

```powershell
node --test scripts/mirai-mi00/diagnostic.test.mjs
node scripts/mirai-mi00/baseline.mjs
node scripts/mirai-mi00/capabilities.mjs
node scripts/mirai-mi00/regression.mjs
node scripts/mirai-mi00/sources.mjs --check
pnpm check:privacy
```

`baseline.mjs` imprime resultados sintéticos; `capabilities.mjs` regenera la matriz versionada. `sources --check` no altera hashes: denuncia deriva del código desde la captura. `config-presence.mjs` inspecciona solo presencia de variables en archivos locales; nunca imprime valores ni carga `.env` en el proceso.

Para la factura privada, sin guardar originales ni texto:

```powershell
node scripts/mirai-mi00/private-pdf.mjs $env:MI00_PRIVATE_PDF
```

El operador configura `MI00_PRIVATE_PDF` fuera de archivos versionados. Ese script imprime únicamente métricas agregadas. No redirigir una extracción de texto completa a archivos públicos. No repetir diagnósticos privados con providers; el script solo usa el worker Node local.

## Resultados ejecutados

**REPRODUCIDA EN LABORATORIO**:

| Grupo | Resultado y evidencia |
|---|---|
| Diagnóstico nuevo | 24/24; [TAP](evidence/diagnostic.tap) |
| Regresión existente dirigida, 16 archivos | 82/82, cero omitidas; [resumen](evidence/regression.json) |
| NLP | 120 expresiones evaluadas, 108 independientes + 12 continuaciones; métricas en [02](02-AUDIT-FINDINGS.md), resultados no equivalen a 120 aprobadas |
| Inventario de contratos | 71 herramientas, 21 módulos adaptadores, 309 filas; 17 módulos MirAI instanciados, sin fallas |
| Factura real | Seis páginas digitales, 229 candidatos, no truncado; validación limitada al lector compartido por Home |
| Fixture sintético | Seis páginas, 165/165 series artificiales recuperadas; ruido detectado |
| Conciliación | 100/1k/10k entradas en memoria, exactas, sin IA |

La primera ejecución del diagnóstico tuvo 21/22 por un acceso incorrecto del propio test a `hits` en lugar de `matches`; se corrigió el test. Se añadieron después dos regresiones para las brechas de modelo custom/circuito. No se modificó producción para hacer pasar la suite. El TAP final corresponde a la versión entregada.

La suite nueva prueba comportamiento actual, incluidas deficiencias. Son tests de caracterización: en MI01 algunos deberán cambiar de expectativa cuando se corrija el contrato. No aceptar una corrección que simplemente borre una prueba adversarial.

## Gates posteriores verificables

**PENDIENTE DE VERIFICACIÓN**; MI00 no acredita estos resultados:

| Gate | Recurso / procedimiento necesario |
|---|---|
| Configuración efectiva | Vista administrativa sin secretos: instance/company settings, clave disponible sí/no, plan de destinos y razón de exclusión, overrides, política y perfil |
| Exactitud de consultas | Dataset sintético autorizado por módulo/empresa/área, resultados anotados, ejecutar planes desde endpoint y verificar SQL/servicio real |
| UI extremo a extremo | Cuenta y empresa de prueba coordinadas; reproducir los ocho recorridos en navegador con permisos reales y sin llamadas de pago |
| Factura visual y semántica | Etiquetas privadas de series/partidas/producto; comparación visual por página; no publicar RFC ni identificadores |
| Worker OCR/HEIC | Servicio aislado o ventana autorizada, fixtures controlados, digital/mixto/escaneado y fidelidad/tiempos |
| Cobertura histórica | Totales autorizados por estado/revisión; pendientes/unsupported/failed; no usar count global sin ACL |
| Presupuesto DB | Concurrencia/reserva/reconciliación en DB desechable coordinada; ningún cambio sobre base compartida |
| Capabilities completas | Cada operación priorizada probada desde UI, Home/MirAI y MCP con mismos filtros/alcance; matriz declarada no basta |
| Política documentos en chat | Tool devuelve documento privado, empresa documents=local/business=external; verificar cero envíos externos no permitidos |
| Recuperación parcial | Provocar agotamiento tras herramienta con resultBlocks; verificar tarjeta, razón de parada, export y reanudación sin nuevo gasto |
| Precios/modelos/retención externos | Verificar catálogos/documentación vigentes antes de habilitar; no enviar requests pagados para MI00 |

No arrancar un laboratorio de Storage/Postgres/OCR mientras otra sesión mantenga la reserva activa. Esta limitación operativa no bloquea el desarrollo local de MI01, pero sí la declaración de disponibilidad productiva.

## Verificación ejecutada MI01-B — 2026-12-13

426/426 en 52 archivos, sin omitidas; 64 pruebas nuevas y matriz obligatoria completa. [Matriz B](18-MI01B-TEST-MATRIX.md), [verificación y hashes](evidence/mi01b-verification.json), [comparación pareada](evidence/mi01b-profile.json). Reproducir con `node scripts/mirai-mi01b/verify.mjs` y `node scripts/mirai-mi01b/profile.mjs`; no sobrescribir evidencia A/MI00 ni interpretar simulación como certificación de una instancia.

## Verificación MI01-C — 2026-12-13

[Matriz C](21-MI01C-TEST-MATRIX.md): 485/485 pruebas dirigidas, cinco SQL reales en bloque fundacional y seis recorridos Chromium con autenticación sintética. 10k IDs recuperables sin filas en contexto; selección original no se amplía con registros nuevos. Gates pendientes: UI+SQL+login de instancia juntos y concurrencia real final, sujetos a reserva de infraestructura. No interpretar el 48.39% bruto de B como precisión: [clasificación de sus 400 negativas](evidence/mi01c-mi01b-analysis.json), 775/775 expectativas del guion cumplidas.

## Aceptación empresarial futura

Los [journeys A–E](16-ENTERPRISE-JOURNEYS.md) son obligatorios y distinguen semántica temporal/personal, conjuntos estables, propuestas masivas, conciliación y compras desde documentos. Cada gate de la tabla ampliada requiere pruebas de efectos reales autorizados en su fase; una herramienta de escritura simulada de MI01-B solo acredita que recovery no la repite.
