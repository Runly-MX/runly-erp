# Informe ejecutivo MI01-C

Fecha: 2026-12-13. **MI01-C implementada localmente. APTO PARA MI01-D CON CONDICIONES.** No se declaran completadas MI01, MI02 ni MI08, ni una certificación de producción.

## Resultado para el usuario

**¿Conserva una consulta de 10,000 registros sin enviar sus filas al modelo?** Sí, en las fuentes compatibles. PostgreSQL conserva IDs/revisiones en veinte chunks de 500 y un header, mientras el modelo recibe una referencia compacta. La página del usuario se recupera con sus permisos actuales. Límite del primer contrato: 20,000 miembros; por encima se informa cobertura parcial y no se permite «seleccionar todo» como si fuera completo.

**¿Puede continuar sobre resultados anteriores?** Sí, por ID, tarjeta, padre, referencias anteriores y «Continuar desde aquí». Los filtros existentes derivan una intersección sobre los miembros observados; cambiar de marca o periodo no incorpora filas ajenas al padre. Una cita explícita prevalece sobre el resultado activo; si hay varios resultados citados sin elección válida, se pide aclaración. No se implementó interpretación general de «el primero» ni el filtro NLP «sin fotografía»: siguen para MI03.

**¿Recupera después de una interrupción?** Sí, cuando la consulta ya produjo un conjunto autorizado. Las catorce causas requeridas están cubiertas con proveedor simulado; se conservan las tarjetas y un resumen determinista. Si fue parcial o de cobertura desconocida, no se declara investigación completa. Cancelar no reintenta herramientas ni escrituras. Si los permisos cambian antes de entregar el resultado, se ocultan también el texto y los conteos.

**¿Puede reabrir una conversación?** Sí, mientras la referencia siga vigente. Mensaje y memoria conservan el ID; PostgreSQL contiene la membresía independientemente del proveedor o cliente. Una recarga recupera la página por backend. Si expiró, fue invalidado o cambió una revisión/permiso, se informa y se solicita actualización; no se recrea silenciosamente el conjunto con otros registros.

**¿Prepara selección estable para MI02?** Sí: todos los resultados completos, IDs explícitos, página y exclusiones producen un conjunto nuevo con membresía/revisiones fijas. Registros nuevos no se incorporan. validateSelection es backend y revalida identidad, alcance y revisiones, pero no ejecuta modificaciones ni sustituye la validación transaccional futura.

**¿Qué falta para “Necesidades Aeropuerto”?** Descubrimiento y validación de campos/opciones, semántica agregar/reemplazar/conservar, permisos de escritura/campo, propuesta con diferencias y cantidad, confirmación del lote, idempotencia, auditoría, ejecución por servicios de dominio, verificación y reversión viable. Son MI02-C/D y MI03. No se creó ese campo ni se modificó ningún registro empresarial.

## Arquitectura, persistencia y módulos

[Especificación completa](19-MI01C-SPEC.md). Se reutiliza la tabla core `mcp_state`, sin Prisma schema ni migración nueva. Kinds propios separan header/chunks de OAuth/intelligence/MCP. Default TTL 24h, configurable en el constructor entre 60s y 7d; 32 conjuntos por dueño, 128 por empresa, 20k miembros y header de 32 KiB. Cleanup con el job Home existente y al crear; borrado Home elimina sus conjuntos. Los IDs no son autorización.

Inventario/item y Compras/order/invoice usan los ejecutores/filtros/proyecciones actuales. La prueba SQL real materializó Inventario y órdenes de Compra; facturas comparten el adaptador declarado, pero no se certificaron con un fixture SQL independiente. No se añadieron adaptadores de archivos/documentos, ni se almacenan sus originales o JSON arbitrario.

El header conserva consulta normalizada, padre, conteos, cobertura/procedencia, identidad/autorización interna y revisiones. El navegador recibe páginas de hasta 50 y metadata autorizada; el modelo solo resumen y, si la pide, muestra pequeña. Listas normales son selecciones explícitas observadas; refresh reejecuta la receta y devuelve otro ID. No hay copia histórica de todos los valores: un cambio de revisión exige actualizar.

Los nuevos ResultSets anuncian únicamente view, aggregate, filter, select y refresh. Exportadores anteriores permanecen compatibles para sus recetas; no se anuncia export de una selección fija ni CRUD que esta fase no implemente. Las demás herramientas siguen sus límites heredados y se enumeran en la especificación como pendientes.

## Seguridad y recuperación

Cada utilización comprueba empresa, dueño, conversación vigente, módulo/herramienta, permisos/áreas actuales y revisiones de todos los miembros. Se usan select/columns autorizados de cada fuente. Acceso diferente no obtiene metadata; pérdida de acceso o revisión invalida toda la vista antes de devolver agregaciones antiguas. Historial y referencia enviada al modelo pasan también por esa comprobación.

Home/Chat conservan resultados producidos ante context_window, request_input, operation_input, output_limit, tool_round_limit, monthly_budget, operation_budget, provider_credits, provider_unavailable, rate, timeout, cancelled, unsupported_capability e invalid_request. El modelo no ejecuta de nuevo la consulta por fallar su redacción. La cuota de retención no se presenta como selección estable: se conserva una receta con advertencia cuando es viable. Un fallo de autorización nunca se degrada a tarjeta con conteos viejos.

Cada explicación nueva solicitada por el usuario sigue pasando por MI01-A/B, rate, política de privacidad y presupuesto mensual/operación. Los datos de Compras conservan financial. No se llamó a proveedores ni se gastaron créditos. La recuperación avanzada de un job lógico entre varios turnos, con un presupuesto global propio, queda para MI07/MI08; esta fase no concede una reanudación ilimitada.

## Comparativa de contexto

[Mediciones](evidence/mi01c-profile.json), diez repeticiones por tamaño. Código real de ResultSet/Home Query contra fixture Prisma en memoria; no son tiempos SQL ni productivos. Se usan las columnas canónicas de Inventario, incluidos identificadores completos.

| Registros | Filas completas, tokens estimados | Recorte heredado | Referencia compacta | Agregado | Referencia + muestra de 3 |
|---:|---:|---:|---:|---:|---:|
| 10 | 831 | 43 | 91 | 39 | 342 |
| 100 | 8,331 | 43 | 92 | 39 | 342 |
| 1,000 | 84,231 | 43 | 92 | 39 | 343 |
| 10,000 | 852,231 | 43 | 93 | 40 | 344 |

El recorte de 43 tokens perdió las filas en estas cuatro representaciones; no es ahorro que preserve el resultado. La referencia mantiene acceso a todas las filas autorizadas en backend. Son estimaciones compartidas por caracteres, no tokenización exacta. Se mide el fragmento lógico/tool-message, no todo el HTTP con instrucciones, schemas e historial. No hubo envíos reales.

El navegador recibe aproximadamente 4.6 kB para diez filas y 7.1 kB para páginas de veinte, en vez de todas las filas. Header/chunks serializados ocupan aproximadamente 2.5 kB, 13.6 kB, 125.4 kB y 1.24 MB; no incluyen overhead físico de PostgreSQL/índices/TOAST. RSS es una observación de proceso con GC/JIT/heap compartido, no memoria aislada por conjunto. El JSON conserva p50/p95 de construcción y recuperación; para 10k, en esta ejecución del fixture, construcción ~211/235 ms y recuperación ~203/222 ms. No se atribuyen a producción.

Las llamadas findMany/count observadas fueron construcción 5/5/7/25 y recuperación 4/4/5/23. Es un contador parcial de delegados del fixture, excluye SQL de autorización, transacciones, locks e inserciones de estado; no se presenta como total de consultas SQL reales. Captura usa keyset y revalidación usa lotes de 500 IDs, sin llamadas de IA por fila. Validar todos los miembros tiene costo lineal deliberado para no filtrar agregaciones obsoletas; medir/certificar bajo carga antes de ampliar cuotas.

## Interpretación de MI01-B

[Análisis conservado](evidence/mi01c-mi01b-analysis.json). No se reescribió la evidencia histórica. De 775 operaciones, 375 completaron y 400 terminaron como se esperaba en pruebas negativas:

| Categoría primaria excluyente | Operaciones |
|---|---:|
| Seguridad: cambio de empresa/revocación | 50 |
| Privacidad | 50 |
| Presupuesto/límite ERP | 75 |
| Cancelación | 50 |
| Destino incompatible | 25 |
| Negativa deliberada: invalid/413/pin/indisponibles | 100 |
| Contexto sin recuperación autorizada | 50 |
| Error recuperable pendiente / defecto inesperado / información insuficiente | 0 / 0 / 0 |

Tasa bruta de finalización: 48.39%. Cumplimiento de la expectativa del guion: 775/775. Ninguna cifra equivale a precisión lingüística o empresarial. Los casos recuperables que terminaron correctamente están entre las 375 completadas, no entre las 400 restantes.

## Pruebas: real frente a simulado

- Regresión dirigida: **485/485**, 58 archivos, sin omitidas; incluye MI01-A/B, Home Query, conversaciones, MirAI, propuestas/streaming, visión, SDK y helpers frontend. **48 pruebas nuevas C** en tres suites. Fuentes verificadas mediante 37 hashes. [Resumen](evidence/mi01c-verification.json).
- PostgreSQL 18 desechable: **5/5**, Prisma real, almacenamiento en chunks, Inventario/órdenes reales del fixture SQL, cliente nuevo para reapertura, IDs añadidos fuera del conjunto estable, revisión cambiada, compañía/usuario, módulo deshabilitado, conversación eliminada, expiry/cleanup. Ejecución del bloque fundacional `f21d47cf9`; no se certifica una base compartida. [Evidencia](evidence/mi01c-postgres.json).
- Chromium real: **6 recorridos**, componente ResultSetCard y rutas Hono reales, con autenticación y datos sintéticos en memoria. Escritorio, paginación, selección, recarga/reapertura, móvil 375px/oscuro, revocación; captura móvil inspeccionada, excluida de la evidencia final y pendiente de eliminación por el bloqueo descrito abajo. [Evidencia](evidence/mi01c-browser.json).
- ESLint dirigido, whitespace y enlaces pasaron. Gate final de privacidad: **9,746 archivos, cero hallazgos**. No se ejecutó toda la suite del ERP ni stress PDF no modificado.

Las primeras pasadas corrigieron un fixture sin enabled, costo cuadrático del matcher del fixture, configuración de resolución/middleware del harness Vite y cierre del menú mientras se cargaban referencias. También se añadió ocultación de recibos históricos y revalidación antes de redactar recuperación. No se borraron pruebas antiguas. La comprobación final distingue escenarios negativos correctos de defectos.

## Limitaciones operativas y para MI01-D

Pendiente: login Supabase real + frontend/API completos de una instancia, navegación completa entre vistas/compositor/adjuntos y UI autenticada contra SQL en un solo recorrido. Se verificaron sus componentes/capas por separado; no se declara certificación extremo a extremo del ERP. Los mocks de autenticación del navegador no acreditan roles reales.

La reserva pesada de M06 pertenece a otra sesión. Tras la prueba fundacional SQL se continuó con pruebas en proceso y navegador; no se duplicó ni utilizó su PostgreSQL/Storage. Certificación adicional de concurrencia/quotas reales del store, ciclo completo de conversación SQL y última integración UI+DB queda para una ventana coordinada. Las funciones de locks/guardas existen, pero no se inventa ese resultado. El resolver/catálogo conserva su frescura/cache actual; futuras escrituras deben revalidar en su transacción. Referencias expiradas ya limpiadas requieren consulta nueva; no hay restauración mágica de datos eliminados.

MI01-D debe mostrar origen/capacidad de modelo, preferencias/pins y diagnósticos A/B sin mezclar fallos del modelo con consulta completa o referencia stale/expired/partial. Reutilizar los contratos cerrados; no aumentar límites ni implementar CRUD como parte de ese panel. MI02 consumirá validateSelection, con nueva autorización/confirmación/idempotencia y revisión por registro/campo.

## Git, archivos, migraciones y recursos

Trabajo en main sobre `113b856da`. Cambios propios: nuevo `services/result-sets/{store,index}.js` y tres suites/fixture; adaptador de Home Query; rutas Home ResultSet; integración de referencias, purga e historial de conversaciones; show_query_result, Home/direct recovery; validadores y SDK Home; ResultSetCard y los renderers Home/Chat existentes. Scripts C para SQL, navegador, contexto, interpretación B y verificación; especificación/informe/matriz y continuidad en docs/mirai-3. Inventario detallado y commits en [progreso](11-PROGRESS.md).

Commits propios: `f21d47cf9` persistencia y SQL; `b5487d5b3` integración/recuperación; `515abdfd0` SDK/UI; `ff48572b9` conteos, orden y muestras completas; `a572a4c1a` procedencia financiera; `58395da4a` runners y evidencia. El commit que incorpora este informe cierra documentación; la limpieza administrativa sigue pendiente.

No cambios en Prisma schema ni migraciones, configuración efectiva, proveedores, dependencias o MCP/intelligence de otras sesiones. Sin push, PR, publicación ni despliegue. El árbol global contiene trabajo ajeno; el cierre exige cero cambios propios pendientes, no borrarlo.

Recursos: un contenedor PostgreSQL18 con tmpfs 512 MiB/RAM 512 MiB/1 CPU y un puente loopback propios, retirados y verificados; imagen cacheada compartida reutilizada, ninguna imagen/volumen/red nueva. No Storage, OCR ni ERP duplicados. Servidor Vite local y Chromium headless cerrados en finally. Cinco JSON finales, 18,577 bytes, se conservan por reproducibilidad junto a fuentes. No se atribuye espacio de capas compartidas ni variación de otros trabajos a esta tarea; no se compactó VHDX.

**Limpieza administrativa bloqueada:** la revisión automática de aprobación rechazó el borrado de la caché Vite y nueve logs/PNG/output propios con el motivo genérico «blocked by policy». No se ejecutó esa eliminación ni se intentó otro mecanismo. Permanecen `mi01c-vite-cache` (53,101,987 bytes lógicos) y nueve archivos `mi01c-*` (105,490 bytes lógicos), todos en el registro privado de sesiones de Git. Son regenerables y no se retienen por valor funcional; requieren limpieza manual o una vía autorizada posterior. Cero contenedores propios remanentes verificados. La implementación está entregada, pero el cierre administrativo de la tarea queda pendiente de esa limpieza.

Rollback y ciclo de vida: [19](19-MI01C-SPEC.md). **APTO PARA MI01-D CON CONDICIONES.**
