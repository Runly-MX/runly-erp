# Informe ejecutivo MI01-D

Fecha: 2026-12-13. **Implementación funcional local entregada. APTO PARA MI01-E CON CONDICIONES.** No se declaran MI01 completa, MI02, MI08 ni producción certificadas. La limpieza administrativa está pendiente por el rechazo automático descrito al final.

## Cobertura de los20 puntos de entrega

| Punto solicitado | Resultado / ubicación en este informe |
|---|---|
|1. Veredicto | Apto para E con condiciones; limpieza administrativa pendiente |
|2. Funcionalidades | Configuración efectiva, edición revisada, simulación y observabilidad |
|3. Pantallas | Configuración MirAI existente, seis secciones, instancia/empresa |
|4. Capturas |11 PNG reales; tabla y manifiesto en Capturas y diseño |
|5. Administrable | Perfiles, tareas/modelos, privacidad, contexto, adaptativo, presupuesto y vault autorizado; mapa23 |
|6. Infraestructura | Env/pins, endpoints, Ollama, claves maestras y actualización de versión |
|7. Overrides | Diagnóstico explícito de pins, origen y restricciones efectivas |
|8. Perfiles | Económico, Equilibrado, Avanzado y Personalizado preservados |
|9. Simulador | Funciones reales, argumentos manuales, sin inferencia ni efectos |
|10. Trazabilidad | Actividad paginada, detalle cerrado y cobertura histórica explícita |
|11. Dinero | Ledger autoritativo, reservas/incertidumbre, desconocido separado de0 |
|12. Multiempresa | Guards actuales, tenant autenticado y credenciales/circuitos por ámbito |
|13. Rendimiento | Métricas locales acotadas; no equivalen a producción |
|14. Pruebas |514 dirigidas,27 checkpoints SQL/UI y3 adicionales de borrador |
|15. Real/simulado | PostgreSQL/Prisma/JWT/Chromium reales; login/RBAC y proveedores sintéticos |
|16. Recursos | Laboratorio retirado, evidencia conservada, caché con limpieza bloqueada |
|17. Commits | Siete funcionales enumerados en progreso; evidencia `022b2d0e3`; cierre documental por ruta |
|18. Git | Main local, cambios propios commiteados, sin push y preservando trabajo ajeno |
|19. Pendientes | GoTrue/RBAC/ERP completos, frescura/concurrencia, ResultSets, build y accesibilidad |
|20. Certificación E | Siete condiciones concretas al final; E no se inicia automáticamente |

## Resultado y pantallas

Se evolucionó Configuración → MirAI e IA de runly.core. La misma pantalla distingue instancia y empresa, y organiza Resumen, Proveedores, Modelos y enrutamiento, Presupuesto, Actividad y Diagnóstico. Se reutilizan componentes, vault, SDK, catálogo, reportes y servicios actuales. No se creó otra administración ni se rediseñaron Home, Chat o los controles compartidos.

El resumen expone origen/perfil/política/contexto efectivos, proveedores configurados/habilitados y no comprobados, circuitos, presupuesto/quota/comprometido/reserva/incertidumbre, límites y alertas de pins. No asigna números inventados a consultas deterministas o recuperaciones que no fueron registradas. Actividad permite inspeccionar las operaciones conocidas, con cobertura histórica explícita.

Modelos y enrutamiento toma nueve tareas del backend, muestra requisitos/pins, mantiene modelos del catálogo y permite preferencias, modelos compatibles, whitelist, pins explícitos, fallback, privacidad, salida/contexto y opt-in adaptable con techo e intentos autorizados. La lectura de configuraciones antiguas permanece compatible; las nuevas escrituras rechazan preferencias incompatibles o modelos no autorizados.

Guardar mantiene borrador, valida/previsualiza diferencias anterior/propuesto/efectivo y necesita Aplicar cambios. Descartar y ConfirmDialog evitan pérdida silenciosa en navegación soportada. La revisión transaccional detecta cambios concurrentes, también en modo/cuota de empresa. Una restricción o pin que limita lo guardado produce advertencia, no una promesa de que la ruta cambió.

## Respuestas expresas

| Pregunta del propietario | Respuesta comprobable |
|---|---|
| ¿Puede descubrir si MirAI está forzado a Groq? | **Sí.** Resumen/tareas identifican CHAT_MIRAI_MODEL y equivalentes, proveedor forzado y origen legacy_env_pin. El simulador respeta ese pin |
| ¿Puede preferir OpenRouter para tareas avanzadas? | **Sí, bajo elegibilidad.** Gateway OpenRouter + clave/presupuesto, perfil Avanzado para tareas pesadas o selección adaptativa opt-in para requisitos avanzados; Personalizado permite preferencia por tarea. Un pin, privacidad o presupuesto pueden impedirlo y se explican |
| ¿Puede mantener Groq para tareas económicas? | **Sí.** Económico conserva orden base; con Ollama técnico habilitado puede preferirse local. Preferencias de tarea y pins mantienen su semántica; no se cambió el perfil de una instalación real |
| ¿Puede configurar5 o10 USD mensuales? | **Sí.** Validados por el contrato existente; guardado/reapertura de5 probado en navegador/SQL. No se aplicaron a ninguna instalación real ni son un saldo del proveedor |
| ¿Puede saber por qué agotó contexto? | **Sí cuando hay telemetría A/B.** Causa, entrada estimada/reportada, reserva de salida, trabajo usado y límite se separan de la ventana del modelo. Históricos sin esos datos muestran desconocido |
| ¿Puede simular sin créditos? | **Sí.** Funciones reales de planificación/requisitos/admisión/recuperación, con propuestas manuales/escenarios y cero solicitudes externas, reservas, cargos o cambios empresariales |
| ¿Distingue consulta completada y fallo de redacción? | **Sí en operaciones con metadatos.** queryState/resultState y generación se muestran separados. Es estado al finalizar; no concede vigencia/acceso actual al conjunto |
| ¿Qué cambios requieren VPS/infraestructura? | Env/pins, endpoints, habilitación técnica de Ollama y llaves maestras de cifrado; instalación/actualización de la versión. Settings/perfiles/presupuesto autorizados y vault existente no requieren editar .env cuando la infraestructura ya está preparada |

La selección avanzada responde a requisitos estructurados disponibles; D no añade un clasificador semántico empresarial universal. Una consulta exacta nativa continúa sin necesitar IA; el escenario del simulador solo examina su envolvente de routing.

## Seguridad, actividad y costos

Instancia mantiene core.instance.read/update + instanceAdmin. Empresa mantiene core.ai.company.manage y tenant autenticado, claves propias separadas, clamp de privacidad/ZDR/modelos/contexto e aislamiento de operaciones. El API cerrado rechaza un companyId de simulación; los IDs administrativos no autorizan consultas empresariales. Vistas privadas/no-store, cachés por usuario/empresa y ocultación ante errores evitan reutilizar datos de otro ámbito.

Actividad pagina backend y filtra periodo UTC, proveedor, modelo, tarea, superficie, causa, estado y recuperación. Detalle contiene fecha/perfil/destinos/intentos/rondas/tokens/tiempo/límite, estado de consulta/generación y fragmentos de costos conocidos. No contiene actor/conversación privada, preguntas, respuestas, argumentos, documentos, registros, handles ni conteos de ResultSets. Una recuperación de una ronda anterior no desaparece porque la última fue normal.

El ledger de micro-USD sigue siendo la autoridad financiera. Se distinguen reportado, estimado pendiente, reservas, incierto y conciliado; comprometido no se suma otra vez a sus componentes. El disponible de una cuota sigue sujeto al presupuesto compartido; el admin de empresa no obtiene un supuesto saldo global. Se muestran hasta seis decimales, incluido0.000001 USD. Saldo/créditos externos desconocidos no se calculan restando consumo al presupuesto. No hay recarga ni compra automática.

## Evidencia real y simulada

- **514/514 pruebas dirigidas**,59 archivos, sin omitidas,54 fuentes de producción estables. Incluye29 pruebas nuevas D y regresión A/B/C, Home, Chat, streaming, presupuestos/credenciales y SDK/helpers. [Resumen](evidence/mi01d-verification.json).
- **27 comprobaciones integradas** con Chromium real, pantalla actual + SDK, rutas Hono, Prisma, PostgreSQL18 desechable y verificador JWT de producción. Guarda/preview/descartar/reabrir, concurrencia, empresa/rol revocados, filtros/paginación sobre10k runs, ledger fraccionario, teclado Escape/guarda, móvil/oscuro y empresa sin vista de instancia. [Evidencia](evidence/mi01d-integration.json).
- **Tres comprobaciones adicionales en Chromium** verifican borrador conservado durante refetch, preview obsoleto409 sin pérdida y descarte explícito que carga la versión persistida. Usan SDK/Hono reales y DB/autenticación en memoria; no se suman a los27 checkpoints PostgreSQL. [Evidencia](evidence/mi01d-draft.json).
- La identidad/inicio local y el resolver de permisos del laboratorio son sintéticos. **No es login de contraseña Supabase GoTrue ni certificación del resolver completo del ERP.** La DB usó tablas core mínimas y dos migraciones existentes dentro del laboratorio, sin alterar esquema o bases compartidas.
- Proveedores,429/503/créditos/fallback y capacidades se simulan; no se probaron cuentas comerciales ni modelos remotos. Pruebas de transporte A/B permanecen en la regresión. La comparación de cuatro perfiles contra el router real utiliza fetch simulado y frontera monetaria sustituida.
- ESLint dirigido, diff/whitespace, enlaces y privacidad se registran en el cierre de [progreso](11-PROGRESS.md). No se corrió toda la suite del ERP ni una compilación completa de producción.

El bloque integrado final de producción fue `dc57d462e`. Después se reforzaron la advertencia de guardado limitado, whitelist, variante gateway, fallback inexistente, circuitos/credenciales custom y presupuesto desconocido sin cuota. Tienen regresión dirigida posterior, sin cambiar esquema, locks o escrituras ni repetir el laboratorio SQL. La conservación del borrador ante refetch y409 tiene además las tres comprobaciones Chromium descritas, con DB/auth en memoria. No se presenta cada rama adicional como una captura independiente.

La verificación encontró y corrigió: retorno void del advisory lock incompatible con Prisma; defaults anidados de advanced omitidos al heredar; conservación de reglas de lectura antiguas; doble paginación/búsqueda local ambiguas; filtros que no permitían volver a Todos; etiquetas e inputs; captura durante transición y falta de CSS runtime compartido en el arnés. Se conservan únicamente las capturas finales, sin fotos generadas ni decenas de iteraciones.

## Capturas y diseño

Hay **11 PNG reales**,1,050,368 bytes, más índice HTML local. [Manifiesto y hashes](evidence/mi01d-screenshots.json). Galería local: `.git/agent-sessions/mi01d-review/index.html`; fuera de Git, accesible mediante enlaces locales de la entrega. Son vistas del viewport real con CSS Runly compartido: el runtime usa content-visibility para contenido fuera de pantalla, por lo que no se fabricó una captura larga de contenido no renderizado.

| Archivo local | Evidencia |
|---|---|
| 01-resumen-escritorio.png | Resumen de instancia |
| 02-resumen-oscuro.png | Modo oscuro |
| 03-proveedores.png | Administración existente de proveedores |
| 04-modelos.png | Configuración por tareas/modelos |
| 05-presupuesto.png | Ledger/presupuesto |
| 06-actividad.png | Paginación y estados técnicos |
| 07-detalle.png | Panel lateral, consulta completada/generación interrumpida |
| 08-simulador.png | Plan determinista sin consumo |
| 09-pin-groq.png | Pin vigente que limita el plan |
| 10-movil.png |375px, oscuro |
| 11-configuracion-empresa.png | Sesión de administrador de empresa, sin vista de instancia |

Se usan PageHeader, SectionCard, Runly fields, DataTable/tarjetas móviles, Sheet, ConfirmDialog, Skeleton/ErrorState/EmptyState y SegmentedControl existentes. Sin cambios globales, aumento de límites ni nuevas dependencias. Azul/verde y superficies del tema; naranja solo para restricciones/circuito/presupuesto reales. La revisión fue visual y funcional dirigida, no una auditoría integral de accesibilidad.

## Rendimiento medido

| Medición | Resultado y límite de interpretación |
|---|---|
| Historial real sintético10k | Página20:17,536 bytes de JSON y dos consultas Prisma de actividad; excluye SQL de identidad ejecutado con otro pool |
| Latencia local de esa página | ~39.2ms en la última corrida; incluye Hono/Prisma/puente local, no latencia productiva ni percentil remoto |
| Carga inicial de revisión | ~3.56s en Vite/Chromium de desarrollo;4 solicitudes incluyendo login sintético,31,089 bytes de cuerpos observados. No es SLO de producción |
| Planeación pura |450 muestras, p50~0.03ms/p95~0.08ms; sin DB/red/inferencia |
| Diagnóstico sanitizado de fixture |9,928 bytes; variante de datos concreta, no máximo universal |
| Módulos UI nuevos |19,768 bytes transpilados/minificados,7,503 sumando gzip individual. Excluye imports, CSS, SDK y reparto real de chunks; no equivale al bundle incremental de producción |

[Perfil](evidence/mi01d-profile.json). No hay polling ni llamadas implícitas al proveedor. Operaciones no se cargan todas al navegador. Paneles operativos se importan lazy; no se añadió un import directo a Home. El tamaño final del build/arranque real del ERP sigue para MI01-E.

## Git, recursos y límites del cierre

Trabajo en main, base `927832c29`, inicialmente limpio. [Progreso](11-PROGRESS.md) enumera commits propios y gates finales. Backend/SDK/UI/pruebas/scripts/evidencias/documentación se commitean por responsabilidad. Sin ramas/worktrees/clones, push, PR, despliegue, publicación, cambio de configuración real, Prisma schema, dependencias ni datos empresariales. Se preserva el trabajo concurrente M07/M08 en intelligence/MCP y sus archivos; no se exige un árbol global limpio borrándolo.

Se reutilizó PostgreSQL18 cacheado en contenedores propios secuenciales, cada uno con tmpfs/RAM512MiB,1CPU, labels/expiry y rotación de logs. Puentes loopback, Vite y Chromium propios se cerraron en finally también en fallos. Cero imágenes construidas/descargadas y cero volúmenes/redes nuevas; cero contenedores propios remanentes verificados. No Storage/OCR/full ERP duplicados ni Docker/WSL reiniciados/compactados. La reserva se liberó para M07/M08.

Se conservan seis JSON finales88,797 bytes y la galería local1,053,367 bytes por evidencia única. Espacio Windows inicial: C403,174,318,080 y D350,405,386,240 bytes; observación posterior a laboratorios: C402,797,363,200 y D350,346,792,960. Son cifras globales con trabajo concurrente; no prueban consumo exclusivo ni espacio VHDX recuperado por esta tarea. La observación final se registra en progreso.

**Limpieza administrativa bloqueada:** la revisión automática de aprobación rechazó, antes de ejecutarlo, el borrado de la caché Vite propia verificada con el motivo genérico «blocked by policy». No se intentó otra vía. Quedan54,283,350 bytes lógicos en `.git/agent-sessions/mi01d-vite-cache`, regenerables y pendientes de limpieza manual/autorizada. Los recursos bloqueados de MI01-C/M06 no se tocaron. La entrega funcional está terminada; no se declara cerrado ese pendiente administrativo.

## Condiciones y propuesta MI01-E

1. Certificar con login real Supabase y resolver/roles/tenant reales en instancia aislada; validar rutas directas y revocación/cambio de empresa/usuario bajo sesión completa.
2. Verificar frontend/API/DB completos con Home/Chat/streaming y la misma configuración guardada; revisar la rama de advertencia de guardado limitado en recorrido completo y migración de clientes antiguos sin revisión.
3. Certificar cuotas/limpieza/concurrencia de ResultSets10k/32/128/24h/20k y costos de revalidación. D solo los diagnostica; no eleva límites ni inspecciona filas sin autorización.
4. Comprobar presupuesto compartido/propio/cuota y concurrencia financiera/cambio de periodo reales, incertidumbre y frescura entre procesos. No confundir el fixture de ledger/configuración con esa certificación completa.
5. Medir bundle de producción, historial mayor, índices y latencias p95 bajo carga; ampliar revisión de teclado/lectores de pantalla/errores/vacíos/etiquetas largas. Las pruebas móviles D son dirigidas, no todos los estados combinados.
6. Si se desea comprobar proveedores reales, hacerlo posteriormente con autorización y presupuesto explícitos, políticas de datos y cuenta sintética; una clave presente seguirá sin ser prueba de operación.
7. Resolver la limpieza manual bloqueada y conservar la evidencia final. No iniciar MI02, CRUD ni despliegue como parte de esa limpieza.

Contratos y rollback: [22](22-MI01D-SPEC.md). Inventario/permisos: [23](23-MI01D-CONFIGURATION.md). [Matriz de pruebas](25-MI01D-TEST-MATRIX.md).

**APTO PARA MI01-E CON CONDICIONES.**
