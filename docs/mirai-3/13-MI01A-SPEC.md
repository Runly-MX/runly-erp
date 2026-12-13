# MI01-A — Context Admission, Token Accounting & Typed Stop Reasons

Fecha: 2026-12-12. Implementación funcional local, sin despliegue. MI00 se conserva como evidencia histórica; esta especificación sustituye únicamente sus descripciones de admisión y diagnóstico que se enumeran abajo. MI01-B/C/D y MI02–MI14 no se implementaron.

## Arquitectura implementada

```mermaid
flowchart TD
  A[Home / Chat / panel / mención / helper de módulo] --> B[Operación monetaria existente + ledger técnico compartido]
  B --> C[Context Builder: partes obligatorias y contexto secundario]
  C --> D[Compactación determinista de duplicados exactos]
  D --> E[Estimador único del payload lógico]
  E --> F[Plan de proveedores existente]
  F --> G[Admisión pura contra candidato y límites administrativos]
  G -->|rechazo| H[Causa tipada y resultados ya disponibles]
  G -->|admitido| I[Reserva monetaria existente si aplica]
  I --> J[Revalidar política y empresa antes de cada intento]
  J --> K[Reserva técnica sin contenido y dispatch]
  K --> L[Transporte / streaming / retry existente]
  L --> M[Uso reportado o desconocido + causa final]
  M --> N[chatMiraiRun.context y aiCalls existentes]
```

Las nuevas piezas son [ai-stop.js](../../apps/api/src/services/ai/ai-stop.js) y [context-admission.js](../../apps/api/src/services/ai/context-admission.js). No dependen del selector de modelos ni consultan una base. El router consume su contrato; el Context Builder y el loop utilizan el mismo estimador. No se añade transporte MCP, panel, tokenizer, dependencia, tabla ni migración.

## Contrato de interrupción v1

`stopDiagnostic(reason, fields)` produce solo campos permitidos y valores numéricos válidos; no copia `message`, prompts, argumentos, documentos ni propiedades arbitrarias de un error.

Razones definitivas de esta subfase, 22:

```text
completed context_window request_input operation_input output_limit
tool_round_limit tool_limit monthly_budget operation_budget
provider_credits provider_budget rate provider_unavailable
unsupported_capability payload_too_large timeout cancelled
privacy_restricted permission_denied configuration_error
invalid_request internal_error
```

`provider_budget` es adicional al mínimo solicitado: una cuota/presupuesto de la llave del proveedor no demuestra agotamiento del presupuesto mensual de Runly. HTTP 402 de créditos y HTTP 403 de presupuesto conservan su `failure` histórico para routing, pero tienen diagnósticos distintos del `BudgetError` local.

| Campo | Semántica / audiencia |
|---|---|
| stopReason, stage, origin | Causa, capa y origen del rechazo; administración y pruebas |
| recoverable, retryable, fallbackEligible | Posibilidades declaradas, sin ejecutar recuperación nueva. Fallback sigue sujeto al plan, privacidad y cancelación. Tras texto parcial se deniega repetición |
| partialResultsAvailable | Tarjetas/resultados ya obtenidos; no crea handles ni reanudación |
| provider, task, round | Identificadores acotados; nunca endpoint, clave ni prompt |
| estimatedInputTokens, reservedOutputTokens | Estimación de entrada y tope de salida reservado; no consumo real |
| operationInputUsed, operationInputRemaining | Trabajo técnico acumulado, incluidos intentos enviados repetidamente |
| applicableLimit, reductionNeededTokens | Límite concreto que falla y reducción necesaria cuando se conoce |

`AiStopError` es el rechazo local tipado. Los errores del transporte conservan `AiClientError.failure`, `status`, `charged` y `attempts`; añaden `.stop`. El contrato público de estados/SSE no se sustituye. `publicStop` permite proyectar solo razón y existencia de resultados; en esta entrega el usuario recibe texto breve mediante `stopText/turnErrorText`, y la evidencia detallada permanece en telemetría. No se añadió un botón de continuar, cambiar modelo o reintentar.

## Medición

`estimateRequest` y `estimateRequestTokens` comparten el mismo cálculo: caracteres UTF-16/3, overhead de mensajes, contenido, tool calls, tool_call_id/name, JSON de la lista de herramientas realmente enviada, tool_choice, modo JSON y asignación fija de 1,600 tokens estimados por imagen. La longitud de base64 no se convierte en tokens de texto. No es tokenización exacta del proveedor.

`sections` distingue instrucciones, mensaje/historial, resultados, llamadas a herramientas, imágenes, definiciones y formato. El informe del Context Builder además conserva sus secciones de memoria, referencias, recientes y recuperación. Los fragmentos documentales de una herramienta cuentan como resultados, no se vuelven a sumar en otra sección.

Se mide **después** de compactar, sobre el mismo contenido y herramientas que recibe `chatComplete`. Los esquemas habilitados por `use_module` entran en la medición de la ronda siguiente. El informe inicial no pretende describir el tamaño de todas las rondas: `context.admission.entries` muestra cada intento real. Se preservan `normalizeUsage` y detalles reportados de entrada/salida/razonamiento/cache; los desconocidos siguen siendo null. Razonamiento reportado dentro de completion no se suma de nuevo a total.

## Ledger y operación monetaria

Una operación tiene ID técnico opaco, una única reserva monetaria existente y un `tokenBudget` compartido por clasificación, chat y visión. La ruta antigua `describe_image/read_attachment` propaga opcionalmente operación, medidor y cancelación al servicio de visión; PFM conserva proveedor/modelo y comportamiento de sus otras llamadas.

| Estado técnico | Registro |
|---|---|
| Estimación/preview | Sin consumo ni reserva monetaria por sí misma |
| reserved | Reserva de trabajo técnico pendiente de dispatch |
| dispatched | Se mueve pendiente a entrada acumulada una sola vez, inmediatamente antes de fetch |
| rejected | Admisión fallida, sin consumo de proveedor |
| completed | Hay respuesta y uso reportado |
| usage_unknown | Hubo envío/respuesta sin uso utilizable; no equivale a cero |
| failed/cancelled | Conserva entrada despachada y uso conocido/desconocido |

`begin/dispatch/finish` son idempotentes en dispatch y finish; el ledger reserva pendientes sin await entre comprobación y reserva. Las llamadas concurrentes que comparten la misma operación se serializan mediante WeakMap para evitar múltiples reservas monetarias o carreras de gasto. Operaciones distintas conservan ledgers separados. No se cambia el advisory lock, CHARGE_SQL, presupuesto mensual, cuotas ni conciliación de `budget.js`.

Cada retry/fallback **ya existente** vuelve a contar el payload enviado como trabajo técnico; no se trata como la misma entrada gratis. Un rechazo local del primer envío no registra una llamada monetaria. Si un intento anterior pudo llegar al proveedor, `charged` atraviesa el rechazo local posterior: se conserva su costo incierto y no se devuelve automáticamente el dinero. El antiguo `callCount/estimatedInputTokens` agregado sigue siendo compatible; para contar envíos reales se usa `context.admission.dispatched`, no el número de invocaciones lógicas que pudieron ser rechazadas.

Las entradas no contienen payload y se acotan a 128 por operación, con contador de omitidas. Los límites actuales de entrada y ejecución hacen que normalmente haya muchas menos.

## Admisión y salida

`evaluateAdmission` es puro. Evalúa cancelación/política, configuración numérica, límite administrativo de entrada, acumulado de la operación, salida, capacidades conocidas y ventana del candidato incluyendo **entrada + salida reservada**. Devuelve admitted, causa, límite, reducción requerida y si la capacidad del modelo es conocida.

No se aumentaron los perfiles: reduced 4k/12k, standard 8k/24k, extended 16k/48k. Se elimina la tolerancia implícita de 1.5× del antiguo `createOperationBudget.admit`. La salida conserva los topes existentes por superficie y el clamp administrativo del router; no se impone el tope Home de 1,000 a un helper de módulo que ya pedía 1,200. La ventana y salida declaradas del modelo candidato se comprueban cuando existen.

Gateway utiliza su entrada de catálogo. Groq puede asociarse a la misma entrada cuando coincide exactamente el model ID; overrides desconocidos y Ollama se declaran `modelCapacityKnown:false`. No se inventa la ventana de un modelo local a partir de un comentario ni se contactan proveedores para descubrirla. Un modelo mayor no puede eludir límites administrativos ni monetarios.

En MI01-A un rechazo de admisión no hace que el router pruebe otro destino. HTTP 400 de contexto reconocido sigue con `failure:invalid` para conservar el comportamiento de fallback, pero tiene `stopReason:context_window`. HTTP 413 se clasifica como payload_too_large: no presupone que sea contexto ni decide por sí solo usar otro proveedor. Validación de capacidades también se aplica al modelo custom que el plan había permitido sin revisar needs.

## Compactación segura

- Eliminar instrucciones de sistema consecutivas exactamente idénticas; nunca modificar su contenido.
- Eliminar definiciones exactamente iguales de la misma herramienta. Dos schemas distintos con el mismo nombre son configuration_error.
- En Home, `requiredTools:true` mantiene todas las herramientas necesarias, memoria activa y referencias completas. Si no caben, rechaza; no oculta herramientas y después las reintroduce sin contarlas.
- El contexto secundario puede quedar fuera completo, con contadores de descarte. En el modo estricto no se corta un mensaje histórico, referencia ni fragmento documental a mitad de un identificador.
- Se conservan las parejas tool_call/tool_result. El router no elimina resultados grandes para conseguir pasar admisión.

El lector de documentos y `clampToolResultFor` conservan sus límites anteriores. Eliminar ese recorte, introducir conjuntos/handles o recuperar resultados fuera del cliente corresponde a MI01-C/MI08. Sí se asegura que una interrupción nueva no descarte tarjetas, vínculos o propuestas ya producidos por el turno. Los permisos y la confirmación de propuestas siguen aplicándose.

## Privacidad y observabilidad

Las clases documents/financial/images/transcripts conocidas se propagan de herramientas y de referencias/contextos existentes. En Home las referencias se tratan conservadoramente como posibles documentos. Los stamps de fuentes de Chat/panel pueden conservar etiquetas de clase, sin introducir memoria avanzada ni cambiar los guards de permisos. Historial restringido no se usa como contenido. No hay clasificación retroactiva infalible de texto antiguo sin procedencia; ese límite se mantiene explícito.

Antes de cada envío, incluidos reintentos demorados, se consulta frescura y política crítica y se comprueba la empresa vinculada a la operación. Un cambio de empresa, apagado o endurecimiento de privacidad interrumpe antes del fetch. Los guards existentes de archivo/registro/módulo/área y los gates de propuestas no se sustituyen.

El transporte no incluye el cuerpo completo de un error del proveedor en el mensaje público. Solo lo examina temporalmente, acotado, para clasificar. Los diagnósticos nuevos tienen allowlists y contadores; no registran queries, documentos, argumentos, claves, endpoints ni variables de entorno. Las columnas existentes context/aiCalls admiten los datos adicionales: no hay migración.

## Contrato disponible para MI01-B

MI01-B puede llamar `evaluateAdmission` con la misma medición, límites administrativos, acumulado y candidato alternativo, sin duplicar la lógica. Debe preservar privacidad, empresa, salida reservada, costo incierto, cancelación y no repetición de texto emitido. `fallbackEligible` es información; no es autorización para ampliar el plan ni comprar tokens. Selección avanzada, recuperación/handles y panel siguen fuera de esta entrega.

## Reproducción y rollback

```powershell
node scripts/mirai-mi01a/verify.mjs
node scripts/mirai-mi01a/profile.mjs
pnpm check:privacy
```

Las pruebas usan proveedores simulados; perfilado son payloads sintéticos guionados. `--write` en verify actualiza solo la evidencia MI01-A y comprueba hashes antes/después. No regenerar las evidencias históricas MI00 para ocultar cambios de comportamiento.

Rollback: revertir el commit funcional MI01-A propio, conservando MI00 y evitando incluir cambios concurrentes. No hay datos que migrar, configuración empresarial que restaurar ni dependencia que desinstalar. La reversión volvería a habilitar la tolerancia 1.5×, mensajes genéricos y las brechas de medición documentadas; debe revisarse como decisión consciente, no ejecutarse automáticamente.
