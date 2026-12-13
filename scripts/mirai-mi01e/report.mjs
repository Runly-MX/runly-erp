import {readFile,writeFile} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import assert from 'node:assert/strict';
const read=async name=>JSON.parse(await readFile(`docs/mirai-3/evidence/mi01e-${name}.json`,'utf8'));
const [integration,db,perf,build,tests,visual,resources,browsers]=await Promise.all(['integration','database','performance','build','verification','visual','resources','browsers'].map(read));
assert.equal(integration.errors.length,0);assert.equal(tests.fail,0);assert.equal(tests.sourceStable,true);assert.equal(resources.cleanupVerified,true);
assert.ok((await read('gates')).results.every(x=>x.exitCode===0));
assert.equal((await read('browser-resources')).cleanupVerified,true);
assert.equal(visual.unexpectedDuplicates.length,0);assert.ok(visual.items.length-visual.duplicates.length>=20);
for(const engine of ['chromium','firefox','webkit'])assert.equal(browsers.results.find(x=>x.browser===engine)?.checks?.length,16);
assert.ok(browsers.results.some(x=>x.realDualMembershipUiSwitch===true));
for(const required of ['genuine GoTrue60-second JWT','native SSE disconnect','native company custom'])assert.ok(integration.passed.some(x=>x.startsWith(required)),required);
const head=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim();
const ff=browsers.results.find(x=>x.browser==='firefox');
const cleanup=await read('local-cleanup');
const docs=new Map();
const common='Fecha: 2026-12-13 (México). Laboratorios sintéticos locales y secuenciales: producto/SQL/rendimiento y matriz de navegadores, con la misma fuente funcional y build de producción. Sin tráfico a proveedores comerciales, publicación ni despliegue. Los resultados acreditan este candidato en esos laboratorios, no certificación de producción.\n\n';
const verdict='MI01: **COMPLETA para el alcance A–E de laboratorio, con limitaciones operativas explícitas**. Certificación integrada: **APROBADA CON CONDICIONES**. Piloto: **APTO CON CONDICIONES**. Producción: **PENDIENTE DE VALIDACIÓN Y AUTORIZACIÓN**. MI02: **APTO CON CONDICIONES**, sin iniciar su implementación.';
docs.set('26-MI01E-CERTIFICATION.md',`# Certificación integrada MI01-E

${common}${verdict}

Base de la sesión: \`8a1e22cf7006529470293e4cc9fc73f6c9c7fb21\`. Candidato de fuentes y harness: \`${head}\`. Última corrección funcional: \`656c161ec\`. Build frontend: \`${build.sourceBlock}\`; las fuentes frontend del candidato son iguales a las de ese build. La verificación contiene hashes de ${tests.sources.length} archivos de producción antes/después y confirma estabilidad: ${tests.sourceStable}. Un commit posterior exclusivamente documental no supone otra compilación.

ERP completo: frontend Vite de producción, proceso normal Hono, todas las migraciones y seed normal, PostgreSQL 18, GoTrue real y Storage real. Ocho identidades creadas por GoTrue, contraseñas aleatorias en memoria, membresías y RBAC propios del ERP; no tokens de sesión fabricados. Los JWT de servicio/anon del laboratorio son configuración de la infraestructura desechable. Realtime tiene primitivas SQL mínimas requeridas por migraciones, pero no se levantó su servidor: no se acredita entrega WebSocket.

Proveedor simulado por HTTP local con protocolo de chat completions y SSE. Los fixtures de transporte y tests unitarios son evidencia separada de la integración autenticada. Egreso del proceso de prueba y navegador limitado a loopback. Ningún dato privado ni archivo .env real se copió al laboratorio.

Pruebas: ${tests.pass}/${tests.tests} Node TAP, ${tests.skipped} omitidas, ${db.passed.length} comprobaciones SQL y ${integration.passed.length} comprobaciones de producto. No sumar el test padre de transporte como otro escenario: son 19 escenarios HTTP y 20 entradas TAP. Matriz, métricas, límites y kit de piloto en documentos 27–33.

Condiciones para piloto: ventana autorizada, respaldo verificado, imágenes inmutables del candidato, prueba del proveedor contratado sin datos privados iniciales, revisión de claves/saldo/catálogo/políticas/privacidad, Realtime y clientes reales del piloto. No se declara compatibilidad física con Safari/iPhone/Android/Windows nativo por pruebas de motores de escritorio. No se inicia MI02 ni se liberan instaladores automáticamente.
`);
docs.set('27-MI01E-INTEGRATION-MATRIX.md',`# Matriz de integración MI01-E

${common}| Capa | Prueba y evidencia | Resultado |
|---|---|---|
| Identidad | Login UI y API nativos contra GoTrue, ocho identidades | Aprobado |
| Roles/empresa/áreas | Instancia vs administrador de empresa; empresa ajena; área50; membresía dual100/7; revocación | Ver integración JSON |
| Administración | Vista previa/aplicar SQL/recarga, Equilibrado5USD, contexto adaptable, conflicto409 conserva borrador | Aprobado |
| Runtime | Economía/Equilibrado/Avanzado/Personalizado guardados; siguiente operación usa ruta correspondiente | Aprobado |
| Multiproceso | Cambio perfil, rotación y eliminación de clave en A afectan siguiente llamada B | Aprobado |
| HTTP | Éxito, contexto400 confirmado,400 inválido,413,429,503,timeout,créditos,capacidad,stream roto,cancelación | 19 escenarios de transporte |
| Home | Consulta exacta SQL, consulta iniciada en UI, herramienta, recuperación, fallo posterior, recarga,paginación,selección | Ver resultados nativos |
| Chat | Panel privado REST con persistencia/recarga y rechazo de usuario ajeno | No acredita Realtime |
| ResultSets | Cohortes0/1/50/500/1k/10k/20k/20001, revisión,borrado,parcial,cuotas y caducidad | HTTP nativo + SQL separado |
| Presupuesto | Dos clientes Prisma,5/10USD,cuota y propio,incertidumbre,cierre idempotente,zona | ${db.passed.length} checks SQL |
| Navegadores | Chromium/Firefox/WebKit de escritorio, tamaños y temas | Ver browsers JSON |

Comprobaciones de producto efectivamente ejecutadas:

${integration.passed.map(x=>`- ${x}`).join('\n')}

Comprobaciones SQL independientes:

${db.passed.map(x=>`- ${x}`).join('\n')}

Límites de cobertura: las pruebas de cuotas31/32/33 y127/128/129 y caducidad usan servicios SQL reales y reloj controlado; no son129 sesiones de navegador. El transporte de errores usa runtime/budget de fixture; los perfiles, herramientas y recuperación nativos tienen recorrido autenticado separado. No hay exhaustividad de lectores de pantalla, teclado en cada control, zoom físico ni dispositivos físicos. No se certifica toda la superficie de los otros módulos del ERP.
`);
const p=perf.revalidation10000;
docs.set('28-MI01E-PERFORMANCE.md',`# Rendimiento MI01-E

${common}Página50 sobre10000 miembros: ${p.samples} muestras, p50 **${p.p50Ms.toFixed(2)}ms**, p95 **${p.p95Ms.toFixed(2)}ms**. Queries SQL por ventana: ${Math.min(...p.queries)}–${Math.max(...p.queries)}; filas devueltas a Node ${Math.min(...p.rowsReturnedBySql)}–${Math.max(...p.rowsReturnedBySql)}; máximo por sentencia ${p.maxRowsPerStatement}. Bytes SQL decodificados ${Math.min(...p.decodedSqlBytes)}–${Math.max(...p.decodedSqlBytes)}. RSS API ${Math.min(...p.apiRssBytes)}–${Math.max(...p.apiRssBytes)} bytes; no es memoria exclusiva del ResultSet.

El instrumento envuelve las dos modalidades reales de pg.query (callback/promesa). Una corrida preliminar contaba queries pero devolvía0filas: se descartó esa medición. La ventana final incluye autorización y trabajos de fondo superpuestos. Filas devueltas no son filas físicas recorridas: no se ejecutó EXPLAIN ANALYZE. No afirmar ese dato. La revalidación recorre miembros en lotes acotados; no es una consulta SQL por cada miembro. ${p.queries[0]} queries por página no equivalen a50 queries de hidratación individual ni a costo constante independiente de los chunks.

| Miembros | Retenidos | Cobertura | Crear+primera página ms | Bytes respuesta |
|---:|---:|---|---:|---:|
${perf.boundaries.map(x=>`| ${x.members} | ${x.available} | ${x.completeness} | ${x.createAndFirstPageMs.toFixed(2)} | ${x.clientPageBytes} |`).join('\n')}

mcp_state físico antes/después de cohortes: ${perf.stateRelationBytesBefore}/${perf.stateRelationBytesAfter}bytes (tablas/índices/TOAST incluidos por pg_total_relation_size). Base completa final ${resources.databaseBytes}bytes. Datos sintéticos generados dentro de PostgreSQL; no corpus descargado. Límites conservados:20k miembros,32 por usuario,128 por empresa,24h.20001 es parcial y no permite selección completa silenciosa. Son razonables para piloto acotado; medir distribución real antes de aumentarlos. No se relajaron permisos, revalidación ni consistencia.

Build completo Vite: ${(build.durationMs/1000).toFixed(2)}s, ${build.artifactFiles}archivos, ${build.totalBytes}bytes totales, ${build.javascriptBytes}bytes JS. La suma de todos los artefactos no es descarga inicial. entryStaticClosure del JSON excluye carga perezosa del shell y Home. Sin build histórico completo comparable: no afirmar mejora porcentual. Persisten avisos de chunks grandes y externalización node:path/fs en código de ayuda; no impidieron el build ni el recorrido probado, requieren seguimiento fuera del lote MI01. No se construyeron imágenes Docker ni instaladores.
`);
docs.set('29-MI01E-SECURITY.md',`# Seguridad y privacidad MI01-E

${common}Identidades y permisos proceden del ERP y GoTrue reales. La empresa activa se transmite por el mecanismo normal y el middleware valida membresía; un encabezado de otra empresa no concede acceso. Se prueban administrador de empresa sin privilegios de instancia, usuario sin IA que conserva consultas deterministas, restricción por área, resultados ajenos, revocación de rol/membresía y conversación eliminada. El historial se vuelve a autorizar; no expone filas sintéticas revocadas.

Claves de laboratorio aleatorias, cifrado AES-GCM con master key efímera; nunca se guardan secretos en evidencia. El simulador solo conserva provider/model/tool ids y booleano de coincidencia de credencial, sin Authorization, prompts ni claves. La configuración propia de empresa no toma prestada la clave de instancia. La nueva señal de frescura incorpora max(updated_at)+count de ai_credential, además de políticas/empresas; rotación, deshabilitación y borrado provocan nueva carga. Prueba nativa de rotación/borrado en segundo proceso y regresión dirigida.

No cambios en prisma/schema.prisma, migraciones, dependencias ni .env reales. No se publica ni se conecta a bases compartidas. DNS/proveedores comerciales bloqueados por el harness. La protección de egreso es instrumental del laboratorio; no se presenta como una nueva garantía de firewall del producto.

Gates: check:company-scope, check:uuid-policy, check:supabase-schema-ownership, check:deps, ESLint dirigido, check:privacy y check:secrets: consultar evidence/mi01e-gates.json para el estado ejecutado. No inferir una auditoría de todo el ERP a partir del lint dirigido. Sin pentest independiente ni credenciales reales/proveedor contratado. Persisten comprobaciones operativas de saldo, ZDR, catálogo y master-key backup previas al piloto. Circuit breaker por proceso; no es un estado distribuido transaccional.
`);
docs.set('30-MI01E-FINDINGS.md',`# Hallazgos MI01-E

${common}| ID/severidad | Reproducción | Corrección/estado |
|---|---|---|
| E-P1-01 | Crear consulta Home nativa devolvía HTTP201 con reply.home.kind=error; conversationId no definido al retener | a0817ac4f; variable enlazada al id de conversación; regresión nueva/existente y SQL nativo |
| E-P1-02 | Calentar API B, rotar clave en A, nueva operación B seguía con clave anterior | 3f77c81a0; incluir ai_credential en sello; prueba nativa y regresión |
| E-P1-03 | Cambiar A→B conservaba c de A tras remontar Home y mostraba conversación no disponible | 656c161ec; hint de empresa en URL y descarte antes de leer; enlaces antiguos compatibles,4 regresiones y cambio UI100→7 |
| E-P2-01 | Pestaña activa móvil fuera del strip | d6b85f107/a21f3f441; revelado local al cambiar selección/ancho/identidad; desplazamiento manual conservado |
| E-P2-02 | Resumen confuso y controles naranjas del panel | CSS limitado a administración IA y resumen con prioridad de perfil/proveedor/presupuesto; tokens compartidos intactos |
| E-P2-03 | Simulador no explicaba origen del pin | 240dc7d9b; mostrar CHAT_MIRAI_MODEL como origen sin filtrar valor arbitrario; segundo proceso con pin real |
| E-P2-04 | Capturas D08/D09 idénticas | Evidencia D preservada; nuevas capturas de antes/auto/OpenRouter/bloqueada/pin con decisión visible y hashes distintos |
| E-TEST-01 | Reset TCP de un bridge podía terminar harness antes del finally | 6ccfbb494; manejar reset; retiros verificados |
| E-TEST-02 | Medición inicial pg solo interceptaba promesas | Instrumentar callbacks y descartar ceros inconsistentes |
| E-TEST-03 | Interceptar runtime-config en el navegador no cubría peticiones del service worker; WebKit abría selector de servidor | Servir el archivo público real del despliegue local; HTML de producto sin cambios |

No hay P0 abierto observado en el alcance probado. Esto no afirma inexistencia en el ERP completo. Pendientes operativos: proveedor comercial y catálogo/saldo/políticas reales; servicio Realtime; dispositivos físicos/Safari; ensayo de actualización/rollback sobre un respaldo autorizado; artefactos API/web/worker inmutables construidos y escaneados. Estos son gates de piloto/producción, no se trasladan como funcionalidades MI02.

Mejoras fuera del alcance: chunking global del frontend, registro universal de herramientas MI02, semántica/alias/negaciones MI03 e inteligencia documental universal MI04. No reconstruir esas funciones dentro de la certificación E. Limpiezas C/D/M06 previamente bloqueadas siguen separadas: no se reintentaron ni se borraron recursos ajenos.

P2 de observación: en una corrida preliminar Firefox emitió dos errores Navigator LockManager al inicializar Supabase. En la matriz final se registran ${ff.pageErrors?.length??0} pageErrors; renovación automática real más allá del JWT original: ${JSON.stringify(ff.sessionRenewal)}. No declarar consola históricamente libre de errores ni atribuir una causa corregida sin prueba. Seguir esta intermitencia en los clientes del piloto; Realtime y Web Push sin configurar producen avisos esperados y no se acreditan como servicios certificados.
`);
docs.set('31-MI01-RELEASE-CANDIDATE.md',`# Candidato de liberación MI01

${common}SHA del candidato local de fuentes/harness: \`${head}\`. Base de sesión \`8a1e22cf7006529470293e4cc9fc73f6c9c7fb21\`; última corrección funcional \`656c161ec\`. Build frontend \`${build.sourceBlock}\`. Evidencia JSON y hashes permiten distinguir revisión de fuentes de un artefacto publicado. No hay tag/release/imagen de MI01-E publicado.

Commits propios funcionales:6ccfbb494,d6b85f107,a0817ac4f,a21f3f441,240dc7d9b,3f77c81a0,656c161ec. Los commits de harness/evidencia/documentación se consultan con \`git log --oneline -- scripts/mirai-mi01e docs/mirai-3\`. Commits ajenos simultáneos: e051624c2 (fixture accidental), c6aecfdec (constatación/restauración),564246017 y144bed5e4 (MCP). e051 eliminó del árbol las cuatro fuentes UI ya verificadas sin borrarlas del índice; a21 las restituyó en un commit hacia delante y c6 tiene su mismo árbol. El core.worktree accidental se retiró por la sesión MCP. No hubo reset/rewrite ni apropiación de archivos ajenos. Candidato MCP6cc separado: su certificación no acredita este candidato MirAI.

Alcance de actualización: API por retención/frescura; web por administración y cambio de empresa; worker porque importa ai-runtime.js para mantenimiento de gastos. El proceso worker completo y la conciliación con facturación comercial no se ejecutaron: validarlos antes de habilitar esos trabajos en el piloto. Sin migración nueva ni cambio de esquema/env obligatorio. La migración completa desde vacío pasó; actualizar una base existente concreta sigue gate operativo. Windows/Android acceden al servidor actualizado; no se generaron EXE/APK ni se verificó un binario nativo nuevo. El destino ya establecido sigue GitHub Releases Runly-MX/runly-erp, sin subir nada en esta fase.

Flujo real inspeccionado: infra/docker/release-selective.mjs admite plan/build/push/promote con ref exacto, selección api,web,worker y confirmación de SHA12 para publicación. build-push.mjs por defecto puede construir y publicar tags móviles: no ejecutarlo como simple revisión. Plan sin efectos:

\`\`\`sh
node infra/docker/release-selective.mjs --images=api,web,worker --ref=${head} --plan
\`\`\`

Futura construcción/publicación/promoción exige autorización expresa y presupuesto de almacenamiento; la fase E no la ejecuta. Registrar digests previos y nuevos antes de actualizar. En carpeta de instalación existente, los comandos reales son \`npm run runly:update:local\` o \`npm run runly:update:external\`; ambos refrescan instalador, pull, migración y recreación. Establecer RUNLY_INSTALLER_REF al SHA inmutable autorizado; no asumir que main remoto contiene este candidato local.

Rollback API/web/worker: preservar respaldo consistente y master keys; fijar las variables del compose a los digests previamente registrados (RUNLY_API_IMAGE/RUNLY_WEB_EXTERNAL_IMAGE/RUNLY_WORKER_IMAGE para externo o RUNLY_API_LOCAL_IMAGE/RUNLY_WEB_LOCAL_IMAGE/RUNLY_WORKER_LOCAL_IMAGE para local). Desde la instalación, \`npm run runly:external:quick\` evita pull/migrate o \`npm run runly:local:quick\` evita pull pero no garantiza omitir migración: revisar setup-local.mjs antes de ejecutarlo. No inventar una reversión SQL automática: no hay migración E que deshacer; si una versión global ajena migró datos, restaurar respaldo ensayado y evaluar compatibilidad. No ejecutar comandos de actualización/rollback contra ninguna instancia durante esta sesión.
`);
docs.set('32-MI01-PILOT-CHECKLIST.md',`# Checklist de piloto MI01

${common}Estado: **APTO CON CONDICIONES**; el piloto no se inició.

- [x] Login y autorización reales en laboratorio, UI/API/SQL nativos.
- [x] Presupuesto5/10USD concurrente; ResultSets y revalidación.
- [x] Ruta directa OpenRouter, recuperación autorizada y retención tras fallo.
- [x] Build completo y evidencia visual revisable; fuente identificada.
- [ ] Autorizar instancia y ventana de piloto, participantes y límites de gasto.
- [ ] Construir/analizar imágenes api/web/worker desde SHA inmutable; registrar digests y SBOM del candidato MirAI.
- [ ] Respaldo consistente de DB/Storage y master keys por separado; ensayo de restauración y rollback.
- [ ] Verificar proveedor contratado, clave, saldo, modelos, contexto, tools, streaming, precio y ZDR reales con datos sintéticos.
- [ ] Validar Realtime y conectividad de la infraestructura del piloto.
- [ ] Instalar actualización con flujo real; comprobar usuario administrador, operador, sin IA, áreas y empresa dual.
- [ ] Revisar dispositivos reales incluidos, accesibilidad asistida y Safari físico si se requiere.
- [ ] Medir latencia,429/timeout,costo e incertidumbre y límites ResultSet con carga prevista; definir responsable y umbral de suspensión.
- [ ] Observar no divulgación de datos entre empresas y revocación; canal de incidentes y rollback disponibles.
- [ ] Autorizar publicación/producción en una decisión posterior independiente.
- [ ] Resolver la limpieza manual del build/caché local bloqueada por la revisión automática; no reintentar por otra vía.

No elevar límites para ocultar fallos. No usar documentos privados para el primer smoke del proveedor. No interpretar un check local como autorización de despliegue.
`);
docs.set('33-MI01E-EXECUTIVE-REPORT.md',`# Informe ejecutivo MI01-E

${common}${verdict}

1. **MI01:** A–D integradas y corregidas en E; alcance de laboratorio cumplido con condiciones operativas.
2. **Subfases:** A admisión/contabilidad; B rutas/recuperación; C ResultSets; D administración; E integración real y kit. Ninguna equivale a certificación de producción.
3. **SHA:** \`${head}\` fuentes/harness; corrección funcional656c161ec; build frontend${build.sourceBlock}. Ver31 para equivalencia de fuentes.
4. **Commits propios:** siete bloques funcionales detallados en31; tests/evidencia y documentos en historial propio por ruta.
5. **Cambios ajenos:** trabajo MCP e incidente fixture documentados, preservados, sin push/PR.
6. **Arquitectura:** UI→SDK→Hono/RBAC→política/runtime→router→HTTP; consultas/herramientas→servicios SQL→ResultSet retenido→revalidación al leer. GoTrue autentica; presupuestos SQL reservan antes del pago.
7. **Recorridos:** ${integration.passed.length} comprobaciones de producto; lista íntegra en27 y JSON; consulta originada en Home y conservación de resultados son parte del recorrido real.
8. **Proveedores:** simuladores Groq/OpenRouter HTTP local; no costos comerciales.19 escenarios de transporte; no confundirlos con proveedores contratados.
9. **Autenticación/permisos:** ocho identidades, roles reales, dos empresas, restricción de área, rechazo de acceso ajeno y revocación. Ver29.
10. **Configuración:** perfiles guardados, vista previa, recarga,409 sin perder borrador, instancia/empresa y diagnóstico visible; cambios multiproceso y claves comprobados.
11. **Presupuestos:**5/10USD, dos clientes Prisma, cuotas/propio, microUSD, cierre idempotente e incertidumbre;9 checks SQL en total con ResultSets incluidos.
12. **ResultSets:**32/usuario,128/empresa,20k/conjunto,24h conservados.20001 parcial; selección total bloqueada; revisión/borrado invalidan. No son almacenamiento documental universal.
13. **Seguridad:** cifrado, reautorización, egress instrumental local, no secretos en evidencia; gates en29/JSON. Sin pentest global.
14. **Rendimiento:** 10 000 miembros, página de 50: p50 ${p.p50Ms.toFixed(2)} ms y p95 ${p.p95Ms.toFixed(2)} ms; ${Math.min(...p.queries)}–${Math.max(...p.queries)} consultas; build ${(build.durationMs/1000).toFixed(2)} s. Desglose y límites en 28.
15. **Navegadores/móvil:** motores de escritorio disponibles y matriz real en browsers JSON. WebKit no acredita iPhone/Safari físico. No se inventan dispositivos certificados.
16. **Evidencia:**${visual.items.length}capturas reales,${visual.items.length-visual.duplicates.length}imágenes distintas,${visual.duplicates.length}par idéntico explicado en manifest (misma página antes/después de recargar),0duplicados inesperados. Galería HTML y ZIP fuera de Git. Capturas D históricas no reescritas; decisiones auto/OpenRouter/bloqueo/pin son distintas.
17. **Corregidos:** Home conversationId, frescura de claves, conversación al cambiar de empresa, navegación móvil, jerarquía/cromática local, pin visible y evidencia de decisiones distintas.
18. **Pendientes:** proveedor real, Realtime, dispositivos, actualización/rollback operacional e imágenes del candidato; avisos globales de chunks. No P0 observado en alcance probado.
19. **Pruebas:**${tests.pass}/${tests.tests}TAP,${tests.skipped}omitidas,${db.passed.length}SQL y${integration.passed.length}producto. Sin sumar duplicadamente regresiones dirigidas previas.
20. **Compatibilidad:**sin nueva migración/dependencia/env obligatorio; actualización API/web/worker por flujo existente. No instalador nuevo ni ensayo de rollback sobre producción.
21. **Recursos:**tres imágenes cacheadas reutilizadas,${resources.newImages}construidas; red y volumen temporales, retirada verificada=${resources.cleanupVerified}. Tamaños y almacenamiento al cierre en34/registro de gates; no se atribuye liberación del VHDX a Windows.
22. **Liberación:**piloto controlado tras checklist32; ninguna publicación/despliegue ni autorización implícita.
23. **MI02:**puede planificarse con contratos actuales, pero no empezó; mantener gates operativos y coordinar registro MCP.

Respuestas expresas:

- **¿Termina una consulta sencilla?** Sí: Home real contó100 switches autorizados y no hizo inferencia.
- **¿OpenRouter sin pasar por Groq?** Sí: perfil Avanzado y diagnóstico directo; probado por primera llamada HTTP.
- **¿Recuperación de contexto autorizada?** Sí:400confirmado Groq→OpenRouter después de la herramienta, sin repetirla.
- **¿Resultados si falla generación?** Sí: SQL retenido y tarjeta recuperable; la respuesta narrativa fallida no elimina el resultado.
- **¿Recuperación tras recarga?** Sí: conversación/ResultSet persistidos, página y selección estable.
- **¿Permisos al cambiar empresa?** Sí en API nativa y alcance de prueba documentado; no confiar en el encabezado sin membresía. Ver matriz de navegador para cambio UI.
- **¿Administrador configura/diagnostica desde UI?** Sí: vista previa/aplicar/SQL/recarga, simulador sin cargo y operación recuperada inspeccionada.
- **¿Presupuesto bajo concurrencia?** Sí en PostgreSQL real con dos clientes; las reservas admitidas no excedieron5/10USD. No se promete precio de proveedor no observado.
- **¿Límites razonables?** Sí para piloto acotado; métricas20k/20001 y bloqueo de parcial sustentan mantenerlos. Requieren seguimiento con carga real.
- **¿Razón técnica para no pilotear?** No se observó un P0 de MI01 que impida un piloto preparado. No iniciar hasta cerrar infraestructura/credenciales/respaldo/dispositivos del checklist.
- **¿Problemas originales pendientes MI02–MI04?** MI02 registro compartido de capacidades Home/MirAI/MCP; MI03 entidades, alias, negación, filtros y continuaciones; MI04 extracción/documento neutral y trazabilidad, incluidas tablas/series. MI01 no certifica comprensión universal, lectura de toda documentación ni conciliación documental completa.

Veredictos independientes: **MI01 COMPLETA** (alcance A–E de laboratorio); **CERTIFICACIÓN INTEGRADA APROBADA CON CONDICIONES**; **PILOTO APTO CON CONDICIONES**; **PRODUCCIÓN PENDIENTE DE VALIDACIÓN Y AUTORIZACIÓN**; **MI02 APTO CON CONDICIONES**.
`);
const polish=text=>text.split(/(```[\s\S]*?```|`[^`]*`)/g).map((part,i)=>i%2?part:part
  .replace(/,(?=\S)/g,', ')
  .replace(/:\*\*(?=\S)/g,':** ')
  .replace(/(\d)(?=USD\b|bytes\b|archivos\b|capturas\b|imágenes\b|par\b|duplicados\b|queries\b|TAP\b|SQL\b|producto\b|omitidas\b|filas\b|ms\b)/g,'$1 ')
  .replace('Página50 sobre10000','Página de 50 filas sobre 10 000')
  .replace(/\ben(?=\d{2}\b)/g,'en ')
  .replace('corrección funcional656c161ec','corrección funcional 656c161ec')
  .replace('frontend656c161ec','frontend 656c161ec')
  .replace('contó100','contó 100')
  .replace('comerciales.19','comerciales. 19')
  .replace('conservados:20k','conservados: 20k')
  .replace('24h.20001','24 h. 20001')
  .replace('a50 queries','a 50 consultas')
).join('');
for(const [name,text]of docs){
  const administrative=['26-MI01E-CERTIFICATION.md','33-MI01E-EXECUTIVE-REPORT.md'].includes(name)?`\n\nCierre administrativo: **pendiente de limpieza manual**. La revisión automática rechazó retirar build/caché propios con «${cleanup.reason}»; quedan ${cleanup.retainedRegenerableLogicalBytes} bytes lógicos regenerables, sin reintentos. Servicios, contenedores, red y volumen del laboratorio ya fueron retirados. Ver [recursos y almacenamiento](34-MI01E-RESOURCES.md). Este pendiente se distingue del veredicto técnico de MI01.\n`:'';
  await writeFile(`docs/mirai-3/${name}`,polish(text)+administrative);
}
console.log(`wrote${docs.size} MI01-E reports for${head}`);
