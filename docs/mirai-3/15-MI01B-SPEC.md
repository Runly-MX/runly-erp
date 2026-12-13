# MI01-B — Adaptive Model Routing, Capability Awareness & Safe Recovery

Fecha: 2026-12-13. Implementación local verificada con proveedores simulados; configuración efectiva, UI y servicios de una instancia real pendientes. Reutiliza [MI01-A](13-MI01A-SPEC.md), su estimador, ledger, causas, compactación y reservas. No implementa fases posteriores a B.

## Arquitectura antes y después

Antes: Context Builder reducido → plan por perfil/pin → admisión MI01-A contra primer candidato → transporte; cualquier rechazo local impedía alternativas. Los 400 conocidos de contexto/capacidad seguían como invalid sin recuperación. Groq registraba circuito, pero el plan no lo consultaba.

```mermaid
flowchart TD
  A[Consulta estructurada suficiente] --> B[Backend determinista existente, sin proveedor]
  C[Home / Chat / visión / helper] --> D[Operación y ledger existentes]
  D --> E[Política de contexto: origen y límites estrictos]
  E --> F[Contexto autorizado completo, selección secundaria explícita]
  F --> G[Compactar duplicados exactos y medir payload real]
  G --> H[Requisitos observables y declaración de complejidad]
  H --> I[Plan por perfil / preferencia / pin / capacidad]
  I --> J[Evaluar candidato con evaluateAdmission]
  J -->|no compatible| I
  J -->|compatible| K[Reserva monetaria existente si aplica]
  K --> L[Revalidar empresa, usuario, política, plan, cancelación e intentos]
  L --> M[Dispatch único y ledger técnico]
  M -->|respuesta| N[Uso reportado o desconocido, resultado y diagnóstico]
  M -->|error tipado| O[Decisión de recuperación acotada]
  O -->|permitida| I
  O -->|denegada| P[Causa precisa y resultados existentes]
```

El diagrama representa recorrido acotado por la lista sin ciclos, no replanteo ilimitado. El router nunca ejecuta herramientas: cambia el transporte conservando mensajes, tool_call IDs, resultados y schemas de la ronda. La misma operación conserva dinero, entrada acumulada e intentos entre clasificación, chat, visión y rondas.

## Contratos y selección

[adaptive-routing.js](../../apps/api/src/services/ai/adaptive-routing.js) exporta `requestRequirements`, `candidateCapabilities`, `evaluateCandidate`, `contextPolicy`, `recoveryDecision` y la proyección sanitizada del destino. La admisión numérica sigue delegada a `evaluateAdmission` de MI01-A; no se implementa un segundo ledger.

`runTask({ requirements })` acepta información del código servidor: `advancedReasoning`, `crossModulePlanning`, `structuralComplexity` (entero >=3 activa selección avanzada), `minOutputTokens`, `multimodal`. No debe copiarse directamente desde JSON libre del usuario ni del modelo. Herramientas, JSON, imágenes y streaming se derivan del payload/callback realmente enviados. No se llama otro modelo para escoger destino ni se buscan palabras del prompt. Los futuros MI03/MI07 pueden declarar complejidad mediante este contrato.

| Selección | Regla |
|---|---|
| Determinista | Home Query conserva ejecución estructurada existente; 10k filas no causan una llamada por fila ni exigen otro modelo |
| Perfil | Mantiene economy/balanced/advanced/custom y las preferencias por tarea existentes |
| Preferencia de tarea | `advanced.tasks[task].provider/model` ordena candidatos como antes; no es por sí sola pin |
| Anticipada | Con `advanced.routing.adaptive:true` y requisito avanzado, gateway autorizado primero; con variant=openrouter puede ir directamente a OpenRouter. El perfil advanced existente también conserva su selección directa |
| Capacidad | Antes de enviar, descarta incompatibilidad conocida, salida insuficiente o clases no autorizadas; evalúa el siguiente candidato permitido sin gastar el intento descartado |
| Recuperación | Un intento falló y su causa admite otra ruta; se mantienen la operación y el transcript ya ejecutado |
| Pin | Modelo de caller/env, `advanced.fallback:false` o nueva tarea `pinned:true` restringe la lista; ningún requisito avanzado lo ignora |

Precio, disponibilidad y allowedModels proceden del catálogo/snapshot existentes; los precios no se consultan externamente. Se incluye entrada + reserva de salida al elegir gateway. Modelo custom nombrado también se comprueba en dispatch; uno pinned no disponible en snapshot no se sustituye silenciosamente. Presupuesto monetario se decide de forma autoritativa con la reserva existente antes del envío, no con un saldo imaginado por el plan puro.

## Capacidad conocida, incompatible y desconocida

Se usa entrada exacta de catálogo del gateway; Groq conserva la asociación exacta de ID usada en A. Configuración fiable opcional para Groq/Ollama: `advanced.modelCapabilities`, lista acotada de `{ provider, model, contextMax?, outputMax?, tools?, structured?, vision?, streaming?, multimodal?, reasoning? }`. No se infiere capacidad del nombre/familia; no se sondean proveedores. Un booleano omitido es desconocido, no true.

- Conocida incompatible: rechazo de capacidad/ventana/salida antes de fetch/reserva de pago y selección de alternativa permitida.
- Desconocida externa con herramientas, structured output o streaming requeridos: rechazo; el texto simple puede probarse dentro de topes estrictos, con ventana desconocida declarada.
- Modelo local heredado: un intento inicial acotado en su posición configurada puede probar herramientas desconocidas. No se usa capacidad desconocida para justificar una recuperación externa ni para ampliar su entrada por encima de la preferencia original.
- PFM y visión MirAI conservan su primer transporte heredado de imágenes/JSON, incluso con modelo sin metadatos; es prueba de compatibilidad inicial, no certificación de capacidad. Una capacidad false sí rechaza, y la recuperación exige un candidato conocido. PFM conserva proveedor/modelo y validación de recibos.

La ventana desconocida nunca se publica como certificada. Estas excepciones de compatibilidad deben revisarse y declararse en MI01-D/E; un panel completo no forma parte de B.

## Contexto adaptable y límites

Perfiles sin cambios: reduced 4k/12k, standard 8k/24k, extended 16k/48k. La tolerancia 1.5× no vuelve.

| Origen | Tratamiento |
|---|---|
| Default o preferencia económica sin opt-in | `default_strict`; reduced sigue admitiendo 4k |
| Perfil de empresa/instancia explícito `advanced.contextProfile` | `explicit_profile`, estricto; una compañía no puede levantar el perfil de instancia |
| `MIRAI_CONTEXT_PROFILE` válido del servidor | Explícito y estricto |
| `routing.adaptive:true` + `contextMode:adaptive`, sin perfil explícito | `authorized_preference`; permite `adaptiveInputTokens` (default de política 16k), solo cuando se guarda expresamente el opt-in |
| Presupuesto de operación | Siempre el original del perfil; reduced sigue 12k aunque el candidato admita millones |
| Ledger de caller sin perfil, con límite específico | Su límite menor se conserva; el router no lo trata como preferencia |
| Salida administrativa | Clamp existente de maxOutputTokens y mínimo requerido; un modelo mayor no lo elude |
| Empresa, privacidad, dinero, circuitos | Siempre estrictos |

Para configuración custom de empresa se intersectan adaptabilidad de instancia y compañía, modo estricto y mínimos de ceilings/intentos; se conserva el presupuesto y cuota actuales. El modelo no puede autorizar estos cambios.

Home conserva las piezas autorizadas del turno y construye una sola vez contra el techo autorizado, acotado además por el trabajo restante. No intenta restaurar contenido desde una respuesta truncada ni consulta una referencia sin autorización. La prueba real del builder/loop cubre una entrada >4k que llega directamente al gateway compatible y la misma entrada con perfil explícito que se rechaza. Contextos secundarios excluidos en strict, truncamientos antiguos de documentos/tools y límites de carga de historial no se recuperan mágicamente: esos límites y ResultSets pertenecen a MI01-C/MI08. Cambiar destino dentro de la misma ronda conserva exactamente el transcript medido; no repite extracción ni herramientas para «reconstruir».

## Matriz de recuperación implementada

| Causa | Decisión |
|---|---|
| context_window confirmado por proveedor | Como máximo un cambio adicional por operación, solo candidato que pase admisión. Un segundo error de contexto termina; no ciclos |
| Ventana/capacidad conocida insuficiente antes de enviar | Selección de capacidad sin llamada inútil, limitada a los destinos del plan |
| unsupported_capability reconocido / 404 de modelo | Alternativa con capacidad conocida y permitida |
| rate, provider_unavailable, timeout de transporte | Alternativa acotada; costo incierto conservado. Un deadline/cancelación del caller nunca recupera |
| provider_credits, provider_budget | Alternativa permitida sin cambiar scope de credenciales |
| monthly_budget | Se bloquean destinos de pago para el resto de la operación; solo alternativas no pagadas por Runly y autorizadas |
| request_input, operation_input | Compactación exacta ya aplicada; si sigue sin caber, parar. No reiniciar ledger ni elevar límite ERP |
| operation_budget | Parar, no ampliar ni reiniciar reserva |
| payload_too_large / 413 genérico | Parar; no demuestra que pagar otro modelo lo resuelva |
| invalid_request / 400 ordinario | Parar; no escalar, no penalizar circuito |
| privacy_restricted, permission_denied, configuración inválida | Parar tras fallo de envío/guard. Un descarte de privacidad previo al primer envío puede seleccionar otro candidato explícitamente autorizado |
| cancelled / texto de stream ya emitido | Sin retry ni segundo destino; preservar respuesta parcial/tarjetas |

No hay recuperación que repita escritura/propuesta/aprobación/acción empresarial. Las pruebas usan una herramienta de efecto simulado ejecutada una sola vez y comprueban el mismo tool_result en la segunda generación. Esto no implementa CRUD ni idempotencia empresarial nueva.

## Intentos, dinero y concurrencia

`advanced.routing.maxAttemptsPerCall` default 3, techo 3; `maxAttemptsPerOperation` default 24, techo 24. Pueden reducirse. El contador compartido aumenta inmediatamente antes del fetch efectivo; rechazos sin envío no consumen intentos. La lista acotada tiene hasta tres proveedores sin volver al anterior dentro de una llamada. Los envíos de rondas posteriores conservan su presupuesto global. Cancelación se comprueba también después de esperas y guard async.

Gateway tiene un solo intento de transporte por llamada; se evita multiplicar retry cliente × router × ronda y reservar dinero para un único intento mientras se gastan varios. El último proveedor no pagado mantiene como máximo el retry histórico permitido, sujeto al contador compartido y ledger. Tool rounds y timeout interactivo conservan sus propios topes. No se toca SQL monetario, locks, claves, cuotas ni liquidación. Costo incierto de timeout/5xx sigue cargado; las llamadas rechazadas antes de dispatch no inventan uso real.

La cola por objeto de operación de A serializa llamadas concurrentes que comparten reserva. Los tests comprueban una reserva, costo incierto y un máximo compartido de dos envíos bajo tres invocaciones concurrentes. Certificación transaccional real de presupuesto queda para una ventana de DB coordinada.

## Guardas y procedencia

Antes de cada envío: ensureFresh, configuración crítica (ahora incluye todos los settings no secretos), empresa actual, clase de tarea y todas las clases conocidas, destino aún planificable/circuito, autorización de la operación, cancelación, contadores y admisión. `ensureFresh:false` bloquea el envío: no usa una política cuya vigencia no pudo verificarse.

Home captura guard de identidad/permisos antes de preparar piezas y lo lleva a clasificación/chat/visión. Chat usa el resolver scoped por empresa y compara usuario, empresa, permisos y membresía. Revocación del fingerprint bloquea el próximo dispatch. Helpers pueden propagar `revalidate`; helper de módulo heredado sin procedencia completa bloquea cambio externo de destino. El router también admite `revalidate` de un caller servidor confiable. Las ejecuciones de fondo sin usuario conservan la responsabilidad de proporcionar su autorización de servicio; no se crea una identidad ficticia.

Historial sin etiquetas suficientes se marca `unknownHistory`: no puede ampliar exposición externa al recuperar hacia otro proveedor. Home con historial reciente/retrieved/digest adopta esa marca conservadora. Los documentos/finanzas/imágenes conocidos conservan la intersección de políticas. No se pretende clasificar retroactivamente texto privado arbitrario. La vigencia de permisos sigue dependiendo de la frescura del resolver existente; no se reemplaza su cache ni se certifican revocaciones productivas sin entorno real.

## Diagnóstico y configuración heredada

`operation.selection/v2`, conservado por `runUsageColumns` en el JSON existente, contiene perfil, override categórico, modo, origen/límites de contexto, requisitos booleanos/números, disponibilidad por proveedor, destinos considerados/descartados, causa, destino elegido, intentos acumulados y outcome. Ledger y stop contienen trabajo y presupuesto técnico restante; reserva/costo monetario permanecen en las columnas/ruta existentes. Considered se acota a 24 entradas por invocación; ledger a 128 por operación. No se serializa el target completo, nombres custom, endpoints, claves, cuerpos, documentos, prompts, argumentos ni mensajes de errores de autorización.

| Override / configuración | Compatibilidad y migración |
|---|---|
| CHAT_MIRAI_MODEL | Pin Groq para chat; también afecta transcript_analysis cuando falta su override propio. Diagnóstico legacy_env_pin; impide OpenRouter aun si hay complejidad |
| CHAT_MIRAI_ROUTER_MODEL / CHAT_MIRAI_WEB_MODEL | Pins de clasificación / web |
| BUILDER_DRAFT_MODEL / HELP_ASSISTANT_MODEL | Pins de sus tareas |
| PFM_VISION_MODEL | Pin de recibos PFM; para mirai_vision es preferencia de modelo Groq, no pin de proveedor |
| MIRAI_VISION_MODEL | Pin de visión MirAI |
| CHAT_TRANSCRIPT_ANALYSIS_MODEL / LEDGER_IMPORT_MODEL | Pins de sus tareas; LEDGER_IMPORT_BASE_URL conserva el endpoint existente |
| OLLAMA_MODEL_LIGHT/HEAVY, GROQ_BASE_URL, OLLAMA_BASE_URL | Selección de modelo/conexión existente; no evidencian capacidades |
| Caller model | caller_pin, siempre preservado |
| custom task provider/model | Preferido como antes; pinned:true permite fijarlo explícitamente |
| fallback:false | Un solo destino, sin eludirlo por capacidad ni recovery |

Migración administrativa propuesta, nunca ejecutada aquí: inventariar presencia del override sin imprimir valor; decidir si el pin es intencional; si se desea automatic, retirar el override mediante gestión de configuración del propietario, guardar preferencias por tarea y capacidades verificadas, habilitar gateway/variant/key/budget/allowedModels/ZDR y, si procede, el opt-in adaptable sin perfil explícito estricto. Probar configuración sintética primero y verificar diagnóstico en MI01-D. No se modificó .env ni fila SQL de empresa.

## Reproducción, compatibilidad y rollback

```powershell
node scripts/mirai-mi01b/verify.mjs
node scripts/mirai-mi01b/profile.mjs
pnpm check:privacy
```

`--write` conserva únicamente evidencia MI01-B. El perfil carga en memoria router y plan originales de `5a8b88cf0` mediante git show, con transporte/catálogo/settings/estimador actuales compartidos y el mismo runtime simulado. Es comparación pareada del cambio de routing, no despliegue completo de una versión histórica. Los percentiles miden plan puro y evaluación local de candidatos; excluyen DB, cola, red, respuesta simulada, builder e inferencia. Precios teóricos proceden del catálogo local y no son gastos ni ahorros demostrados.

Cambios deliberados de compatibilidad: recuperación de 400 conocidos, rechazo de custom sin evidencia para herramientas, circuitos Groq efectivos, paid retry único, identidad revalidada donde existe resolver y bloqueo de expansión por historial desconocido. Conserva status/failure públicos, SSE, propuestas, PFM y helpers. No hay dependencia, tabla, migración, servicio o panel nuevo.

Rollback de comportamiento adaptable: mantener adaptive:false/contextMode:strict. Para desactivar toda recuperación nueva, fallback:false conserva un solo destino, pero no replica todos los detalles anteriores. Rollback exacto: revertir exclusivamente commits funcionales B propios y sus pruebas transformadas, después de coordinar cambios posteriores; conservar documentación histórica y trabajo ajeno. No ejecutarlo automáticamente. No hay datos migrados que restaurar.

Pendiente MI01-C: ResultSet mínimo estable, preservación completa fuera del contexto, paginación, referencias autorizadas, TTL/revocación y conjuntos exactos para futuras propuestas. No introducir todavía CRUD nuevo ni planner completo.
