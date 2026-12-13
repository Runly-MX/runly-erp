# Matriz de integración MI01-E

Fecha: 2026-12-13 (México). Laboratorios sintéticos locales y secuenciales: producto/SQL/rendimiento y matriz de navegadores, con la misma fuente funcional y build de producción. Sin tráfico a proveedores comerciales, publicación ni despliegue. Los resultados acreditan este candidato en esos laboratorios, no certificación de producción.

| Capa | Prueba y evidencia | Resultado |
|---|---|---|
| Identidad | Login UI y API nativos contra GoTrue, ocho identidades | Aprobado |
| Roles/empresa/áreas | Instancia vs administrador de empresa; empresa ajena; área50; membresía dual100/7; revocación | Ver integración JSON |
| Administración | Vista previa/aplicar SQL/recarga, Equilibrado5 USD, contexto adaptable, conflicto409 conserva borrador | Aprobado |
| Runtime | Economía/Equilibrado/Avanzado/Personalizado guardados; siguiente operación usa ruta correspondiente | Aprobado |
| Multiproceso | Cambio perfil, rotación y eliminación de clave en A afectan siguiente llamada B | Aprobado |
| HTTP | Éxito, contexto400 confirmado, 400 inválido, 413, 429, 503, timeout, créditos, capacidad, stream roto, cancelación | 19 escenarios de transporte |
| Home | Consulta exacta SQL, consulta iniciada en UI, herramienta, recuperación, fallo posterior, recarga, paginación, selección | Ver resultados nativos |
| Chat | Panel privado REST con persistencia/recarga y rechazo de usuario ajeno | No acredita Realtime |
| ResultSets | Cohortes0/1/50/500/1k/10k/20k/20001, revisión, borrado, parcial, cuotas y caducidad | HTTP nativo + SQL separado |
| Presupuesto | Dos clientes Prisma, 5/10 USD, cuota y propio, incertidumbre, cierre idempotente, zona | 9 checks SQL |
| Navegadores | Chromium/Firefox/WebKit de escritorio, tamaños y temas | Ver browsers JSON |

Comprobaciones de producto efectivamente ejecutadas:

- frontend real login and native instance administration
- UI preview/apply balanced5 USD persists in real SQL and after reload
- UI adaptive policy saves to runtime
- visible automatic and direct OpenRouter simulation results; zero provider dispatch
- active navigation visible at8 viewports; deliberate manual scroll preserved
- two authenticated browser editors:409 preserves stale draft and prevents overwrite
- 8 real GoTrue identities; native admin and tenant routes reject foreign company/instance
- native deterministic Home conversation completes with zero provider requests
- business count originates in real Home composer and completes without provider HTTP
- explicit MirAI Home composer streams a real HTTP tool round and renders retained SQL results
- real Home reopens retained SQL results, paginates and freezes stable selection
- native area restriction and dual membership resolve SQL counts50/100/7
- user without generative AI retains authorized deterministic query
- independent invoice SQL fixture matches native Home row; financial amounts are not invented
- native no-AI permission blocks generation before HTTP provider
- four persisted profiles drive real native Home/router HTTP transport and SQL tool results
- native Groq context recovery to gateway preserves executed SQL tool and result
- failed model generation preserves authorized SQL results without reexecuting tool
- generative AI disabled keeps deterministic Home operational
- two complete API processes: save onA affects next runtime operation onB
- vault rotation and removal propagate before next dispatch on independent API
- native ResultSets0/1/50/500/1k/10k/20k/20001;20 measured10k revalidations; stale/delete/partial guards
- real second-process env pin is visible and overrides advanced simulation
- native SSE disconnect cancels provider round and persists completed SQL result exactly once
- native derive and immediate role revocation reauthorize retained rows and history
- deleted conversation cannot reopen its retained ResultSet
- native membership removal blocks a still-valid GoTrue JWT
- native Chat private panel persists and reloads a simulated answer; foreign user denied
- native company custom requires own key, routes with that key, disabling never borrows instance credentials; inherit restored
- genuine GoTrue60-second JWT expiry rejects old token; genuine refresh restores native API access

Comprobaciones SQL independientes:

- 5 USD:30 simultaneous reserves across two Prisma clients admit exactly20 x0.25
- 10 USD:25 concurrent0.5 USD reserves never exceed budget
- company quota is counted once inside shared budget; own credentials use separate scope
- multi-call settlement preserves micro amounts and uncertainty; settle is idempotent
- abandoned reserve remains uncertain after sweep; period changes follow configured time zone
- owner quota31/32/33 serializes concurrent creation across independent clients
- company quota127/128/129 is enforced across multiple owners and two clients
- controlled expiry and concurrent cleanup leave foreign kinds intact and free quota
- store accepts20k references in40 chunks and rejects20001 without partial write

Límites de cobertura: las pruebas de cuotas31/32/33 y127/128/129 y caducidad usan servicios SQL reales y reloj controlado; no son129 sesiones de navegador. El transporte de errores usa runtime/budget de fixture; los perfiles, herramientas y recuperación nativos tienen recorrido autenticado separado. No hay exhaustividad de lectores de pantalla, teclado en cada control, zoom físico ni dispositivos físicos. No se certifica toda la superficie de los otros módulos del ERP.
