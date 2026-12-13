# Aceptación MI01-C

Fecha: 2026-12-13. [Verificación dirigida](evidence/mi01c-verification.json), [SQL real](evidence/mi01c-postgres.json), [navegador](evidence/mi01c-browser.json), [contexto](evidence/mi01c-profile.json), [interpretación B](evidence/mi01c-mi01b-analysis.json).

| Grupo obligatorio | Evidencia ejecutada | Límite explícito |
|---|---|---|
| Ciclo de vida | Crear/read/página/derive/padre/select, invalidate/remove, expiry/cleanup; factory y cliente Prisma nuevos recuperan estado | No se certifica reinicio de un despliegue ERP completo |
| Volumen | 0/1/10/100/1k/10k/20,001; parcial a 20k; no select-all completo de parcial | No ilimitado; cuotas/TTL deliberados |
| Empresa/usuario/conversación | Handles de otro contexto rechazados en servicio, rutas Hono y SQL; body no suplanta identidad | Login real no usado |
| Módulo/revocación/áreas | Fingerprint actual, source authorize/scopes, ocultación de summary/aggregate tras revocación o reducción de área | Frescura de resolver/catálogo existente sigue requiriendo certificación operativa |
| Registros/versiones | Cambio updatedAt, desaparición, área oculta, nuevos IDs fuera del set, prueba stable obsoleta | Servicios de dominio deben mantener updatedAt; MI02 valida bajo su transacción |
| Campos/archivos | Proyección canónica excluye notas/licencias/fotos irrelevantes; nunca se guarda texto de fila | No se implementó adaptador de archivo/evidencia; por tanto no se acredita ACL de archivos a través de ResultSets |
| Referencias/expiración/borrado | Malformed ID, contexto erróneo, expiración e invalidación; conversación eliminada deniega; remove limpia chunks | Errores de otro dueño no revelan metadata; referencias ya limpiadas requieren nueva consulta |
| Recuperación | Catorce causas tipadas; tool se ejecuta una vez, tarjeta/ID/10–100 registros sobreviven; Home turn real en proceso guarda tras cancelación tanto nuevo como existente | Proveedor simulado; no IA pagada/real |
| Parcial/cobertura | Partial/unknown se conservan; no all-select, resumen no declara investigación completa | No recuperación avanzada de plan multietapa |
| Selección | Total, página, IDs/exclusiones, parent y stable; nuevos registros excluidos, cambio/denegación invalida; validateSelection no publica IDs/revisiones | No escritura ni exactly-once empresarial nuevo |
| Conversación | Contextos v2 conservan IDs, parent/derived, cita específica; resolve ambiguo rechaza; summary por handle no llama al query original | Lenguaje temporal/personal/“primero” general queda MI03 |
| Fuente adicional | Compras/order completa create/read/aggregate/derive/parent/stable/proof en proceso, read SQL real | Invoice comparte adaptador, sin fixture SQL independiente |
| UI | Chromium componente real + Hono: escritorio, página, selección, recarga/recuperación, 375px oscuro sin overflow, revocación oculta conteo | Identidad y business DB simulados; no frontend autenticado Supabase real |
| Compatibilidad | Suites A/B, Query, conversaciones, MirAI/loop/stream/cancel/history/proposals, SDK Home y helpers frontend; 485/485 | No todas las suites ERP ni stress PDF redundante |

Las 48 pruebas nuevas están en `services/result-sets/__tests__/{result-sets,recovery,http}.test.js`; el archivo `.postgres.test.js` se ejecuta aparte con URL de laboratorio obligatoria y rechazo de cualquier destino no loopback/base sintética. El runner de regresión excluye ese archivo para no llamar omitida una prueba DB que no ejecutó.

## Qué se probó realmente en SQL

Cinco tests, sin omitidas, de un único laboratorio PostgreSQL18 con fixture de tablas core existentes, Prisma real y las fuentes Home reales de Inventario y Compras. La ejecución fundacional corresponde a `f21d47cf9`; el JSON conserva ese alcance, no atribuye al último árbol una certificación transaccional que no se repitió. Los ajustes posteriores se verifican en 483 pruebas dirigidas y los seis recorridos de navegador. La sesión M06 tomó después la reserva pesada; no se utilizó su base ni se duplicó su laboratorio.

Pendientes de ventana coordinada: concurrencia/quotas reales finales, conversación completa SQL + cliente autenticado real, reload y navegación de todo el ERP, módulos personalizados y permisos por campo/archivo con sus propios adaptadores. No bloquean el contrato local para MI01-D, pero sí una afirmación de certificación empresarial/MI01-E.

## Medidas y seguridad de evidencia

Perfil de contexto: 10 repeticiones por cohorte, 10/100/1k/10k; medición de fragmento de resultado, muestras de tres filas y páginas de veinte. p50/p95 son del fixture en memoria, no latencia del proveedor ni de PostgreSQL. Contadores observados findMany/count no incluyen transacciones, locks, auth SQL ni escrituras de estado. Almacenamiento es JSON serializado, no disco físico. Las diferencias de RSS incluyen GC/JIT y no equivalen a memoria exclusiva.

Los identificadores sintéticos permanecen completos. No se guardan prompts, credenciales, documentos privados ni filas de la base empresarial. Fuentes y JSON finales se conservan como evidencia. El screenshot móvil de inspección y logs/cache de diagnóstico quedaron retenidos únicamente porque la revisión automática rechazó su eliminación; ver [bloqueo de limpieza](20-MI01C-REPORT.md). MI00/A/B históricos no se regeneran ni sobrescriben.
