# Informe ejecutivo MI01-B

Fecha: 2026-12-13. **MI01-B implementada y verificada localmente. APTO PARA MI01-C CON CONDICIONES.** No se declara MI01 completa, disponibilidad productiva ni implementación de fases posteriores.

## Resultado y respuestas para el propietario

**¿Puede seleccionar OpenRouter sin intentar Groq primero?** Sí. El perfil advanced conserva esa preferencia; además, con la nueva política adaptive autorizada y requisitos avanzados declarados por el sistema, el plan selecciona directamente el gateway. Deben estar habilitados variant=openrouter, clave del scope correcto, presupuesto, tarea/capacidades/modelos permitidos, privacidad/ZDR y circuito cerrado. Un pin explícito prevalece. La prueba 04 y los envelopes C/D hacen un solo envío simulado al gateway.

**¿Puede recuperar una solicitud de Groq que excede la ventana del modelo?** Sí, para context_window confirmado, como máximo un cambio adicional por operación, con candidato compatible y todos los guards vigentes. Si la incompatibilidad ya se conoce, omite el primer fetch inútil. Se preserva el transcript y no se ejecutan otra vez herramientas. No recupera un 400 ordinario, 413 ambiguo, cancelación ni texto ya emitido.

**¿Qué ocurre si el límite es del ERP?** Un perfil explícito, presupuesto de trabajo, dinero, privacidad o límite de salida sigue siendo estricto. Cambiar de modelo no reinicia ni amplía esos límites. Solo una preferencia predeterminada sin perfil explícito puede adaptarse mediante opt-in administrativo; el acumulado reduced permanece 12k. Si la compactación segura no basta, devuelve causa precisa y conserva las tarjetas ya obtenidas.

**¿Qué configuraciones lo impiden?** CHAT_MIRAI_MODEL y otros pins heredados/caller, tarea pinned, fallback:false, gateway apagado/sin variante/clave/presupuesto, empresa deshabilitada, modelo no permitido/no disponible/no compatible, circuito abierto, perfil estricto, política de documentos/finanzas y procedencia insuficiente. El diagnóstico distingue pin, preferencia, perfil, capacidad, selección anticipada y recuperación. No se retiró ninguna variable ni se habilitó gasto.

**¿Qué falta para usarlo en su instancia real?** Instalar/desplegar una versión que incluya estos commits en una ventana autorizada; inspeccionar configuración efectiva y presencia de overrides sin secretos; verificar modelos/capacidades/precios vigentes y política por clase; decidir expresamente si se migra un pin a automatic y si se autoriza contexto adaptable; comprobar credenciales/presupuesto, permisos, UI/SSE y concurrencia monetaria en entorno coordinado. Esta sesión no hizo ese despliegue ni consumió créditos. Historial antiguo sin etiquetas bloquea expansión externa durante recuperación; no se presume autorizado por pertenecer a una conversación business.

## Implementación y compatibilidad

Se reutilizó MI01-A y se añadió evaluación común de capacidades, contrato de requisitos observables, origen de límites, selección anticipada, recuperación por causas tipadas, contadores globales de intentos, circuito Groq efectivo y guard scoped de autorización. Se intersectan políticas custom de compañía con instancia. Ante fallo al verificar vigencia de política se bloquea el envío.

Se mantienen Home, Chat, visión, variantes OpenRouter/Vercel, SSE, propuestas y estados públicos. PFM conserva su transporte/modelo heredado y validación de recibos. Las excepciones conservadoras para modelos desconocidos están descritas en la [especificación](15-MI01B-SPEC.md). No se asumen tools/structured/streaming de un custom externo sin evidencia. Local y visión heredada conservan una prueba inicial acotada, sin certificar capacidad ni autorizar una recuperación desconocida.

Cambios intencionales: custom con capacidades desconocidas puede rechazarse antes; 400 reconocidos recuperan; Groq abierto se excluye; gateway tiene un intento por llamada; identidad/permisos se revalidan donde el servidor tiene resolver; historial desconocido bloquea cambio externo. Helpers pueden propagar un guard y los de módulo sin procedencia completa conservan ese bloqueo. Se conserva costo incierto y la cola por operación. No cambian locks/SQL de dinero, credenciales ni cuotas.

## Comparativa reproducible MI01-A / MI01-B

[Perfilado](evidence/mi01b-profile.json): 31 escenarios × 25 repeticiones = **775 operaciones por versión**, pareadas, guionadas y sintéticas. Router y plan MI01-A se cargan desde `5a8b88cf0` en memoria, usando catálogo/settings/estimador/transporte actuales compartidos. No es un despliegue histórico completo ni una tasa de éxito empresarial.

| Medida | MI01-A | MI01-B |
|---|---:|---:|
| Completadas | 325 | 375 |
| Rechazadas | 450 | 400 |
| Completadas con >1 envío (recuperación medida) | 150 | 200 |
| Selección anticipada avanzada registrada | 0 | 25 |
| Envíos totales | 750 | 800 |
| Paradas por capacidad | 150 | 75 |
| Paradas de privacidad/permisos | 75 | 100 |
| Paradas por límites ERP/trabajo/dinero | 125 | 75 |
| Planificación local pura p50, ms | 0.0080 | 0.0180 |
| Planificación local pura p95, ms | 0.0187 | 0.0398 |

La mejora incluye recuperaciones nuevas y entrada adaptable autorizada; algunos escenarios ahora rechazan donde antes completaban una respuesta simulada ignorando un circuito, capacidad custom o revocación. La diferencia neta no es solo «más éxitos». Hay 325 repeticiones de 13 escenarios protegidos donde se evita una recuperación indebida; no son 325 defectos nuevos corregidos respecto de A. En cuatro cohortes se evitan 100 envíos del guion anterior, mientras el total sube 50 porque las recuperaciones legítimas envían otra solicitud. No se afirma ahorro financiero.

**Sí cambia el resultado de solicitudes que antes se detenían**: error de contexto reconocido en Groq completa con gateway simulado, sin repetir tools. Una entrada >4k completa con política adaptable autorizada; con reduced explícito devuelve request_input y cero envíos. Duplicados exactos se compactan antes de medir, y el escenario 40 conserva la serie y completa tras recuperación. Si se agota el acumulado, no cambia de proveedor para reiniciarlo.

Cada escenario conserva p50/p95 de intentos, entrada estimada y salida reservada. La salida reservada no es consumo real. Los tiempos miden plan puro y evaluación de candidatos; excluyen SQL, builder, cola, red, parseo de respuesta simulada e inferencia. El JSON incluye máximo teórico de costo pagado por operación cuando hay precio en catálogo; no es cargo real ni precio vigente certificado. Groq/local se consideran no pagados por el presupuesto Runly existente, sin prometer gratuidad comercial. No se midió latencia productiva ni una factura real.

## Pruebas y seguridad

**426/426 pruebas aprobadas**, cero omitidas, 52 archivos y 24 hashes de fuentes estables en [verificación](evidence/mi01b-verification.json). **64 nuevas**, incluidas las 42 filas obligatorias, envelopes A–E, builder/loop Home, scoped guard, snapshots y freshness. [Matriz detallada](18-MI01B-TEST-MATRIX.md). ESLint dirigido, enlaces y revisión de whitespace aprobados. Privacidad final: 9,704 archivos, cero hallazgos; hashes sin deriva.

Las primeras ejecuciones detectaron expectativas históricas de ausencia de fallback, circuito Groq ineficaz y retry pagado interno; se transformaron explícitamente, sin borrar pruebas. Una pasada intermedia detectó que el nuevo guard se estaba instalando también en fixtures sin resolver y que el JSON de visión heredada se rechazaba como capacidad desconocida. Se corrigió el cableado para usar el resolver cuando existe y se preservó la prueba inicial de compatibilidad PFM. La pasada final no tiene fallos. No se ejecutó una certificación integral del ERP ni se repitió stress de parser PDF no modificado.

Solo datos sintéticos, proveedores simulados y funciones/rutas en proceso. No se usaron documentos privados ni cuentas empresariales. La intersección documents/financial/images sigue vigente; un destino business no obtiene autorización documental implícita. No se crean autorizaciones nuevas. El guard scoped usa el resolver existente y por tanto su frescura/cache aún debe certificarse operativamente. Los fingerprints quedan solo en memoria, sin texto ni permisos en logs.

## Inventario, documentación y decisiones

| Grupo | Archivos propios |
|---|---|
| Capacidades/política/plan | nuevo `apps/api/src/services/ai/adaptive-routing.js`; `ai-settings.js`, `ai-effective.js`, `ai-route-plan.js`, `gateway/model-catalog.js` |
| Recovery/admisión/frescura | `services/ai/ai-router.js`, `ai-runtime.js`, `context-builder.js`, `context-admission.js` |
| Superficies/guard | `routes/chat/mirai-home-turn.js`, `mirai-service.js`, `mirai-scoped-context.js`; `services/home-conversations/service.js` |
| Pruebas | nuevos `services/ai/__tests__/mi01b-capabilities.test.js`, `mi01b-routing.test.js`; expectativas en `mi01a-admission.test.js`, `scripts/mirai-mi00/diagnostic.test.mjs` |
| Reproducción | `scripts/mirai-mi01b/{scenarios,baseline,profile,verify}.mjs`; evidencias `mi01b-profile.json`, `mi01b-verification.json` |
| Producto/cierre | docs/mirai-3: 00, 02, 03, 07, 08, 09, 10, 11 actualizados; nuevos 15, 16, 17, 18 |

Prefijos abreviados de código relativos a `apps/api/src/`. No se modificaron manifiestos, lock, MCP, inteligencia documental, acciones empresariales, UI, Prisma schema ni infraestructura. El [alcance empresarial](16-ENTERPRISE-JOURNEYS.md) incorpora todo el catálogo de operaciones futuras, ResultSet conceptual, dependencias, criterios de salida y pruebas de MI01-E, MI02-A/B/C/D, MI07-A/B/C y demás fases. Objetivos de MI03 y MI07 definidos; su ejecución sigue pendiente.

## Commits, Git, recursos y continuidad

Trabajo directo en main; base `8614e92d5`. Commits propios: `c3ef0e22c` roadmap; `49b117b00` capacidades; `8546ef6b0` recuperación; `1ab8b503d` pruebas/evidencias; cierre documental en el commit que incorpora este informe. Los cambios de otras sesiones sobre MCP/intelligence/POS/dependencias se conservan y no se incluyen. No se declara Git limpio globalmente. No push, PR, publicación ni despliegue.

Sin migraciones, servicios/API/DB iniciados, Docker construido o recursos de contenedor/red/volumen creados. Se reutilizaron dependencias instaladas. Procesos Node de pruebas/perfilado finalizados; copias históricas de dos fuentes se cargaron en memoria, sin clone/worktree ni node_modules adicional. Logs intermedios privados de esta sesión se eliminan al cierre; solo fuentes y evidencia final acotada se conservan por reproducibilidad. Sin operaciones pesadas. Espacio preventivo inicial C 403,756,273,664 bytes y D 350,465,060,864 bytes; no se atribuye variación de otras sesiones a esta tarea.

Siguiente paso MI01-C: empezar por ResultSet mínimo con empresa/usuario/conversación, procedencia/cobertura, selección estable y versiones/TTL/revocación; conservar tarjetas y resultados fuera del transcript sin ampliar el conjunto aprobado. Probar «todos estos», cambio concurrente, permisos revocados y paginación antes de enlazar futuras propuestas masivas. No empezar CRUD ni MI02 como consecuencia automática del router. Configuración real, metadatos de modelos locales, historial antiguo, UI/Storage/DB y certificación MI01-E siguen pendientes.

**APTO PARA MI01-C CON CONDICIONES.**
