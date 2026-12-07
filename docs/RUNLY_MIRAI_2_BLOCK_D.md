# MirAI 2.0 — Bloque D: AI Gateway, presupuesto, proveedores y administración

Estado: completo en local, sin publicar. Una migración nueva, sin aplicar a bases compartidas. Fecha: 2026-12-06.
Spec: `docs/superpowers/specs/2026-12-06-mirai-block-d-gateway-design.md`.
Plan: `docs/superpowers/plans/2026-12-06-mirai-block-d-gateway.md`.
Antecedente: Home 3, Bloques A-C (`docs/RUNLY_HOME_3_CONVERSATIONAL_C0.md` §17-19).

La IA avanzada sigue siendo opcional. Sin proveedor generativo, Runly conserva todas sus funciones: consultas nativas, historial, memoria, archivos y OCR. Groq y Ollama siguen como estaban. El Gateway es un tercer proveedor lógico con dos variantes, OpenRouter y Vercel AI Gateway. Nunca es obligatorio. Durante el desarrollo no se gastó ningún crédito: todas las pruebas usan simuladores en loopback y datos sintéticos.

## 1. Commits

| SHA | Contenido |
|---|---|
| `c9fb62d3e` | Spec y plan. |
| `f74b9698d` | D1+D2: adaptador del Gateway (endpoints oficiales fijos, override solo en loopback para pruebas, campos ZDR, costo reportado, proveedor efectivo, consulta de saldo y catálogo sin inferencia), catálogo curado con dinero entero y `ai-client` con dialecto gateway, sin redirecciones, clases de falla e intentos posiblemente cobrados. |
| `d058f517a` | D3+D4+D6+D7: router multiproveedor con plan determinista, presupuesto con reservas, credenciales cifradas, ajustes de instancia, políticas de privacidad y la migración `20270204000000_ai_gateway_budget`. |
| `db61929a5` | D5+D6: API de administración, reporte de consumo, jobs del worker (barrido y conciliación) y dominio `aiAdmin` del SDK. |
| `9947d77e5` | UI «MirAI e IA» (Básico, Avanzado, Consumo). |
| (este cierre) | Correcciones encontradas por la E2E, mensaje de indisponibilidad con su causa, documentación. |

## 2. Arquitectura

```
función (MirAI, ayuda, transcripciones, importación contable, borradores)
  -> ai-router.runTask(task, operation?)
       -> ai-runtime.plan(task)            ajustes + snapshot + llaves + circuitos (caché 30 s)
            -> ai-route-plan.planRoute     perfil, capacidad, privacidad -> hasta 3 destinos
       -> por destino, en orden:
            Ollama / Groq   chatComplete (gratis para el presupuesto de Runly)
            Gateway         budget.reserve (una vez por operación) -> chatComplete(dialect gateway)
                            -> budget.charge (estimado, reportado, incierto) -> settle
```

- **Adaptador (D1).** `services/ai/gateway/gateway-variants.js`. Orígenes oficiales fijos: `https://openrouter.ai/api/v1/...` y `https://ai-gateway.vercel.sh/v1/...`. Ninguna URL viene de la UI ni de la base. `redirect: "error"` en todas las llamadas. `AI_GATEWAY_LOCAL_OVERRIDE_URL` solo se acepta si es `http://127.0.0.1` o `http://localhost` (pruebas). Diferencias por variante:
  - OpenRouter: `provider: { zdr, data_collection: "deny" }`, `X-Title: Runly` y `usage.cost`.
  - Vercel: `providerOptions.gateway.zeroDataRetention`; el costo llega después por `/v1/generation`.
  - No se envía `require_parameters`: OpenRouter excluiría proveedores que ignoran un parámetro opcional como `temperature`.
- **Catálogo (D2).** `model-catalog.js`, versión `2026-12-06`: 9 modelos con ID y precio verificados por variante, en tres niveles (económico, estándar, avanzado). Los precios son enteros en pico-USD por token y los costos son micro-USD (`BigInt`). La verificación lee el catálogo público, sin clave, y guarda un snapshot solo de los ID curados. Un modelo nuevo nunca se adopta. Un modelo ausente queda «no disponible». Un precio mayor queda «precio cambió» y se usa el mayor de los dos. Un snapshot solo juzga a la variante de la que se leyó.
- **Router (D3).** `ai-route-plan.js` es puro y determinista: ningún modelo elige proveedor.
  - Perfiles:
    - Económico: local, Groq y al final el Gateway.
    - Equilibrado: el Gateway primero solo en tareas pesadas `gatewayPreferred` (transcripciones, importación contable, borradores).
    - Avanzado: el Gateway primero en tareas pesadas.
    - Personalizado: proveedor y modelo por tarea.
  - Respaldo:
    - Ollama: ante cualquier falla.
    - Groq y Gateway: solo ante `rate`, `server`, `timeout`, `network`, `credits`, `budget` y `model`.
    - Nunca tras cancelación ni error de autenticación, y nunca fuera del plan, que ya aplicó la privacidad.
    - Como máximo 3 destinos; el último hace hasta 2 intentos y los anteriores 1.
  - Sin ruta, un mensaje claro: «No hay un proveedor…», la política de privacidad, «IA desactivada» o el presupuesto agotado.
  - Se conservan las optimizaciones del Bloque C: clasificador por reglas y Context Builder; el Home nativo sigue sin llamadas generativas.
  - Sin runtime (pruebas, scripts), el comportamiento es exactamente el anterior al Bloque D.
- **Presupuesto (D4).** `budget.js`, mensual por instancia y en la zona horaria del presupuesto.
  - `reserve` toma `pg_advisory_xact_lock(hashtext('ai_budget:'||periodo))`, suma lo comprometido e inserta la reserva, o falla con `exhausted`.
  - Una operación reserva una sola vez para todas sus rondas: la entrada de la operación según el Context Builder más rondas × salida máxima, o rondas × peor llamada. Cada llamada se compara con lo que queda.
  - Incierto: timeout, red, 5xx, cancelación o error dentro de un 200 cuentan el peor caso de la llamada. Los rechazos previos a la inferencia (401, 402, 403, 404, 429) no se cobran.
  - Lo incierto nunca se libera solo.
  - El barrido del worker pasa a `uncertain` las reservas abandonadas más de 15 minutos, y siguen contando.
  - Agotado el presupuesto, no hay llamadas pagadas; Groq y Ollama siguen.
  - El cambio de mes solo empieza una suma nueva: no compra créditos, no sube límites ni toca el periodo anterior.
  - El saldo externo de la cuenta del Gateway es otra cosa: se consulta con «Probar conexión». El límite por clave del Gateway es la segunda defensa (ver §7).
  - `company_id` ya existe en `ai_spend` para presupuestos por empresa en el futuro.
- **Telemetría (D5).** `ai_calls` de `chat_mirai_run` agrega por llamada:
  - `gateway`, `effectiveProvider`, `generationId`, `costEstimatedMicro`, `costReportedMicro`, `fallbackFrom`, `failure`, `spendId` y `charged`.
  - El costo por operación vive en `ai_spend`: estimado, reportado, conciliado e incierto.
  - Desconocido es `NULL`, nunca 0. Sin respuesta de uso, se estima con la salida máxima.
  - No se guardan prompts, respuestas ni claves.
  - El reporte de consumo (`ai-usage-report.js`) da totales, desglose por gateway, modelo, funcionalidad y proveedor, latencia media y p95, fallas, respaldos y evolución diaria.
- **Administración (D6).** `routes/ai-admin-routes.js`. Lectura con `core.instance.read`, escritura con `core.instance.update`, y siempre administrador de instancia (propietario de la plataforma, o el admin de una instancia de una sola empresa). Todo cambio queda en `audit_log` sin la clave.
  - Claves de solo escritura: AES-256-GCM con `AI_CREDENTIAL_KEYS` (`k1:<base64 de 32 bytes>,k2:...`, la primera sella y todas abren), y AAD ligado a la variante.
  - La respuesta solo dice origen (`stored` o `env`) y huella sha256 de 8 hex.
  - Precedencia: una clave guardada gana sobre `OPENROUTER_API_KEY` / `AI_GATEWAY_API_KEY`.
  - Sin `AI_CREDENTIAL_KEYS`, la UI no permite guardar claves y solo sirve la variable de entorno.
  - Rotación: agregar `k2` al principio de `AI_CREDENTIAL_KEYS` y volver a guardar las claves (o llamar `reseal()` de `ai-credentials.js`; todavía no hay comando); quitar `k1` después.
- **Privacidad (D7).** Cada tarea declara su clase de dato: `general`, `business`, `financial`, `documents`, `images` o `transcripts`. La instancia fija por clase:
  - `external`: cualquier proveedor autorizado.
  - `zdr`: solo local o Gateway con ZDR.
  - `local`: solo Ollama.

  El plan aplica la política antes del respaldo, así que un respaldo nunca va a un proveedor que no cumple. Visión (`pfm_vision`) y `mirai_web` no usan el Gateway. El Context Builder queda intacto. El modelo no tiene ninguna herramienta que toque ajustes (verificado). Datos de desarrollo: solo fixtures sintéticos.

## 3. Tablas y migración

`prisma/migrations/20270204000000_ai_gateway_budget` (aditiva; no toca tablas existentes; RLS activo y sin grants para `PUBLIC`, `anon` ni `authenticated`):

- `ai_credential`: `variant` (PK, `openrouter`|`vercel`), `key_id`, `nonce`, `ciphertext`, `tag`, `fingerprint`, `updated_by`, `updated_at`.
- `ai_spend`: una fila por operación pagada.
  - Identidad: `period` (YYYY-MM), `company_id` (FK con set null), `feature`, `task`, `provider`, `gateway`, `model`.
  - Estado: `status` (`reserved` | `settled` | `released` | `uncertain`).
  - Importes en micro-USD: `reserved_micro`, `estimated_micro`, `reported_micro`, `reconciled_micro`, `uncertain_micro`.
  - Llamadas y tokens: `calls`, `reported_calls`, `input_tokens`, `output_tokens`, `generation_ids[]`.
  - Seguimiento: `failure`, `reconcile_attempts` y fechas.

Ajustes en `instance_config`: `ai.settings` (validado con Zod; si está dañado, valores seguros con el Gateway apagado) y `ai.catalog.snapshot`.

### Pasos de actualización

1. `pnpm db:migrate` antes de levantar la API nueva. La base de desarrollo además necesita `20270202100000` y `20270202110000` del Bloque C.
2. Opcional: `AI_CREDENTIAL_KEYS` en el entorno de API y worker para guardar claves desde la UI. Generarla con `node -e "console.log('k1:'+require('crypto').randomBytes(32).toString('base64'))"` y respaldarla junto con la base: sin ella, las claves guardadas no se pueden abrir y hay que volver a capturarlas.
3. Sin más cambios, la instancia se comporta como antes: Groq y Ollama según su entorno, Gateway apagado.

## 4. Variables de entorno nuevas

| Variable | Uso |
|---|---|
| `AI_CREDENTIAL_KEYS` | Llaves maestras para cifrar claves del Gateway. Sin ella, no se guardan claves en la base. |
| `OPENROUTER_API_KEY` | Clave de inferencia de OpenRouter por entorno (una guardada tiene prioridad). |
| `AI_GATEWAY_API_KEY` | Clave de Vercel AI Gateway por entorno (una guardada tiene prioridad). |
| `AI_GATEWAY_LOCAL_OVERRIDE_URL` | Solo pruebas: simulador en loopback. Se ignora cualquier otro origen. |

Nunca se usa una clave administrativa del Gateway: solo la clave de inferencia, también para consultar su límite o saldo.

## 5. Verificación (2026-12-06)

### E2E en stack desechable: 21/21

`node .e2e/mirai-block-d.mjs` (local, no versionado) corre sobre Supabase desechable con todas las migraciones y la semilla, la API real del árbol (reiniciada por cada fila de la matriz) y la web compilada con Playwright. Un solo simulador en loopback responde como Groq, Ollama, OpenRouter y Vercel, cada uno con su forma propia: costo en `usage.cost` frente a costo asíncrono, `/key` frente a `/credits` y nombres del proveedor efectivo. La API y el worker usan datos sintéticos. Créditos gastados: cero.

**Administración y credenciales.**

| Prueba | Qué verifica |
|---|---|
| 01 | Rutas solo para el administrador de instancia: 403 para un miembro sin `core.instance`. |
| 02 | El Gateway no se activa sin clave ni sin presupuesto. |
| 03 | La clave es de solo escritura: cifrada en la base (sin texto plano), descrita por huella, ausente del audit log. La prueba de conexión no hace inferencia. |
| 04 | La verificación del catálogo usa la lista pública sin clave, marca «precio cambió» y «no disponible», y no adopta modelos nuevos. |

**Matriz de instalación.** En todas las filas, el Home nativo conserva consulta, historial y memoria con cero llamadas generativas.

| Fila | Configuración | Resultado |
|---|---|---|
| M1 | Nada configurado | MirAI no disponible. |
| M2 | Solo Groq | Responde Groq; sin filas de presupuesto. |
| M3 | Solo Ollama | Responde Ollama; sin filas de presupuesto. |
| M4 | Solo OpenRouter, clave por entorno | Una reserva para las 2 rondas del turno con herramienta; envía `provider.zdr` y `data_collection: deny`, `X-Title`, ID curado y ningún `reasoning_format`; el modelo no tiene herramientas de ajustes; costo reportado exacto (40 µUSD); telemetría con gateway, proveedor efectivo y `generationId`. |
| M4b | Rechazos en OpenRouter | Un 402 no se cobra; 5xx y un error dentro de un 200 quedan como incierto. |
| M4c | Cancelación | Sin respaldo y la llamada cuenta como incierta. |
| M5 | Solo Vercel, clave guardada | Sin uso reportado queda un estimado mayor que cero; la primera búsqueda del costo aún no existe, la segunda concilia (60 µUSD) y reemplaza el estimado. |
| M6 | Groq + Gateway | Un 429 de Groq pasa al Gateway con `fallbackFrom`; un 401 de Groq nunca pasa. |
| M7 | Ollama + Gateway | Una falla de Ollama pasa al Gateway. La clase `business` en `local` nunca sale del servidor. En `zdr`, con el Gateway sin ZDR no hay ruta y el mensaje cita la privacidad; con ZDR solo califica el Gateway y envía `zeroDataRetention`. |
| M8 | Presupuesto agotado | Ninguna llamada pagada y mensaje exacto; Groq sigue atendiendo. |
| M9 | Gateway desactivado con clave presente | Nunca se llama. |
| M10 | Clave inválida | La prueba de conexión dice `auth`; el turno falla sin respaldo ni cobro; reemplazar la clave lo arregla. |

**Presupuesto sobre la base real.**

| Prueba | Qué verifica |
|---|---|
| B1 | 20 reservas en paralelo con espacio para 10: exactamente 10. |
| B2 | Turnos de MirAI concurrentes de varias personas por la API: exactamente las reservas que caben; los demás reciben el mensaje de presupuesto agotado y nunca se excede el límite. |
| B3 | Una reserva abandonada pasa a incierta y sigue contando; el siguiente barrido no libera nada. El mes siguiente empieza en 0 sin tocar el anterior. |

**Interfaz y fugas.**

| Prueba | Qué verifica |
|---|---|
| U1 | Básico, Avanzado y Consumo en claro y oscuro, escritorio y teléfono, sin desbordamiento horizontal; la clave capturada en la UI se guarda, el campo se vacía y nunca vuelve al DOM. |
| Z | Ninguna respuesta de la API de administración contiene una clave ni la llave maestra. |

Sin errores de cliente ni 5xx.

### Fallas reales encontradas por la E2E (corregidas en `57694a99c`)

1. Un snapshot del catálogo de Vercel se aplicaba a OpenRouter y marcaba todos sus modelos como no disponibles, así que el Gateway nunca enrutaba. Ahora cada snapshot solo juzga a su variante.
2. Los precios por token en notación exponencial (`6e-8`) no se leían, así que una verificación del catálogo podía dejar todo como no disponible. Ahora se leen.
3. Un turno de MirAI bloqueado por privacidad o por IA desactivada decía «no configurado». Ahora nombra la causa.

### Otras verificaciones

- Unitarias: 520 en verde en `services/ai`, `home-conversations` y `routes/chat`, incluido `gateway.test.js` con la regresión de los puntos 1 y 2.
- `eslint` sin errores en los archivos tocados; `vite build` correcto.
- Capturas en `.e2e/shots/mirai-d/` (12 PNG: `{desktop,phone}-{light,dark}-{basico,avanzado,consumo}.png`; local, no versionado).

## 6. Limitaciones

- Solo el turno de MirAI en el Home reserva por operación (todas las rondas). Las demás superficies de MirAI (chat directo, panel, menciones) y las otras funcionalidades reservan por llamada. El riesgo está acotado por llamada, pero no por operación.
- La conciliación depende de que el Gateway publique el costo de cada generación (hasta 3 intentos). Si no lo publica, queda el mayor entre estimado y reportado.
- Lo cobrado por una llamada cancelada se cuenta con el peor caso: el Gateway sigue la inferencia aunque Runly corte.
- En Vercel, ZDR por solicitud requiere un equipo con plan pagado. Sin él, la solicitud falla con `no_zdr_providers_available`, se clasifica como falla de privacidad y no hay respaldo a un proveedor que no cumpla.
- Los precios del catálogo son los verificados el 2026-12-06. «Verificar» detecta cambios, pero los ID y niveles solo cambian con una nueva versión del catálogo en el código.
- Sin streaming: las respuestas llegan completas, como antes.
- Visión, `mirai_web` y el OCR de recibos siguen en Groq.
- Sin certificación en dispositivos físicos. Las capturas son de Playwright en escritorio y en un viewport de teléfono.
- Presupuesto solo por instancia; la columna `company_id` lo deja listo para presupuestos por empresa.

## 7. Plan de activación real (cuando se autorice gastar)

Recomendación: **OpenRouter** para empezar.

- Da un límite por clave con reinicio mensual, que es la segunda defensa además del presupuesto de Runly.
- Reporta el costo en cada respuesta, así que lo comprometido es exacto sin esperar conciliación.
- Permite exigir ZDR por solicitud sin un plan especial.

Vercel AI Gateway queda como alternativa si la organización ya usa Vercel.

Guía simple (5 a 10 USD al mes):

1. **Una cuenta.** Crear una cuenta en OpenRouter y cargar el crédito mínimo que se decida (por ejemplo 5 USD). Runly nunca compra créditos.
2. **Una clave.** En el panel de claves de OpenRouter, crear una clave de inferencia solo para esta instancia, con límite de gasto mensual de 5 USD. Nunca pegarla en un chat ni en un ticket.
3. **Configurar Runly.** Abrir Configuración > MirAI e IA > Básico > Gateway: elegir OpenRouter, pegar la clave, «Guardar clave» y «Probar conexión». La prueba muestra el límite y lo disponible, sin hacer ninguna consulta al modelo, así que no tiene costo.
4. **Presupuesto.** «Presupuesto mensual (USD)» en 5, un poco por debajo o igual al límite de la clave. Mantener activado «Exigir retención cero de datos».
5. **Perfil.** «Económico» para empezar (Groq u Ollama primero; el Gateway solo cuando ellos no pueden), o «Equilibrado» para mandar al Gateway los análisis largos.
6. **Prueba con gasto controlado.** Activar «Usar el Gateway», guardar y hacer una sola pregunta a MirAI desde el Inicio con datos sintéticos. En «Consumo» deben aparecer 1 operación y un costo de centavos, y en OpenRouter el mismo costo. Si todo cuadra, quedarse con el perfil elegido.

Desactivar es inmediato: apagar «Usar el Gateway» o eliminar la clave guardada. MirAI vuelve a Groq u Ollama, o queda solo con lo nativo.

## 8. Pendientes del Bloque C (registrados, no reabiertos)

- Recuperación de Excel/CSV tras recargar: verificada en código, no en la E2E.
- Caducidad de documentos en memoria: solo pruebas unitarias (la E2E no corre OCR real).
- Clasificación por modelo con web activa: solo pruebas unitarias.
- Propuestas de escritura de MirAI en el Home: no existen todavía (siguen en Chat).
- Certificación en dispositivos físicos.
- La base de desarrollo necesita `pnpm db:migrate` (`20270202100000`, `20270202110000` y ahora `20270204000000`).

## 9. Contrato para el Bloque E

El Bloque D deja estas costuras. Nada de lo siguiente está implementado:

- **Streaming conversacional.** `chatComplete` es la única capa de transporte. Un `streamComplete` hermano debe:
  - Reservar igual (`runPaid`) y cobrar al cerrar el stream con el uso final.
  - Cobrar como incierto si se corta: un stream abortado se factura hasta donde llegó.
  - Mantener `redirect: "error"` y los endpoints fijos.
  - La UI del Home ya separa pregunta, respuesta y tarjetas, así que solo cambia cómo llega el texto.
- **Reservas por operación en todas las superficies.** Pasar `operation: createOperation({ feature, companyId, rounds, inputTokens })` desde el chat directo, el panel y las menciones, como ya hace `homeTurn`.
- **Visión por Gateway.** Se activa con `gateway: true` en `pfm_vision` y la clase `images`; el catálogo ya marca `vision`. Requiere medir el costo por imagen en `maxCallCostMicro` (hoy solo cuenta tokens).
- **Presupuesto por empresa.** `ai_spend.company_id` ya se llena. Falta un límite por empresa dentro del de la instancia: dos sumas bajo el mismo lock del periodo.
- **Prompt caching.** `usage.prompt_tokens_details.cached_tokens` ya se registra. Falta el precio de lectura en caché por modelo en el catálogo para estimar mejor.
- **Sin cambios necesarios en** el Context Builder, la memoria, el contrato `home`, la política de privacidad ni las tablas.
