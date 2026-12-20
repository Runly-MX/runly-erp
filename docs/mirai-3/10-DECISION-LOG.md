# Registro de decisiones

## MI02-A1 — 2026-12-19

- Los descriptores Home se derivan del plan y de las fuentes que ejecuta Home Query. Inventario, órdenes y facturas de Compras son las fuentes que anuncian persistencia de ResultSets.
- La prueba PostgreSQL actual confirma que la autorización se agrupa por solicitud. Permisos revocados dejan de aparecer en la siguiente solicitud.
- Los recuentos de capacidad se regeneran desde código. Conservamos la matriz, las cifras y los veredictos anteriores como evidencia histórica. [Informe actual](46-MI02A1-REPORT.md).

## MI01-E — 2026-12-13

- Certificar con frontend de producción, API nativa, GoTrue y SQL reales; separar los proveedores HTTP simulados y fixtures unitarios de esa evidencia.
- Corregir los fallos reproducidos de retención Home, frescura de claves entre procesos y conversación conservada al cambiar de empresa; no elevar límites de contexto, presupuesto ni ResultSets para hacer pasar pruebas.
- El hint de empresa de Home en la URL es solo navegación: jamás concede acceso. La API vuelve a validar propietario y empresa; los enlaces anteriores con solo `c` siguen admitidos.
- Mantener la corrección visual dentro de administración IA; no cambiar tokens ni controles compartidos. El revelado de la pestaña activa respeta el desplazamiento manual.
- Conservar evidencia A–D histórica; generar capturas distintas de decisiones reales del simulador y un ZIP de revisión fuera de Git.
- Preparar candidato, actualización y rollback sin push, PR, imagen ni despliegue. Proveedor comercial, Realtime, clientes físicos y restauración operativa son condiciones explícitas del piloto.
- Mantener MI02, MI03 y MI04 fuera de implementación. Ver [hallazgos E](30-MI01E-FINDINGS.md) y [candidato](31-MI01-RELEASE-CANDIDATE.md).

Fecha de todas las entradas iniciales: 2026-12-12. Las decisiones objetivo son **HIPÓTESIS / propuestas** hasta implementación y gates; las observaciones de base tienen clasificación en documentos respectivos.

| ID | Decisión | Motivo / evidencia | Estado |
|---|---|---|---|
| D01 | Ejecutar solo MI00 | Instrucción explícita: auditoría sin cambios funcionales | Aplicada |
| D02 | Main existente; commits locales por rutas propias | AGENTS; cambios de lock y artefactos ajenos presentes | Aplicada, sin push |
| D03 | Sin laboratorios de servicios ni proveedores reales | Hay reserva MCP/intelligence y recursos compartidos; pruebas puras suficientes para hallazgos principales | Aplicada |
| D04 | Reutilizar registro universal existente | capability-registry + adapters + schemas ya implementados | Recomendada para MI02 |
| D05 | No conectar MirAI a su propio MCP por HTTP | La reutilización debe estar en servicio/guard; evita dos consentimientos y transporte | Recomendada |
| D06 | Separar cuatro causas de rechazo | Contexto, entrada acumulada, rate y dinero ocurren en capas distintas | Prioridad MI01 |
| D07 | No subir perfil global ni cambiar modelo durante auditoría | Puede incrementar consumo sin resolver fallback/semántica | Aplicada |
| D08 | Conservar original/valor crudo y normalización explícita | Extracción y matching no deben corregir series reales | Aplicada |
| D09 | Interpretar 229 como candidatos, no series | Reproducido con lector Home; regex inespecífica | Confirmada para diagnóstico |
| D10 | No versionar factura ni datos privados de referencia | Política pública del repositorio | Aplicada; métricas agregadas solamente |
| D11 | No introducir base vectorial ni servicios | PostgreSQL/índices/batch/matching/reconcile ya cubren buena parte del objetivo | Recomendada hasta benchmark |
| D12 | MI13 desde MI01 y MI08 mínimo antes del planner | Costos/ACL y referencias de conjuntos son dependencias, no acabado final | Roadmap propuesto |
| D13 | No eliminar parsers superpuestos todavía | Fidelidad visual/tabular y límites difieren; comparación incompleta | Conservar y medir |
| D14 | Preferir código fresco frente a grafo incompleto | Índice omitía archivos recientes; trace sin llamadores pese a importación real | Aplicada, fallback documentado |

## Intervención del propietario

No se solicita permiso retroactivo ni se detiene MI00 por estas decisiones futuras:

1. Antes de operar una instancia, designar empresa/cuenta de prueba y ventana coordinada para comprobar configuración/ACL/OCR/Storage. No es necesario elegir el destino de publicación: esta tarea no publica.
2. Confirmar política de salida por clase documental/financiera/imágenes y retención externa antes de habilitar el envío de originales. Presupuesto objetivo USD 5–10 ya está dado; no hace falta reconfirmarlo para diseñar límites.
3. Decidir el tratamiento de overrides heredados: conservar fijación explícita o migrarla con explicación. No limpiar variables de producción automáticamente.
4. Para validar factura completa, disponer de anotación privada independiente por serie/partida y permitir su uso local en el entorno de prueba. El permiso actual no se interpreta como autorización de subirla a proveedores.
5. Publicación y despliegue quedan fuera de MI00; requerirán una solicitud concreta tras candidato verificado.

## Decisiones que no requieren sustitución del producto

La arquitectura existente puede sostener consultas exactas, OCR local, batches y exportadores. No se justifica sustituir el framework, servicios de permisos, PostgreSQL ni MCP. La corrección principal es integrar contratos y admisión con la experiencia conversacional, conservando funciones ya implementadas.

## Decisiones aplicadas en MI01-A — 2026-12-12

| ID | Decisión | Motivo y resultado |
|---|---|---|
| D15 | Contrato aditivo stopReason, conservar failure/status/SSE | Diagnóstico preciso sin adelantar fallback MI01-B |
| D16 | Distinguir provider_budget además de monthly_budget | La cuota económica externa no demuestra que Runly agotara su presupuesto mensual |
| D17 | Estimar y admitir por intento realmente enviado | Contar schemas dinámicos, tool calls/results, imágenes y salida; separar uso real/estimado/desconocido |
| D18 | Una operación monetaria y un ledger técnico; cola por operación | Evitar reserva concurrente duplicada, conservar costo incierto de envíos previos |
| D19 | Entrada individual estricta sin 1.5× implícito | Mantener los perfiles declarados, sin elevar límites globales |
| D20 | Solo compactación exacta y descarte explícito de contexto secundario completo | No alterar identificadores, condiciones activas, políticas ni parejas tool/result |
| D21 | Propagar clases conocidas en contexto existente | Documento/finanzas no pierden su restricción al entrar a business chat; no introduce memoria avanzada |
| D22 | Reusar context/aiCalls sin migración ni panel | Telemetría acotada y sin contenido; compatibilidad con consumidores actuales |
| D23 | Integrar visión heredada mediante parámetros opcionales de operación | Incluir su consumo sin cambiar modelos/proveedores de PFM |
| D24 | Transformar expectativas de regresión y conservar evidencia MI00 | Admisión estricta, agotamiento acumulado y errores sanitizados tienen expectativas explícitas; no se borran pruebas |

No se cambió configuración efectiva de empresas ni se enviaron datos privados a proveedores. Detalle implementado y límites: [13](13-MI01A-SPEC.md), [14](14-MI01A-REPORT.md).

## D25 — Alcance empresarial ampliado (2026-12-13)

Decisión del propietario: [journeys A–E y roadmap](16-ENTERPRISE-JOURNEYS.md), registro/CRUD/lotes, planes intermodulares y reversión viable. Se documentan ResultSets desde MI01-C, sin crearlos en MI01-B. Interpretación del modelo separada de validación/autorización/ejecución/verificación de Runly.

## Decisiones MI01-B — 2026-12-13

| ID | Decisión y efecto |
|---|---|
| D26 | Requisitos estructurados de servidor y medición real; sin classifier externo obligatorio ni palabras mágicas para elegir modelo |
| D27 | Conservar pins heredados/caller y preferencias existentes; añadir pinned explícito para tarea y diagnóstico de migración, sin editar configuración real |
| D28 | Contexto adaptable solo por opt-in y sin perfil explícito; trabajo/dinero/privacidad siguen estrictos; clamp custom de empresa por instancia |
| D29 | Capacidad conocida/desconocida diferenciada; custom externo con tools/structured/streaming desconocidos rechaza, pruebas iniciales heredadas local/visión acotadas |
| D30 | Un cambio de recuperación de contexto por operación, plan sin ciclos, límites de intentos compartidos; 400 ordinario/413 ambiguo no escalan |
| D31 | Un intento de transporte por llamada gateway y costo incierto conservado; no cambiar SQL de reservas ni crear créditos gratuitos |
| D32 | Consultar circuito Groq y revalidar plan/política/empresa/guard antes de cada envío; freshness no verificable bloquea |
| D33 | Historial/procedencia desconocidos bloquean ampliación externa durante recovery; no convertir autorización business en permiso documental |
| D34 | Comparación A/B en memoria con fuentes Git y runtime sintético compartido, percentiles locales puros y costos teóricos explícitos; ninguna afirmación productiva |

Contratos, excepciones y rollback: [15](15-MI01B-SPEC.md). Resultados y condiciones: [17](17-MI01B-REPORT.md).

## Decisiones MI01-C — 2026-12-13

| ID | Decisión / consecuencia |
|---|---|
| D35 | Reutilizar tabla core mcp_state con kinds propios, TTL/cuotas/chunks; no nuevo servidor ni migración |
| D36 | Guardar IDs/revisiones y consulta normalizada, nunca documentos/filas arbitrarias en historial |
| D37 | Resultado observado conserva membresía; refresh crea otro ID; derive intersecta padre |
| D38 | Selección stable nueva e inmutable, prueba backend y revalidación de versiones; no escritura ni permiso implícito |
| D39 | Invalidar vista completa ante acceso/revisión cambiado; ocultar también receipt/texto histórico y recuperación determinista |
| D40 | Recuperación tipada conserva consultas completas/parciales y canceladas autorizadas, sin volver a ejecutar tools |
| D41 | Reusar fuentes Inventario/Compras y componentes UI; archivos y tools sin contrato siguen explícitamente pendientes |
| D42 | Medir fragmentos de contexto con fixture y probar SQL real por separado; no confundir tamaño lógico, disco, proveedor o autenticación simulada |
| D43 | Las 400 negativas B cumplían el guion; 48.39% es finalización bruta, no precisión empresarial |
| D44 | Respetar reserva pesada M06; certificación conjunta/concurrencia final queda pendiente, no usar ni duplicar su DB/Storage |

Especificación, evidencias, cuotas y rollback: [19](19-MI01C-SPEC.md), [20](20-MI01C-REPORT.md), [21](21-MI01C-TEST-MATRIX.md).

## Decisiones MI01-D — 2026-12-13

| ID | Decisión y efecto |
|---|---|
| D45 | Evolucionar la administración existente, con ámbitos instancia/empresa y paneles bajo demanda; sin segunda consola |
| D46 | Diagnóstico y simulación comparten planner/requisitos/admisión A/B; sin inferencia, reservas, herramientas ni datos empresariales |
| D47 | Configurado/habilitado/elegible/compatible/no comprobado son ejes distintos; nunca inferir saldo o disponibilidad por una clave |
| D48 | Revisión de settings/fila de empresa y advisory lock transaccional;409 ante edición concurrente; clientes heredados sin revisión conservan compatibilidad explícita |
| D49 | Prefault completa advanced anidado; validación administrativa estricta separada de lectura histórica; no reescribir configuración ni retirar pins |
| D50 | Actividad es proyección cerrada con paginación SQL y sin contenido privado; ledger de micro-USD conserva autoridad; fragmentos de llamadas no se anuncian como costo total |
| D51 | Estado de consulta separado de generación; metadata histórica no acredita vigencia actual ni acceso a ResultSet; topes C intactos |
| D52 | Evidencia SQL/UI/JWT real con login/resolver sintéticos; GoTrue/RBAC/full ERP/concurrencia completa siguen como gates E |
| D53 | Respetar rechazo automático de limpieza propia; registrar cache regenerable retenida sin reintento ni mecanismo alternativo; cero laboratorios activos |

Especificación, configuración y resultado: [22](22-MI01D-SPEC.md), [23](23-MI01D-CONFIGURATION.md), [24](24-MI01D-REPORT.md), [25](25-MI01D-TEST-MATRIX.md).

- 2026-12-13 MI02-A1: reuse the MCP universal registry (no parallel one); prepare+commit collapse into one modification capability; MirAI sees reads only until A2.

- 2026-12-13 MI02-A1 final: entity classifier (not a second registry), indexed discovery with lazy authorization, weak/strong aliases; PG lab prepared not executed. See 38.

- 2026-12-13 MI02-A2: universal reads in MirAI turn via find_capabilities/run_capability behind MIRAI_UNIVERSAL_READS (off); Home sources reuse show_query_result; no ResultSets for adapter reads yet.

- MI02-A3: revocacion efectiva en la siguiente solicitud; la cache de permisos vive un turno (ctx.capabilityCache). Lecturas por adaptador no crean ResultSet (parciales); la continuidad usa show_query_result.

- MI02-B/C: no se creo un sistema de propuestas nuevo; se abrio el existente al Home con lista verificada (sin eliminar/masivo/campos personalizados) y guarda de conflicto por updatedAt en las actualizaciones.

- MI02-D: acciones masivas sobre ResultSet congelado (max 200, validar-todo-primero, escritura por equipo, parcial reportado); 'Grupo' = campo select existente, no se crea nada implicito; interrupcion = unconfirmed sin reintento; orden de compra no incorporada (sin relacion en el modelo).

- MI02-E: lecturas con redact + lista de exclusion del piloto (5); pistas deterministas MI03; el ResultSet congelado se libera al cancelar/reemplazar; parcial nombra fallidos; interrupcion con evidencia, sin reintento. Candidato 935624a82.

- Pilot release: certificacion con Groq (gpt-oss-120b, 50 llamadas, ~0.013 USD) 3/11; correcciones de guia en show_query_result y pista de 'mis tareas'; enmascarado de secretos en texto libre; veredicto NO APTO hasta repetir con modelo real.
