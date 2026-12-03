# MirAI 2.0 - M0: auditoria y plan (pausado)

Fecha: 2026-12-03. Estado: M0 cerrada como auditoria y planificacion. Ninguna fase posterior esta autorizada. No se modifico codigo funcional, no se aplicaron migraciones, no se crearon cuentas ni se gasto nada.

## 1. Arquitectura de IA existente

| Pieza | Archivo | Funcion |
|---|---|---|
| Transporte | `apps/api/src/services/ai/ai-client.js` | `chatComplete` compatible con OpenAI: herramientas, modo JSON, `usage`, timeout, `signal`, un reintento en 429/5xx. Sin streaming. |
| Proveedores | `ai-providers.js` | Unico lector de `GROQ_*` y `OLLAMA_*`. |
| Router | `ai-router.js` | Determinista, sin LLM. Fallback local a Groq y circuito (3 fallos, 60 s). |
| Tareas | `ai-task-profiles.js` | Tabla fija de tareas con override por variable de entorno. |
| MirAI | `routes/chat/mirai-service.js` (1006 lineas), `mirai-tool-loop.js` | Clasificador, bucle de herramientas (max 8), historial acotado, limites en memoria, cancelacion, propuestas. |
| Auditoria | tabla `ChatMiraiRun` | Modelo, rondas, latencia, ruta, error. No guarda tokens, coste ni proveedor. |
| Vision | `services/vision-service.js` | Solo Groq. |
| Transcripcion | `runly-transcriber` (faster-whisper); Whisper en Groq opcional | Grabacion via LiveKit Egress con consentimiento. |

Faltantes: configuracion de IA por instancia/empresa y almacen cifrado de claves, streaming, registro de uso y presupuesto, registro de capacidades por modelo, vision fuera de Groq.

## 2. Latencia (baseline)

H4: 5410 ms de envio a respuesta en desarrollo, con BD remota (~84 ms por consulta); el proveedor aporta ~2 s. Medicion no representativa de produccion. Un gateway no reduce el resto; el streaming mejora la percepcion. Optimizacion candidata: paralelizar `loadHistory`, `startTurn` y `modulesLine`.

## 3. Gateways (segun documentacion publica, no verificado en cuenta)

- Vercel AI Gateway: sin recargo sobre tokens, ni con BYOK. Cuota gratuita contradictoria entre versiones de la documentacion (5 USD/30 dias en todo el catalogo vs subconjunto de modelos).
- OpenRouter: 5,5 % al comprar creditos (min 0,80 USD), BYOK 5 %; modelos `:free` limitados; ZDR disponible.
- No verificado: cuota gratuita real de Vercel, limite por clave de OpenRouter, retencion de cada gateway.

## 4. Decisiones aprobadas

- Opcion A: evolucionar los adaptadores actuales, sin Vercel AI SDK por ahora.
- Reutilizar `ai-client.js`, `ai-providers.js`, `ai-router.js`, `ai-task-profiles.js`; conservar Groq y Ollama.
- Futuro adaptador comun de gateway con endpoints de lista blanca; evaluar Vercel primero, OpenRouter como alternativa.
- Presupuesto inicial 5-10 USD/mes; IA opcional por instancia; sin cuentas de numerosos proveedores.
- Evaluar empezar con configuracion por variables de entorno antes de la administracion visual y credenciales cifradas.
- Preservar seguridad, cancelacion, autorizacion y aislamiento multiempresa.

## 5. Plan de continuidad (NINGUNA FASE AUTORIZADA)

| Fase | Contenido |
|---|---|
| M1.0 | Telemetria y registro de uso (`AiUsage`), solo Groq |
| M1.1 | Gateway, router y presupuesto |
| M1.2 | Configuracion administrativa y credenciales |
| M2 | Streaming y eventos |
| M3 | Vision, documentos y adjuntos |
| M4 | Reportes y extensibilidad |

Al retomar M2: disenar el streaming real durante ciclos de herramientas sin llamadas duplicadas ni comprometer confirmaciones y cancelaciones (no mostrar argumentos parciales como acciones; solo transmitir la ronda final de texto es la hipotesis inicial).

## 6. Riesgos y comprobaciones pendientes

Contabilidad de coste diferido, capacidades por modelo, privacidad ante terceros, cifrado de secretos inexistente, limites en memoria no validos para multi-instancia, migracion en BD de desarrollo compartida. Pendientes externos: creditos reales de Vercel, limites de OpenRouter, latencia con BD local.
