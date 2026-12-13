# MCP: inteligencia documental M01–M05

## M01-A: baseline (2026-12-12)

Base `1412c61ef`, main. Se leyeron los tres documentos M00 y se contrastaron con registro, facade, ACL de Files, carpetas, Content Intelligence y temporales. Se preservan cambios concurrentes de POS/Edge/catalog/local-runtime/Prisma/lockfile. No se modifica el esquema ni se usa una base empresarial.

Registro actual: 67 herramientas y 31 destinos. Servicios reutilizables: `createFilesService`, `createFilesFolders`, `createContentIntelligence` (incluido `temp`), downloader SSRF de Catálogo, propuestas/aprobación, `mcp_state` con TTL. No se duplicará OCR. El análisis determinista de tablas se separará del transporte y los formatos sin prueba funcional se anunciarán como no certificados/no compatibles.

Baseline dirigido: 19/19 pruebas de contratos, acciones RME3, importación/downloader, búsqueda de identificadores y geometría. No equivale a certificación de PostgreSQL, Storage, worker o cuentas comerciales. Las pruebas de seguridad/compatibilidad y la integración se registran por checkpoint.

Privacidad: los 27 hallazgos M00 persisten y son preexistentes respecto a `1412c61ef`. 25 coinciden incluso en línea; dos en `upgrade_f04b.rs` se desplazaron, con línea fuente idéntica en el commit base. Todos son `non-example-ipv4`; no se reproducen valores potencialmente privados.

| Archivo (ruta relativa) | Hallazgos | Relación con MCP |
| --- | ---: | --- |
| apps/api/scripts/verify-receipt-templates.mjs | 1 | Indirecta: script de validación de tickets, sin contrato MCP |
| apps/local-runtime/scripts/device-hub-f04b-lab.mjs | 3 | Laboratorio ajeno |
| apps/local-runtime/scripts/label-lab.mjs | 1 | Laboratorio ajeno |
| apps/local-runtime/src-tauri/src/device_evidence.rs | 2 | Evidencia de dispositivos, ajena al intake documental |
| apps/local-runtime/src-tauri/tests/device_registry.rs | 12 | Pruebas ajenas |
| apps/local-runtime/src-tauri/tests/drawer_edge.rs | 2 | Pruebas ajenas |
| apps/local-runtime/src-tauri/tests/print_lab_sink.rs | 1 | Pruebas ajenas |
| apps/local-runtime/src-tauri/tests/upgrade_f04b.rs | 2 | Pruebas ajenas; líneas desplazadas |
| apps/local-runtime/ui/devices-hub.js | 1 | UI de dispositivos, no transporte MCP |
| packages/local-identity/src/__tests__/f05b-receipt-template-security.test.js | 1 | Prueba de plantillas ajena |
| packages/local-identity/src/__tests__/f05b-receipt-template.test.js | 1 | Prueba de plantillas ajena |

No hay hallazgos directos del escáner en MCP. El gate global sigue fallido y bloquea afirmar privacidad global o publicar sin resolución explícita; no bloquea pruebas locales aisladas ni desarrollo autorizado.

Bloqueos de liberación propios: cobertura/ACL de búsquedas (A01/A02/A04), preflight ZIP antes de expansión (A06), revalidación de resultados retenidos y límites de temporales. Las acciones RME3 actuales no se amplían en este alcance: su atomicidad entre ruta/recibo (A05) permanece un gate para la etapa operativa siguiente.

Espacio Windows inicial aproximado: C 389 GiB, D 326 GiB; temporales en C. Presupuesto de esta sesión: menos de 2 GiB adicionales sin builds ni descargas de modelos. Docker ya estaba activo con recursos de otra sesión, que no se usarán ni eliminarán. No se ejecutarán dos operaciones pesadas a la vez.

La conectividad de adjuntos de cuentas ChatGPT/Claude queda pendiente de prueba real; un schema compatible no prueba transferencia. No hay autorización para push, despliegue o promoción de imágenes.
