# Mapa de configuración, precedencia y permisos MI01-D

Fecha: 2026-12-13. Inventario de código, no fotografía de una empresa real. No se leyó ni modificó ningún .env durante D. [Matriz por propiedad](evidence/mi01d-config-map.json): 68 propiedades/plantillas de settings y 23 nombres de variables, sin valores de secretos. Cada fila describe tipo/default, ámbito/origen/precedencia, validación, UI/reinicio, política, herencia, sobrescritura e impacto. El generador deriva defaults/tareas del schema y catálogo de tareas; no existe un segundo catálogo operativo.

## Precedencia y autoridad

| Capa | Autoridad y efecto | Actualización |
|---|---|---|
| Defaults validados | Ausencia de ai.settings: economy, generativa/Groq/Ollama habilitados por configuración, gateway apagado, sin presupuesto, contexto estricto | Código; advanced completa sus defaults anidados |
| Instancia persistida | instance_config, clave ai.settings; snapshot separado ai.catalog.snapshot | Guardado/reload, cache30s y verificación de stamp antes de llamar |
| Empresa heredada/desactivada | ai_company_config.mode, cuota opcional; sin fila sigue companies.defaultMode | Tenant autenticado; modo disabled o instancia apagada bloquean |
| Empresa personalizada | Settings/claves/presupuesto propios, siempre clampCustom | Nunca toma claves de instancia; solo si allowCustom |
| Gobernanza de instancia | Privacy más estricta, ZDR, visión, modelos autorizados, salida y contexto/attempts adaptativos máximos; gateways/local permitidos | Una preferencia de empresa no la relaja |
| Perfil y preferencia de tarea | economy/balanced/advanced/custom; tareas personalizadas solo con custom | No todo perfil balanced prefiere gateway en mirai_chat |
| Pin de tarea / fallback falso | Destino fijo o plan de un destino | No se amplía por complejidad o recuperación |
| Overrides de infraestructura/caller | envOverrideVar o explicitModel fuerzan Groq en planRoute | Antes de preferencia/perfil; UI no elimina env |
| Catálogo/snapshot/capacidades | Compatibilidad conocida, disponibilidad declarada, precio conservador; desconocido no equivale a compatible | Refresh explícito no agrega modelos a la lista curada |
| Estado y admisión | Circuitos, políticas de todas las clases, cancelación, entrada/trabajo/salida/ventana, límites de intentos | Revisión antes de envío; ningún modelo compra autorización |
| Ledger económico | Presupuesto compartido/propio y cuota aplicable; reservas bajo locks, micro-USD | Saldo del proveedor permanece separado |

Groq habilitado en los settings de instancia es una preferencia de su ámbito; la política explícita para empresas es companies/privacidad y el clamp documentado, no una supuesta prohibición universal de cualquier clave Groq propia. Local-only es una política de datos, independiente del nombre del perfil.

## Propiedades administrables

| Grupo | Tipo/default/validación | UI y efecto |
|---|---|---|
| enabled, groq.enabled, ollama.enabled | Booleanos true por defecto | Proveedores; habilitar local no instala Ollama ni activa AI_LOCAL_ENABLED |
| gateway.enabled/variant | false/null; OpenRouter o Vercel; al habilitar requiere variante, clave y presupuesto >0 | Un gateway con una variante activa; no dos proveedores gateway simultáneos |
| gateway.zdr/vision | true/false | Retención cero e imágenes; empresa respeta mínimo/máximo de instancia |
| profile | economy por defecto; cuatro valores del schema | Económico, Equilibrado, Avanzado, Personalizado; no se cambia una instalación por desplegar la UI |
| budget.monthlyUsd/timeZone | null / America/Mexico_City; cadena decimal con hasta2 decimales, máximo99999.99; zona IANA válida | Presupuesto de Runly, admite5 y10 USD; no compra créditos |
| companies.* | inherit, allowCustom true, gateways OpenRouter/Vercel, allowOllama true | Gobernanza de instancia; empresa no edita esta política |
| privacy.classes.* | external si falta; external/zdr/local por clase | general, business, financial, documents, images, transcripts; se intersectan requisitos |
| advanced.tasks.* | provider auto, model null, pinned false | Nueve tareas del backend; proveedor auto/Groq/Ollama/gateway, modelo de catálogo y pin. Modelo incompatible/proveedor no soportado se rechazan al guardar |
| advanced.allowedModels | null o lista limitada por catálogo | Whitelist tanto para automático como para custom |
| advanced.fallback | true | Respaldo dentro del plan autorizado, nunca permiso para relajar políticas |
| advanced.maxOutputTokens | null o entero256–8000 | Máximo adicional; no aumenta reserva de salida de cada superficie |
| advanced.contextProfile | null o reduced/standard/extended | Perfil explícito conserva límite estricto incluso con opt-in adaptable |
| advanced.routing.adaptive/contextMode | false/strict | Selección adaptativa y contexto strict/adaptive; solo preferencia autorizada |
| advanced.routing.adaptiveInputTokens | 16000, entero4000–48000 | Editable con validación y techo de instancia; no cambia el acumulado de trabajo |
| advanced.routing.maxAttemptsPerCall | 3, entero1–3 | Editable; no habilita intentos ilimitados |
| advanced.routing.maxAttemptsPerOperation | 24, entero1–24 | Diagnóstico de solo lectura en UI D; contrato backend existente |
| advanced.modelCapabilities | [] máximo40 declaraciones; proveedor/modelo exactos, contexto/salida1–2000000 opcionales y booleanos opcionales | Inspección de compatibilidad; no se añadió editor libre ni descubrimiento remoto automático |
| company mode/quota | inherit/custom/disabled; cuota null o cadena decimal de2 decimales | Modo en empresa; cuota/gobernanza solo instancia; revisión en clientes D |

Los modelos y precios de UI proceden del catálogo del repositorio y su fecha declarada; no son una certificación comercial actual. UI impide elegir opciones de modelo incompatibles con los requisitos estáticos de la tarea; admisión real también valida requisitos de la solicitud, capacidades desconocidas y ventana. Un modelo custom heredado incompatible no se corrige silenciosamente.

## Infraestructura y credenciales

| Variable / fuente | Efecto y procedimiento |
|---|---|
| CHAT_MIRAI_MODEL | Pin Groq para mirai_chat; también puede fijar transcript_analysis. Diagnóstico identifica ambas tareas |
| CHAT_MIRAI_ROUTER_MODEL | Pin Groq del clasificador |
| CHAT_MIRAI_WEB_MODEL, BUILDER_DRAFT_MODEL, HELP_ASSISTANT_MODEL, PFM_VISION_MODEL, MIRAI_VISION_MODEL, CHAT_TRANSCRIPT_ANALYSIS_MODEL, LEDGER_IMPORT_MODEL | Según envOverrideVar/groqModelVar de TASK_PROFILES. PFM_VISION_MODEL elige modelo sin fijar proveedor para mirai_vision; es pin en pfm_vision |
| MIRAI_CONTEXT_PROFILE | Perfil de contexto del servidor si no hay avanzado explícito; un valor reconocido mantiene política estricta |
| AI_LOCAL_ENABLED, OLLAMA_BASE_URL/MODEL_LIGHT/MODEL_HEAVY | Activación técnica/servidor/modelos locales. Settings por sí solos no arrancan servicio ni prueban capacidades |
| GROQ_BASE_URL, LEDGER_IMPORT_BASE_URL, AI_GATEWAY_LOCAL_OVERRIDE_URL | Endpoints de infraestructura; nunca se devuelven en diagnóstico ni se editan aquí |
| GROQ_API_KEY, OPENROUTER_API_KEY, AI_GATEWAY_API_KEY | Fallback de credenciales de instancia; clave almacenada tiene prioridad; empresa custom no las hereda |
| AI_CREDENTIAL_KEYS | Llaves maestras de cifrado fuera de DB. Sin ellas no se habilita guardar secretos en UI; requieren administración segura del servidor |
| CHAT_MIRAI_WEB, TAVILY_API_KEY | Kill switch/servicio web existente; no se presenta Tavily como modelo generativo intercambiable ni se incorpora proveedor nuevo |

Para retirar un pin: el propietario debe verificar por qué existe, conservar configuración anterior de forma privada, cambiar la variable mediante su gestión de infraestructura, reiniciar/recrear el proceso correspondiente y revisar configuración efectiva/simulación antes de habilitar tráfico. No publicar el entorno ni copiar claves al informe. Este procedimiento es documentación; no se ejecutó contra VPS.

La UI existente conserva guardar/reemplazar/eliminar claves mediante el vault. Nunca regresan después de guardarse ni se almacenan en URL/localStorage/sessionStorage. Probar conexión es explícito y consulta estado/clave, no inferencia. Verificar catálogo es otra acción explícita. Un éxito de consulta de modelos no certifica que un modelo pueda completar una tarea; D no incorpora un botón de inferencia pagada automática.

## Permisos y exposición

| Actor | Lectura | Escritura | Exclusiones |
|---|---|---|---|
| Administrador de instancia autorizado | Settings/status/catálogo/presupuesto global, empresas y telemetría técnica | core.instance.update + instanceAdmin; settings, vault y política/cuota | No se devuelven preguntas/documentos por administrar métricas; no claves de empresa |
| Administrador de empresa | core.ai.company.manage sobre tenant validado; configuración propia/heredada necesaria, cuota/ledger autorizado, operaciones propias | Modo/propios settings y vault según gobernanza | Sin configuración global sensible, saldo/presupuesto global, claves ajenas ni otro tenant |
| Usuario sin permiso | 403 en rutas administrativas | Ninguna | No se habilita administración por abrir la URL |
| No autenticado / identidad revocada | 401 /403 según guard | Ninguna | La revisión de configuración o ID de operación no concede acceso |

La simulación acepta datos manuales, no IDs de empresa ni preguntas/documentos para clasificar. Una propuesta no tiene autorización de guardado por haber sido simulada. El permiso de instancia de lectura permite diagnóstico; escribir mantiene su permiso separado. Toda empresa vuelve a aplicar restricciones al ejecutar, no solo al presentar campos UI.

## Precisión y desconocidos

`committed` es el importe comprometido calculado por CHARGE_SQL; incluye reservas/incertidumbre. `reserved` son reservas activas; `pending` es estimación sin conciliación final; `uncertain` conserva posible cobro; `reconciled` y reportado tienen origen diferente. No sumarlos como si fueran gastos independientes.

El disponible propio/cuota se etiqueta por ámbito. Una cuota disponible todavía está sujeta al presupuesto compartido; la empresa no recibe una cifra de saldo global para aparentar un disponible absoluto. Los fragmentos monetarios de aiCalls son telemetría parcial, no el total autoritativo por operación. No hay conversión de costo pequeño a cero en representación de micro-USD.

Sin dato, la interfaz muestra No disponible/Desconocida. Sin runs, no se inventan operaciones recuperadas ni tasa de éxito. Los eventos de vigencia de ResultSets que no fueron persistidos no se reconstruyen en el panel a partir de contenido privado. Revalidación10k, cuotas32/128, TTL24h y20k miembros quedan para certificación MI01-E, sin cambiar sus valores.
