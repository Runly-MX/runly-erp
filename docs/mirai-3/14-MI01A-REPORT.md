# Informe ejecutivo MI01-A

Fecha: 2026-12-12. **MI01-A implementada y verificada localmente. APTO PARA MI01-B CON CONDICIONES.** No se declara completada MI01 ni se habilitan las fases siguientes.

## 1. Resultado funcional

Se incorporó un contrato central con 22 causas, admisión pura por llamada/candidato, medición compartida del payload real, ledger técnico por operación y compactación determinista. Se conservan perfiles, cuotas, claves, preferencias de proveedores, estados públicos, streaming y propuestas. El fallback entre proveedores sigue usando las reglas anteriores; no se añade recuperación nueva.

La implementación corrige la discrepancia entre herramientas contadas y enviadas, incluye crecimiento de `use_module`, reserva de salida, clasificación y visión, y diferencia entrada individual/acumulada de dinero o fallo del proveedor. Un rechazo local no simula uso reportado. Un envío de costo incierto sigue reteniendo su tratamiento conservador.

La ruta heredada de visión de Chat ahora recibe opcionalmente la misma operación/medidor/señal; no se cambia PFM_VISION_MODEL ni se habilita otro proveedor. Las tarjetas, vínculos y propuestas producidos antes de una interrupción nueva se conservan, sujetos a los permisos y confirmaciones existentes.

## 2. Antes y después

| Caso | MI00 / anterior | MI01-A demostrado |
|---|---|---|
| Ventana individual reduced | Admisión acumulada toleraba hasta 6k pese a declarar 4k | 4k estrictos; request_input independiente de operation_input |
| Herramientas descartadas/activadas | Informe inicial y getTools podían diferir | Todas las herramientas necesarias se cuentan por intento; si no caben, rechazo local preciso |
| Error de contexto 400 | failure invalid genérico | Mismo failure para routing, añade context_window sin fallback nuevo |
| 413 ambiguo | invalid y mensaje que podía asumir transcripción/contexto | payload_too_large; no se adivina si fue archivo, transporte o ventana |
| Dinero | error budget podía mezclar reserva del turno y mensual | monthly_budget local, operation_budget de reserva, provider_credits y provider_budget separados |
| Retries y consumo | Estimación principalmente por invocación lógica | Ledger cuenta cada dispatch, con uso real separado y null si desconocido |
| Cancelar vs deadline | Ambos podían verse como cancelled | Causa timeout para deadline, conservando el indicador de cancelación de transporte |
| Resultado ya producido | Un rechazo nuevo en Chat podía saltar la copia de tarjetas del ctx | Captura tarjetas/vínculos/propuestas también al interrumpir admisión |
| Error del proveedor | Cuerpo podía atravesar mensajes/telemetría | Clasificación acotada y mensaje sanitizado; el detalle crudo no se conserva |
| Documento/finanzas en chat business | Clase del task podía no representar datos de tools | Se propagan clases conocidas y se verifica la intersección de políticas antes del envío |

**Sí hay un caso que antes excedía el presupuesto y ahora completa**: el payload sintético con dos instrucciones idénticas de 6,500 caracteres y cinco rondas. La entrada inicial sin compactar repetida cinco veces ya suma 21,785 tokens estimados, por encima de 12,000. La compactación elimina 10,855 tokens estimados redundantes a lo largo de las cinco rondas y completa con el mismo límite. Esto se demuestra con funciones reales y proveedor simulado; no es una pregunta empresarial real ni una mejora económica medida.

Cuando no existe reducción segura, el resultado esperado es una causa precisa, no “éxito” forzado. En Home, crecimiento de herramienta sintética de 14k caracteres se detiene tras la primera llamada con request_input y conserva la tarjeta obtenida. El escenario de agotamiento acumulado se detiene tras tres envíos con operation_input. No se afirma que todas las preguntas largas ahora terminen ni que se resuelva recuperación avanzada.

## 3. Contratos y contabilización

[Especificación completa](13-MI01A-SPEC.md): razones, campos, estados técnicos, proyección pública, seguridad y flujo de admisión. `evaluateAdmission` queda utilizable por MI01-B con otro candidato, sin depender del selector.

Los contadores anteriores de `chatMiraiRun` permanecen compatibles. Nuevos datos en `context.admission`, `context.stop`, `context.operationId`, `context.selection` y entradas `aiCalls`: estimación, salida reservada, cantidad de herramientas, compactación y uso reportado. No hay columna nueva ni migración. Los intentos rechazados no tienen uso real inventado; los retries realmente despachados vuelven a consumir trabajo técnico. Los contadores técnicos no crean ni liberan reservas monetarias.

Los presupuestos por operación se comparten entre clasificación/chat/visión. Una cola por objeto de operación evita reservas simultáneas incompatibles. No cambia el bloqueo transaccional ni el algoritmo monetario SQL. Pruebas simuladas cubren concurrencia; la certificación de concurrencia real en DB compartida sigue fuera del alcance.

## 4. Mediciones reproducibles

[Perfilado completo](evidence/mi01a-profile.json): 20 escenarios × 25 operaciones guionadas = 500 operaciones sintéticas. 275 completan y 225 terminan por límites/capacidad/cancelación provocados expresamente. Esto **no** es una tasa de éxito esperada para producción. Las 25 repeticiones no son usuarios ni documentos distintos.

| Escenario | p50 entrada estimada | p95 entrada estimada | Resultado |
|---|---:|---:|---|
| Pregunta breve | 126 | 126 | 1 envío, completed |
| Una herramienta | 204 | 281 | 2 envíos, completed |
| Descubrimiento y consulta | 354 | 431 | 3 envíos, completed |
| Tres rondas | 281 | 358 | completed |
| Cinco rondas | 358 | 512 | completed |
| Historial 10 / 20 mensajes | 3,506 / 3,844 | 3,506 / 3,844 | contexto secundario seleccionado, completed |
| Documento pequeño / equivalente textual de seis páginas | 369 / 3,169 | 369 / 3,169 | completed; no parseo de PDF en este benchmark |
| Documento extenso / múltiples documentos | 10,169 / 6,169 | 10,169 / 6,169 | request_input antes de envío |
| Imagen en modelo conocido sin visión | 1,730 | 1,730 | unsupported_capability |
| Resultados pequeños | 297 | 390 | completed |
| Resultados grandes / herramientas crecientes | 204 / 204 | 4,914 / 4,921 | request_input después de 1 envío |
| Límite acumulado | 3,080 | 3,234 | operation_input después de 3 envíos |
| Límite individual | 4,503 | 4,503 | request_input, 0 envíos |
| Modelo con ventana insuficiente | 126 | 126 | context_window, 0 envíos |
| Cancelación | 126 | 126 | cancelled, 0 envíos |
| Instrucciones duplicadas | 2,340 | 2,494 | 5 envíos, completed |

P50/p95 de entrada agrupan las solicitudes intentadas de cada escenario, incluidas las rechazadas; no son tokens exactos del proveedor ni percentiles de la operación completa. El JSON conserva costo estimado de instrucciones/historial/resultados/tools/formato/imágenes, rondas, causas, contexto recuperado y fracción de duplicados exactos. En el último caso esa fracción es aproximadamente 48.1% del payload acumulado sintético; no es un ahorro general del producto.

También se mide el tiempo de compactación+evaluación por operación con `performance.now`. Consultar los valores p50/p95 del JSON: no incluyen Context Builder, espera de cola, lectura de política SQL, red ni inferencia. No se presenta esa medición acotada como latencia total de MirAI. No hay precio real, ahorro en USD ni consumo pagado que reportar.

## 5. Pruebas y evidencias

- **362/362 pruebas**, sin omitidas, en [mi01a-verification.json](evidence/mi01a-verification.json). Contiene lista exacta de 50 archivos ejecutados y hashes de 17 fuentes estables durante la ejecución.
- **53 pruebas nuevas**: 48 de contrato/admisión/contabilidad y 5 integradas de Home con router/proveedor simulados. Incluyen Unicode, JSON, schemas, tool calls/results, imágenes, uso ausente/razonamiento reportado, límites ±1, concurrencia, costo incierto, empresa, privacidad, salida y cancelación/deadline.
- Suites existentes: AI client/router/gateway/runtime/multiempresa/credenciales/streaming/contexto/lectores; Chat/Historial/Permisos/Propuestas/Resultados; Home conversations/query/attachments; visión PFM. También los 24 diagnósticos MI00 con una expectativa explícitamente transformada.
- ESLint dirigido pasó sobre código, pruebas nuevas y scripts; `git diff --check` sin defectos. Gate de privacidad ejecutado sin hallazgos; resultado final queda también registrado en el cierre de progreso.
- La primera regresión ampliada tuvo una expectativa antigua de mensaje de pasos que ahora se detiene por entrada acumulada. Otra prueba antigua esperaba publicar el cuerpo model_not_found; ahora exige causa tipada sin cuerpo. El diagnóstico MI00 que toleraba más de 4k también se adaptó expresamente. No se borraron pruebas; el TAP histórico MI00 se preserva.
- La prueba de estabilidad de 60 lecturas PDF se ejecutó en la primera pasada; no se repitió en el runner final porque no se modificó el parser. No se declara una suite integral del ERP ni certificación productiva.

## 6. Inventario de cambios

Commit funcional `443bff834` (22 archivos), seguido de `30d82124e` (cuatro de esos mismos archivos: reserva efectiva de salida en diagnóstico/visión y su regresión):

| Grupo | Archivos |
|---|---|
| Contratos nuevos | `services/ai/ai-stop.js`, `services/ai/context-admission.js` |
| IA común | `services/ai/ai-client.js`, `ai-router.js`, `ai-usage.js`, `context-builder.js`, `budget.js` |
| Visión y adjuntos | `services/vision-service.js`, `services/ai/attachment-reader.js`, `routes/chat/mirai-tools.js` |
| Home/Chat | `routes/chat/mirai-home-turn.js`, `mirai-service.js`, `mirai-tool-loop.js`, `mirai-prompts.js`, `mirai-history-access.js`, `routes/home-conversations-routes.js`, `services/home-conversations/service.js` |
| Pruebas | nuevas `services/ai/__tests__/mi01a-admission.test.js`, `routes/chat/__tests__/mirai-home-admission.test.js`; existentes `mirai-service.test.js`, `vision-service.test.js`, `scripts/mirai-mi00/diagnostic.test.mjs` |

Los prefijos de código de la tabla son relativos a `apps/api/src/`, salvo el script indicado. Otro commit local separado incorpora `scripts/mirai-mi01a/{verify,profile}.mjs`, documentación y las dos evidencias finales MI01-A. No se modificaron manifiestos, lockfile, MCP, servicios de archivos ni infraestructura de otras sesiones.

## 7. Seguridad, compatibilidad y pendientes

No se modificaron políticas efectivas ni credenciales de empresas. Ningún documento privado se leyó o envió en MI01-A. No hubo llamadas reales de proveedores ni gastos. Los controles de empresa, permisos, áreas, archivos y aprobación permanecen; las clases conocidas se tratan de forma más restrictiva, nunca más permisiva. Una revocación crítica antes de un retry impide el envío.

Los estados/failure/status y eventos SSE existentes permanecen. Deadline añade una causa precisa manteniendo `cancelled` como indicador de transporte abortado. Cambia deliberadamente el texto de errores para no divulgar cuerpos completos de proveedor. La nueva admisión estricta puede detener antes consultas que antes intentaban hasta 6k o ignoraban el costo de visión/clasificación: se devuelve la razón concreta y se conservan las tarjetas disponibles.

Pendientes y condiciones para MI01-B:

1. Capturar configuración efectiva en un entorno autorizado y coordinado, sin secretos. Modelos locales/overrides sin metadatos mantienen capacidad desconocida; no se certifica su ventana.
2. Incorporar evaluación de alternativas sin relajar la política, los topes administrativos ni el presupuesto. Un 413 genérico no justifica por sí solo cambiar de proveedor. Ningún fallback tras texto emitido o cancelación.
3. Probar runtime/UI/Storage/DB reales en ventana coordinada. Las pruebas actuales son funciones y rutas en proceso, datos sintéticos y proveedores simulados.
4. La clasificación de texto antiguo sin etiquetas o de campos financieros arbitrarios RME3 requiere procedencia/capacidades declaradas posteriores. Las etiquetas actuales no garantizan reconocer retroactivamente todo contenido sensible.
5. El recorte heredado de resultados/documentos sigue existiendo. Handles, conjuntos persistentes, reanudación y recuperación completa son MI01-C/MI08, no una funcionalidad entregada aquí.
6. La observabilidad existente sigue siendo best-effort frente a fallo de DB. Los nuevos contadores no convierten registros incompletos ni uso desconocido en un consumo exacto.

## 8. Git, recursos y siguiente paso

Se trabajó sobre main. MI00: `aecb12b69` y `2f3fd2c93`. Cambios posteriores revisados al iniciar: `04ab9aaf6`, `1929e019e`, `e87a99f23`, todos de MCP/archivos; otras sesiones siguieron commiteando esos componentes durante MI01-A y se conservaron. Los commits funcionales propios son `443bff834`, `30d82124e` y `c0104b5bb`; el commit documental que incorpora este informe completa el bloque local. No push, publicación, PR ni despliegue.

Sin migraciones, servicios levantados, imágenes Docker construidas, contenedores/redes/volúmenes creados, instalaciones o laboratorios. Solo procesos Node de pruebas/perfilado, finalizados, y evidencia final pequeña conservada por reproducibilidad. No se crearon PDFs ni temporales privados en esta subfase. Medición preventiva inicial de espacio: C 409,558,167,552 bytes; D 350,490,566,656 bytes. No hubo operaciones pesadas ni se atribuye variación de espacio de otras sesiones a este trabajo.

Rollback descrito en [especificación](13-MI01A-SPEC.md). Antes de MI01-B: leer ambos documentos, revisar Git/registros de sesiones y usar evaluateAdmission con el candidato propuesto; preparar pruebas de contexto/413/alternativas/reserva/cancelación sin activar todavía un proveedor ni cambiar preferencias reales.

**APTO PARA MI01-B CON CONDICIONES.**
