# Router de IA

MI01-D expone el mismo planRoute/requestRequirements/evaluateCandidate-evaluateAdmission/contextPolicy/recoveryDecision mediante diagnóstico y simulación administrativos; no selecciona modelos en frontend ni hace inferencia al cargar. Pins de infraestructura siguen prevaleciendo. [Mapa de precedencia](23-MI01D-CONFIGURATION.md), [contratos](22-MI01D-SPEC.md). No se cambió configuración efectiva real.

MI01-C mantiene el router B y añade [resultados independientes del modelo](19-MI01C-SPEC.md): un stop de generación puede coexistir con consulta completada y conjunto vigente. Un handle no concede autorización ni presupuesto; nueva explicación vuelve a pasar por A/B. Stale/expired/partial no son causas de capacidad insuficiente del modelo.

Estado 2026-12-13: [MI01-B](15-MI01B-SPEC.md) añade evaluación común de capacidades, política adaptable explícita, selección anticipada y recuperación acotada. Groq abierto ya se excluye; 400 conocidos de contexto/capacidad pueden recuperar, 413 genérico no. Los pins heredados conservan su efecto. [Resultado y métricas](17-MI01B-REPORT.md), [matriz](18-MI01B-TEST-MATRIX.md). El inventario anterior conserva la fotografía MI00 y no certifica configuración real.

Fotografía MI00. [MI01-A](13-MI01A-SPEC.md) implementó admisión estricta, ledger y causas tipadas, sin ampliar fallbacks. La tolerancia 1.5× descrita aquí y el diagnóstico exclusivamente invalid son históricos; failure invalid permanece por compatibilidad junto al stopReason específico.

## Configuración y ejecución actuales

**CONFIRMADA EN CÓDIGO**: `ai-task-profiles.js → ai-route-plan.js → ai-router.js → ai-client.js`. La API configura `ai-runtime.js`, que carga `instance_config['ai.settings']`, snapshot del catálogo, `ai_company_config` y credenciales. `AsyncLocalStorage` obtiene empresa desde membresía validada; sin empresa el runtime deniega IA. `ai-effective.js` resuelve inherit/disabled/custom y endurece privacidad, gateways, modelos y salida. Credenciales custom no heredan claves de instancia.

Se refresca configuración cada 30 s y se consulta stamp antes de llamar a proveedor. La operación conserva `pin` salvo cambio crítico de políticas. Presupuesto, credencial y cuota son por ámbito, con reserva monetaria bajo advisory lock. `budget.js` distingue estimado, reportado, incierto y conciliado, en micro USD enteros; reservas abandonadas no se liberan como si fueran gratuitas.

| Proveedor | Estado declarado en código | Herramientas, visión y salida | Activación efectiva |
|---|---|---|---|
| Groq | Backend OpenAI compatible; por defecto en tareas generativas sin local | tools y json mode en transporte; modelos por tarea; visión por tareas propias | PENDIENTE DE VERIFICACIÓN en proceso; clave local presente |
| OpenRouter | Variante del proveedor gateway; no llamada independiente hardcodeada en Home | Catálogo cerrado con tools/structured/vision/streaming; ZDR configurable | PENDIENTE DE VERIFICACIÓN: SQL/credenciales/saldo |
| Vercel AI Gateway | Segunda variante del mismo gateway | Mismo catálogo y extras específicos de gateway | PENDIENTE DE VERIFICACIÓN |
| Ollama | OpenAI compatible local; `AI_LOCAL_ENABLED` y switches de configuración | Local en tareas marcadas localCapable; mirai_vision no local; compatibilidad real del modelo no sondeada | PENDIENTE DE VERIFICACIÓN: no se contactó servidor |
| Tavily / Groq compound | Búsqueda web, no sustituto general de router empresarial | Home solo Tavily para live; compound separado en Chat | PENDIENTE DE VERIFICACIÓN |

No se demostró otro proveedor autónomo en el camino auditado. Un endpoint compatible configurable no equivale a soporte certificado de cualquier servidor. Los tamaños y precios de `gateway/model-catalog.js` son datos del repositorio (versión declarada 2026-12-06), no una consulta de mercado realizada en MI00.

## Tres límites diferentes

**CONFIRMADA EN CÓDIGO** y **REPRODUCIDA EN LABORATORIO** para reduced:

| Perfil de contexto | Entrada inicial | Acumulado entrada del turno | Salida llamada | Fragmento documento | Resultado herramienta |
|---|---:|---:|---:|---:|---:|
| reduced | 4,000 | 12,000 | 1,000 | 2,400 caracteres | 2,400 caracteres |
| standard | 8,000 | 40,000 | 1,200 | 6,000 | 6,000 |
| extended | 16,000 | 80,000 | 1,500 | 12,000 | 8,000 |

No son perfiles economy/balanced/advanced/custom del router: son configuraciones independientes. El admin puede fijar `advanced.contextProfile`; de lo contrario `MIRAI_CONTEXT_PROFILE`, o, si una pasarela de pago responde primero a `mirai_chat` y no hay perfil fijado, standard (en otro caso reduced, el valor por defecto). `admit` rechaza también una ronda que supere 1.5 veces la entrada del perfil. `buildContext` reserva 40% de ventana para crecimiento posterior en Home. Repetir instrucciones, herramientas y resultados acumula tokens aun si no aparecen datos nuevos.

La reserva monetaria Home usa `rounds:7`, entrada acumulada del perfil y estimación de imágenes; clasificador y otras llamadas comparten operación monetaria. El acumulador `createOperationBudget` se aplica al loop de chat, no es la suma universal de toda llamada hecha por el turno. La telemetría distingue clasificador, estimación y uso reportado. **HIPÓTESIS**: mezclar estas cuentas en UI contribuye a mensajes poco claros.

El router limita salida con `advanced.maxOutputTokens`; no aumenta `limits.output` de Home. `pickModel` considera capacidades y entrada estimada del catálogo gateway; no amplía ventana del Context Builder. La elección custom nombrada omite comprobación de needs/context que sí tiene selección automática (visión reproducida en diagnóstico).

## Orden y overrides

**REPRODUCIDA EN LABORATORIO**:

- Economy y balanced en `mirai_chat`: Ollama si habilitado, Groq, gateway. Balanced no tiene `gatewayPreferred` para esa tarea.
- Advanced pesado: gateway, local, Groq. Custom puede ordenar su proveedor preferido.
- `CHAT_MIRAI_MODEL` o `model` explícito: un único destino Groq; no hay fallback a gateway. `CHAT_MIRAI_ROUTER_MODEL` fuerza Groq para clasificador. `CHAT_MIRAI_MODEL` también puede fijar transcript_analysis.
- Gateway requiere enabled, variant, credencial, política permitida, capacidad y catálogo. Máximo tres destinos. `advanced.fallback:false` conserva solo el primero.
- `mirai_vision` requiere switch gateway.vision para gateway; Groq puede seguir siendo ruta de visión si permitido. `pfm_vision` y `mirai_web` no van al gateway.

## Escenarios solicitados

| Evento | Comportamiento observado / código | Clasificación |
|---|---|---|
| Groq saturado o 429 | Reintentos propios; siguiente destino del plan si `rate` | REPRODUCIDA EN LABORATORIO (429/503 simulados) |
| 413 | Se vuelve `invalid`, se detiene; no busca modelo mayor | REPRODUCIDA EN LABORATORIO |
| Contexto excedido 400 | `invalid`; tampoco fallback | REPRODUCIDA EN LABORATORIO |
| Presupuesto tokens operación | `BudgetExceeded` antes del router | REPRODUCIDA EN LABORATORIO |
| OpenRouter disponible | Solo se prueba si está en plan y falla destino previo recuperable | REPRODUCIDA EN LABORATORIO |
| OpenRouter deshabilitado | No aparece en plan | REPRODUCIDA EN LABORATORIO |
| OpenRouter sin saldo 402 | `credits`, admite fallback a siguiente destino permitido; economy puede ya estar al final | REPRODUCIDA EN LABORATORIO (gateway primero) |
| 403 budget/quota | `budget`, fallback; otro 403 forbidden no | REPRODUCIDA EN LABORATORIO para budget |
| Presupuesto mensual agotado | Reserva rechazada sin petición pagada; puede continuar en Groq/local si están después | REPRODUCIDA EN LABORATORIO; transacción SQL real pendiente |
| Modelo sin tools/imágenes | Automático gateway filtra catálogo; custom nombrado omite needs; rechazo HTTP400 no recupera | REPRODUCIDA EN LABORATORIO |
| Configuración fuerza proveedor | Override modelo Groq único; custom preferencia admite fallbacks si habilitados | REPRODUCIDA EN LABORATORIO |
| Varias rondas | Cada request acumula entrada y costo; op monetaria compartida | CONFIRMADA EN CÓDIGO |
| Límite de herramientas | Loop limita rondas, no número total de tool calls; módulo máximo tres | REPRODUCIDA EN LABORATORIO para rondas/tools |
| Datos obtenidos sin cupo para redactar | Conserva resultBlocks/recordLinks y texto de respuesta parcial | CONFIRMADA EN CÓDIGO; gate integrado pendiente |
| Cancelación | No retry ni fallback tras aborto; timeout por llamada y turno | REPRODUCIDA EN LABORATORIO y regresión dirigida |
| Streaming ya emitido | Error parcial impide fallback para no duplicar texto | CONFIRMADA EN CÓDIGO y regresión de transporte |

`ai-client.js`: timeout predeterminado 25 s, dos intentos, demora 1.2 s. Con `respectRateLimit` y Retry-After espera entre 15 y 30 s. No se modela una cuota TPM universal del proveedor: hay control de tasa por usuario en MirAI y reacción al 429. No trasladar una afirmación de TPM de un comentario a una garantía del servicio.

Circuitos: Ollama tres fallas/60 s; runtime registra otros tres/120 s. `planRoute` consulta circuito local y gateway, no Groq. El plan tampoco reelige fuera de sus destinos después de error. Los errores auth/privacy/forbidden/invalid no son una señal para enviar datos a otro servicio.

## Observación local y pendientes

**CONFIRMADA EN CONFIGURACIÓN EFECTIVA**, limitada a presencia en archivos: [local-config-presence.json](evidence/local-config-presence.json). En `.env` hay valor para GROQ_API_KEY y CHAT_MIRAI_ROUTER_MODEL; no para CHAT_MIRAI_MODEL ni MIRAI_CONTEXT_PROFILE ni AI_CREDENTIAL_KEYS. El valor literal y la identidad de proveedor no se publican. `present:false` significa vacío o ausente; no acredita un booleano operativo falso. No leer esos datos como configuración del contenedor/API ni como saldo.

**PENDIENTE DE VERIFICACIÓN**: configuración SQL efectiva por empresa, credenciales cifradas disponibles en el proceso, catálogo realmente disponible, políticas ZDR aceptadas por proveedor, saldo, consumo mensual y cuotas. No se accedió a una base compartida ni se llamó al proveedor. MI01 debe capturar una vista administrativa sin secretos del plan efectivo y motivo de descarte por destino antes de tocar configuración.

Para USD 5–10/mes: conservar reservas y scopes existentes; funciones deterministas siguen sin costo. Medir p50/p95 tokens y costo por tarea en modo simulado; no prometer un número de consultas por mes con precios no verificados. El agotamiento de dinero debe producir respuesta parcial o alternativa autorizada, no rebajar privacidad ni aumentar límites automáticamente.
