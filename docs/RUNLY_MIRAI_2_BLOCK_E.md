# Home 3.0 y MirAI 2.0 — Bloque E: experiencia, MirAI Live, visión, reuniones, informes y presupuesto

Estado: **cerrado como Release Candidate local** (2026-12-07). Sin push, sin publicación de paquetes, sin imágenes, sin despliegue y sin ninguna consulta de pago. Se detiene antes de publicar y antes de la primera prueba con gasto real.

Spec: `docs/superpowers/specs/2026-12-07-home3-mirai2-block-e-design.md` · Plan: `docs/superpowers/plans/2026-12-07-home3-mirai2-block-e.md` · Bloque anterior: `docs/RUNLY_MIRAI_2_BLOCK_D.md`.

## 1. Commits

| Subfase | Commit | Contenido |
|---|---|---|
| E0 | `4b90c78c0` | Conversación del Inicio de altura completa con un solo scroller y «Volver al final»; turno de búsqueda determinista (registros, inventario, archivos, metadatos y OCR) sin IA |
| E1 | `8f0448c85` | Streaming real de MirAI en el Inicio (SSE), etapas reales, «Detener», respuesta detenida sin guardar, render por lotes |
| E2 | `19217b8d4` | MirAI mira fotos adjuntas (`look_at_image`, tarea `mirai_vision`): reconocido / deducido / no verificable, nunca escribe registros |
| E3 | `d306709fd` | Reuniones: lo dicho (con cita verificada) separado de lo sugerido por MirAI; minutas desde el Inicio solo de reuniones que la persona puede abrir |
| E4 | `16fa5f7d7` | «Descargar informe» de una respuesta de MirAI: texto de MirAI etiquetado y cifras recalculadas por Runly, solo bloques tipados |
| E5 | `b9a05dc40` | Una operación de presupuesto por solicitud en todas las superficies de MirAI |

Ninguna migración nueva y ninguna variable de entorno nueva en el Bloque E.

## 2. Qué cambia

### E0 — Inicio y búsqueda inteligente

- Encabezado fijo, un único scroller de conversación y «Volver al final» (`useStickToBottom`). Revisado a 320, 360, 390, 430, 768, 1024 y 1440 px, con altura baja y en horizontal.
- Turno de búsqueda: «buscar …» o la fila «Buscar …» del compositor. Une `GET /search` (registros e inventario) y `GET /content/search` (nombres, metadatos y texto OCR de Content Intelligence, reutilizando su índice).
- Cada resultado muestra insignias, fragmento resaltado, página y «Abrir» (visor de contenido). Hay alcances compactos (Todo, Archivos, Texto en archivos, Registros) y estados claros: sin resultados, búsqueda en texto desactivada, procesamiento pendiente y sin acceso.
- Se guarda solo la receta de la búsqueda, nunca los resultados. Al abrirla otra vez se vuelve a consultar con los permisos de ese momento. Ninguna llamada generativa.
- Desviación: no existe un `GET /home/search` propio. El cliente compone los dos endpoints existentes, y cada uno revalida permisos por su cuenta.

### E1 — MirAI Live

- Las respuestas de MirAI en el Inicio llegan por streaming real (`Accept: text/event-stream`), con proveedores compatibles con OpenAI: Groq, Ollama, OpenRouter y Vercel.
- Etapas reales: entendiendo, buscando en internet, reuniendo contexto, pensando, usando una herramienta y escribiendo.
- Si una ronda que ya escribía texto termina pidiendo herramientas, se envía `reset`. El texto se pinta una vez por cuadro y sigue sanitizado.
- «Detener» cancela en el servidor. La respuesta parcial no se guarda: queda «Respuesta detenida, no se guardó.» con Reintentar y Descartar.
- Política de parciales: si ya se emitió texto, no hay respaldo a otro proveedor (evita repetir texto), y una cancelación cuenta como posible cobro incierto.

### E2 — Visión y documentos

- La herramienta `look_at_image` solo se ofrece si el turno trae fotos y algún proveedor puede recibirlas. Si no, ni se menciona.
- Tarea `mirai_vision`:
  - Clase de dato «imágenes»; nunca local.
  - Va al Gateway solo con el nuevo interruptor «Permitir imágenes en el Gateway» (apagado por defecto). La privacidad de la clase «imágenes» sigue aplicando.
  - `PFM_VISION_MODEL` solo elige el modelo de Groq; `MIRAI_VISION_MODEL` fuerza Groq.
- Resultado en tres grupos:
  - «Reconocido en la imagen» requiere evidencia.
  - «Deducido, no leído».
  - «No verificable».
  - Una serie, un modelo, un monto, un folio, un RFC, una placa, un IMEI o una MAC solo deducidos pasan a «No verificable» y la tarjeta pide «Revisar antes de usar». Nunca se crean ni modifican registros.
- Límites de las fotos:
  - El navegador las reduce a JPEG de hasta 1280 px y 1.5 MB.
  - Máximo 2 por turno; nunca se guardan.
  - Cuerpo del turno de hasta 5 MB.
  - Cuentan 1600 tokens por imagen dentro del presupuesto del turno.
- El OCR sigue siendo lo primero: los documentos y fotos adjuntos se leen con Content Intelligence (reconocimiento temporal), sin IA generativa.
- Pendiente del Bloque C verificado: un CSV adjunto vuelve a abrirse tras recargar la misma pestaña y se lee con «Procesar». Una foto pide volver a adjuntarla.

### E3 — Reuniones

- El análisis de transcripciones etiqueta cada tarea:
  - «mencionada», con su cita, que se verifica contra lo que realmente se dijo (sin acentos, mayúsculas ni puntuación).
  - «sugerida por MirAI», con un máximo de 3.
  - Una mencionada cuya cita no aparece queda «Sin cita verificada».
- Los análisis anteriores se leen como mencionadas. No hay migración: se usa la columna JSON existente.
- El diálogo de revisión separa «Mencionadas en la reunión» de «Sugerencias de MirAI». «Proyecto para todas» nunca selecciona una sugerencia, y nada se crea sin elegir un proyecto por tarea y confirmar (flujo existente con token de prueba).
- Nueva capacidad de MirAI `runly.chat` (Reuniones), disponible en cualquier superficie, incluido el Inicio:
  - `calls_list_meetings` y `calls_meeting_summary`.
  - Solo reuniones transcritas que la persona puede abrir: miembro actual de la conversación y misma empresa.
  - Con minuta, devuelve lo dicho y lo sugerido por separado.
  - Sin minuta, devuelve 4 fragmentos repartidos de toda la reunión, dimensionados al límite de resultado del perfil de contexto y marcados como no confiables.
  - Es de solo lectura.
- Fragmentación y control de presupuesto de minutas largas: el pipeline map-reduce existente, ahora dentro de una sola operación (E5).

### E4 — Informes

- «Descargar informe» aparece en las respuestas de MirAI que mostraron resultados. Llama a `POST /home/conversations/:id/messages/:messageId/report`.
- Solo para una respuesta de MirAI guardada en una conversación propia: otra persona, otro mensaje o un id ajeno reciben 404.
- El PDF solo tiene bloques tipados:
  - «Lo que respondió MirAI», etiquetado como texto generado e impreso tal como se guardó.
  - Cada resultado recalculado por Runly con los permisos actuales: origen, filtros, total, distribución y tabla.
  - Una nota fija si ya no se puede leer.
- Ninguna llamada a un modelo, así que no hay costo de IA.
- `buildReportPdf` pasó a `renderReportPdf` sobre bloques (`narrative`, `result`, `note`; un tipo desconocido se omite). La exportación de una consulta es un bloque `result`.

### E5 — Una operación por solicitud

| Superficie | Antes | Ahora |
|---|---|---|
| Inicio (incluye visión) | 1 operación por turno | 1 |
| Chat directo con MirAI | 1 reserva por llamada | 1 por mensaje |
| Mención @MirAI | 1 reserva por llamada | 1 por mención |
| Panel privado | 1 reserva por llamada | 1 por mensaje |
| Herramientas de módulos (`answerWithTools`) | 1 reserva por llamada | 1 por consulta |
| Documentos de reunión (minuta / resumen) | 1 reserva por llamada (fragmento, ronda de digest y reduce) | 1 por documento |
| Análisis de transcripción, ayuda, borrador del Builder, importación contable | 1 llamada por solicitud | sin cambio (ya era 1) |
| Informes | sin IA | sin IA |

La operación se dimensiona con el perfil de contexto, igual que en el Inicio, y se liquida al terminar la solicitud; lo no usado se libera.

## 3. Verificación (2026-12-07)

Todo en stacks desechables propios (`.e2e/lib/purchases-stack.mjs`), con simuladores de Groq, OpenRouter y Vercel en loopback y datos sintéticos. No se usó ninguna base compartida y no hubo gasto.

| Prueba | Resultado |
|---|---|
| `.e2e/home-block-e0.mjs` (diseño, búsqueda, permisos, sin IA) | 5/5 |
| `.e2e/home-block-e1.mjs` (streaming, etapas, Detener, cambio de conversación, cobro incierto al cancelar) | 5/5 |
| `.e2e/home-block-e2.mjs` (sin imagen, visión en Groq, interruptor del Gateway apagado y encendido, privacidad «local», tarjeta en el navegador, CSV tras recargar) | 5/5 |
| `.e2e/home-block-e3.mjs` (alcance del listado, minuta dicho/sugerido, reunión larga, aislamiento por miembro y por empresa, id ajeno rechazado) | 5/5 |
| `.e2e/home-block-e4.mjs` (texto del PDF, exportación de consulta sin cambios, 404, descarga en el navegador, cifra omitida al perder el permiso) | 5/5 |
| `.e2e/mirai-block-e5.mjs` (una reserva por solicitud en Inicio, directo, mención y panel) | 4/4 (después); 1/4 (antes) |
| Suites `node --test`: AI, chat, calls, home-query, home-conversations, validators, SDK | todas en verde (757 + 573 + 147 en las corridas por subfase) |
| `pnpm lint` en los archivos tocados | limpio |

Medición de E5 con el mismo script antes y después del cambio (2 llamadas de pago por solicitud):

| Superficie | Reservas antes | Reservas después | Micro-USD reservados antes → después | Estimado |
|---|---|---|---|---|
| Inicio | 1 | 1 | 2340 → 2340 | 156 |
| Directo | 2 | 1 | 1282 → 2880 | 156 |
| Mención | 2 | 1 | 451 → 2520 | 156 |
| Panel | 2 | 1 | 1041 → 2700 | 156 |

La reserva única es mayor porque cubre toda la solicitud de una vez. Se libera al liquidar, y lo comprometido es lo estimado o lo reportado.

## 4. Limitaciones y pendientes

- **OCR real en el worker: no ejecutado en esta sesión.**
  - Las imágenes locales del laboratorio (`runly-u6:api-local`, `runly-u6:content-worker`) no existen en esta máquina, y la del worker no está publicada.
  - Construirlas compila poppler, expat y libheif desde fuente con la caché de BuildKit vacía, una operación pesada de varios GB. No se inició mientras otra sesión (POS F02-F) estaba activa.
  - El Bloque E no cambia el worker ni el motor OCR: E0 solo consume `GET /content/search` y el OCR temporal existente.
  - Comando para la validación previa a la publicación: `node scripts/verify-home-ocr-real.mjs`, con esas dos imágenes construidas localmente. La última corrida registrada es Home 2.2: 31/31 con JPG, PNG, WebP, HEIC y PDF digital, escaneado y mixto.
  - Excel, CSV y Word se leen sin OCR, con los lectores de adjuntos (ver E2E del Bloque C y E2).
- El diálogo de análisis de reunión (E3) no se revisó en navegador: se abre desde la tarjeta de grabación del chat. Revisarlo con una grabación real.
- El chat directo y el panel no hacen streaming; solo el Inicio.
- En horizontal con altura muy baja (por ejemplo 740×360) queda poco espacio para la conversación.
- Un cargo externo cancelado o con error se acota por el peor caso incierto, no por el costo real, hasta conciliar.
- Pruebas físicas pendientes:
  - Visión con fotos reales en teléfono.
  - Streaming en redes móviles lentas.
  - Safari.

## 5. Guía de activación (verificada contra el código)

Rutas de la UI:
- Configuración > «MirAI e IA» (`/app/m/runly.core/settings/ai`), con las pestañas Básico, Avanzado y Consumo.
- Configuración > «Archivos y OCR» (`/app/m/runly.core/settings/ocr`).

### 5.1 Content Intelligence (OCR) y búsqueda en el Inicio

1. **Worker.** Instalador: `RUNLY_CONTENT_MODE=local`. Genera `RUNLY_CONTENT_WORKER_TOKEN` (al menos 32 caracteres base64 o base64url) y levanta el servicio `content-worker` con el perfil `content`. La API y el worker comparten el token. Con `off` no hay OCR, y el resto de Runly funciona igual.
2. **Política.** «Archivos y OCR» > «Comportamiento» > «Buscar en el texto reconocido» (`searchEnabled`).
   - Ámbitos: la instancia, con `core.instance.update` más administración de la instancia; o la empresa, siendo administrador de la empresa con `files.assets.update`.
   - Sin esa opción, la búsqueda del Inicio muestra «búsqueda en texto desactivada» y solo busca nombres y registros.
3. **Indexación histórica.** Misma pantalla > recorrido histórico.
   - Filtros: archivos a procesar, calidad, carpeta, tipo, versiones y formato.
   - Acciones: «Iniciar recorrido», con pausa, reanudación y cancelación.
   - «Reintentar» los fallidos y «Recuperar» los que ahora son compatibles.
   - Los resultados existentes se conservan hasta que llega el nuevo.
4. **Búsqueda OCR en el Inicio.** Escribir «buscar …» o usar la fila «Buscar …» del compositor; el alcance «Texto en archivos» busca solo en el OCR.
   - Requiere `files.assets.read`.
   - Cada archivo se revalida con el servicio de Archivos: lo que la persona no puede abrir nunca aparece.
   - No hay ninguna llamada generativa.

### 5.2 Permisos de MirAI

- **MirAI** requiere `chat.mirai.use` y que la IA generativa esté activa. El historial del Inicio funciona sin MirAI.
- **Reuniones** requieren ser miembro actual de la conversación de la llamada en la empresa activa; MirAI no amplía ese acceso. Analizar y confirmar tareas requiere `chat.calls.transcript.analyze` (flujo existente).
- **Informes** solo se generan de conversaciones propias del Inicio, y las cifras usan los permisos actuales.
- **Fotos:** la clase de privacidad «Imágenes» (Avanzado > «Privacidad por tipo de dato») y el interruptor «Permitir imágenes en el Gateway».

### 5.3 Gateway (OpenRouter o Vercel) con 5 USD

Recomendación: OpenRouter, por el límite por clave con reinicio mensual, el costo reportado por respuesta y ZDR por solicitud. Vercel AI Gateway queda como alternativa: `AI_GATEWAY_API_KEY`, y su ZDR requiere un plan con créditos comprados. Groq y Ollama siguen siendo los proveedores base, y el Gateway nunca es obligatorio.

1. **Llaves maestras.** Definir `AI_CREDENTIAL_KEYS` en la API (y en el worker si usa IA) para guardar claves cifradas desde la UI. Generarla con `node -e "console.log('k1:'+require('crypto').randomBytes(32).toString('base64'))"` y respaldarla junto con la base. Sin ella, la UI no guarda claves y solo sirven `OPENROUTER_API_KEY` o `AI_GATEWAY_API_KEY` por entorno.
2. **Cuenta y clave.** Crear la cuenta y cargar el crédito mínimo (por ejemplo 5 USD); Runly nunca compra créditos. Crear una clave de inferencia exclusiva para la instancia con límite mensual de 5 USD. Nunca compartirla por chat ni en un ticket.
3. **Configurar.** En Básico > «Gateway de IA avanzada»: elegir OpenRouter o Vercel, pegar la clave, «Guardar clave» y «Probar conexión». La prueba no consulta al modelo y no tiene costo.
4. **Presupuesto y perfil.**
   - «Presupuesto mensual (USD)» en 5.
   - Mantener «Exigir retención cero de datos».
   - Perfil «Económico» (Groq u Ollama primero) o «Equilibrado».
   - Dejar «Permitir imágenes en el Gateway» apagado salvo que se quiera visión por el Gateway.
5. **Prueba mínima del Gateway (primera con gasto: requiere autorización; no se ejecutó).**
   - Activar «Usar el Gateway», guardar y hacer una sola pregunta a MirAI desde el Inicio con datos sintéticos.
   - En «Consumo» debe aparecer 1 operación con un costo de centavos, y el mismo costo en el panel del Gateway.
6. **Apagar.**
   - «Usar el Gateway» apagado: MirAI vuelve a Groq u Ollama.
   - «Eliminar clave guardada».
   - «Activar IA generativa» apagado: Runly conserva consultas, historial, archivos, OCR, búsqueda e informes sin IA.

## 6. Notas de la Release Candidate

- **Alcance:** los seis commits de la §1, sobre `main` local.
- **Migraciones:** ninguna nueva en el Bloque E. La del Bloque D (`20270204000000_ai_gateway_budget`) sigue pendiente en las bases que no la tengan.
- **Variables:** ninguna nueva.
- **Compatibilidad:** los análisis de reunión anteriores se leen sin cambios. La exportación PDF de consultas conserva su contenido (verificado en E4 R0).
- **Coordinación git:**
  - `main` está 35 commits por delante de `origin/main`, incluidos commits de otras sesiones (POS F02-F).
  - No se hizo push, rebase ni reset.
  - Los archivos sin commit de `apps/local-runtime/*` y `scripts/verify-pos-migrations-upgrade.mjs` pertenecen a otra sesión y no se tocaron.
  - Publicar requiere coordinar con esas sesiones.
- **Antes de publicar:**
  1. Correr el OCR real de la §4.
  2. Revisar en navegador el diálogo de reuniones.
  3. Construir y verificar las imágenes de la RC según el flujo de despliegue.
  4. Con autorización explícita, hacer la prueba mínima de pago de la §5.3 paso 5.
