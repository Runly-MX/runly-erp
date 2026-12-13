# MI01-D — Matriz de verificación y límites

Fecha: 2026-12-13. Veredicto: **APTO PARA MI01-E CON CONDICIONES**. [Informe](24-MI01D-REPORT.md), [especificación](22-MI01D-SPEC.md), [configuración](23-MI01D-CONFIGURATION.md).

## Evidencias y reproducción

| Evidencia | Alcance |
|---|---|
| [verification](evidence/mi01d-verification.json) |514/514,59 archivos,29 nuevas D,54 fuentes estables; sin DB compartida ni proveedores reales |
| [integration](evidence/mi01d-integration.json) |27 checkpoints; Chromium/Hono/SDK/Prisma/PostgreSQL/JWT reales; login/resolver de roles sintéticos;10k runs |
| [draft](evidence/mi01d-draft.json) |3 comprobaciones Chromium/SDK/Hono; DB/auth en memoria: refetch conserva borrador,409 no lo pierde, descarte carga versión actual |
| [config-map](evidence/mi01d-config-map.json) |68 propiedades/plantillas y23 nombres de env, valores secretos nunca leídos |
| [profile](evidence/mi01d-profile.json) |450 planes sintéticos, tamaños de módulos transpílados y JSON; no benchmark productivo |
| [screenshots](evidence/mi01d-screenshots.json) |11 capturas reales del viewport, rutas relativas/hashes; originales locales fuera de Git |

Comandos: `node scripts/mirai-mi01d/verify.mjs --write`; `config-map.mjs --write`; `profile.mjs --write`. Integración exige reserva coordinada y transporte local explícito: `integration.mjs`, después `gallery.mjs`. No repetir laboratorio solo para reconstruir evidencia ya válida; no reescribir A/B/C.

## A–H: cobertura

| Grupo | Comprobado | Fuerza / límite |
|---|---|---|
| A · Instancia/empresa/usuario/no autenticado | Rutas efectivas/actividad deniegan401/403; empresa no alcanza instancia ni otra empresa; identidad y rol SQL revocados deniegan JWT previamente válido | Unit/Hono y JWT de producción con resolver SQL sintético; no RBAC completo de una instancia |
| A · Herencia/gobernanza | Empresa custom no relaja documents:local; propuesta no acepta companyId; herencia y defaults anidados cargan | Unit/Hono y pantalla heredada real; no sondeo de políticas reales |
| B · Perfiles | Economy/balanced/advanced/custom comparan selección con transporte del router real bajo los mismos inputs | Fetch y frontera financiera simulados; no calidad lingüística ni latencia de proveedor |
| B · Modelos/capacidades | Tipo de tarea/proveedor incompatible y modelo fuera de whitelist rechazan nueva escritura; desconocido queda unknown; legacy se admite solo bajo reglas A/B | Validación/admisión dirigidas; lectura histórica no se invalida por regla nueva de editor |
| B · Pin/fallback/contexto | Pin env visible, no lo elimina advanced; task pin y fallback false acotan; adaptativo opt-in y reduced explícito estricto | Unit + diagnóstico de pin en Chromium; cambios de infraestructura no ejecutados |
| B · Guardado/concurrencia | Preview no escribe; revisión obsoleta409; dos saves simultáneos aceptan uno; empresa detecta cambios de modo/cuota; guardar5, descartar10 y navegar confirma pérdida | PostgreSQL/Prisma/Hono/UI reales; clientes antiguos sin revisión mantienen compatibilidad sin detección optimista |
| C · Configurado ≠ operativo | Credenciales presentes no certifican operación; variante Vercel desactivada al usar OpenRouter; circuito Groq abierto queda temporalmente indisponible | Estado sintético de runtime, ningún proveedor remoto comprobado |
| C ·429/503/créditos/local | Casos A/B de rate/unavailable/credits, gateway alternativo, políticas locales, salida/contexto y capacidades | Regresión con proveedores simulados; no prueba de cuenta comercial |
| D · Dinero | Presupuesto5/10 válido, negativo inválido; ledger SQL distingue comprometido750100 micro, reserva250000, incierto500000 y pendiente125; cuota sin consumo es0 conocido | Dinero sintético real en SQL, no compras ni cargos externos |
| D · Desconocido/fracciones/periodo | Costo financiero ausente no se convierte en0; fragmento0.000001/0.000002 preservado; cambio de año difiere según zona horaria | Unit/Intl + ledger; concurrencia financiera entre procesos completa queda para E |
| E · Sin efectos | Simulación no cambia settings, circuitos, reservas, escrituras o contador de red; propuesta validada no se guarda; API no acepta otro tenant | Unit y HTTP real; argumentos manuales, sin clasificador semántico |
| E · Plan real | planRoute/requestRequirements/evaluateCandidate-evaluateAdmission/contextPolicy/recoveryDecision compartidos | No selector frontend ni copia de algoritmo; simulación no promete operación remota |
| F · Resultado/generación | Consulta completada + generación interrumpida, parcial/unknown, campos históricos null y recuperación anterior conservada por fallbackFrom | Proyección cerrada y detalle real de fixture SQL; no lectura administrativa de ResultSet empresarial |
| F · Estado de referencias | Servicio C mantiene expiración/invalidez/revisión/revocación/retención; la vista D informa estado al finalizar y no inventa vigencia actual | Regresión C; lifecycle completo usuario/UI/DB y eventos administrativos faltantes permanecen en E |
| G · Escritorio/claro/oscuro | Pantalla real y11 capturas con CSS compartido; panel lateral, campos/tabla y navegación existentes | Capturas de viewport, no composición de una página ni imágenes generadas |
| G · Móvil/tablet |320/375/390/768px oscuro sin overflow de página; Proveedores/Modelos/Presupuesto/Actividad/Diagnóstico a375px; tablas en tarjetas | Comprobación dirigida; no certificación de todos los controles/estados combinados |
| G · Teclado/borrador | Escape cierra Sheet; descarte explícito al cambiar sección; labels/inputs de Runly; advertencia al recargar/enlaces | Recorrido dirigido y código; revisión completa de focus/lectores/back-navigation queda para E |
| G · Carga/vacío/error | Skeleton/ErrorState/EmptyState, caché por identidad/empresa, request abort de lista y sin polling | Rutas negativas y componentes reales; no se atribuyen capturas independientes de cada error/vacío |
| H · Regresión | A/B/C, Home, Chat, streaming, presupuesto/credenciales, SDK y helpers incluidos en514 | Suite dirigida, no toda la suite ERP ni pruebas no modificadas de stress PDF |

## Privacidad y proyección

Unit verifica que un payload privado en context/argumentos no aparece en actividad. La vista no entrega conversación, actor, texto, documentos, tool_calls, query de negocio, handles, conteos de conjuntos ni entorno/targets completos. Tareas/pins/capacidades/modelos admitidos se derivan del servidor; un modelo heredado no catalogado no expone su literal de env. Credenciales del laboratorio son sintéticas y no viajan en evidencia, URLs o almacenamiento del navegador.

La identidad de empresa se resuelve en middleware; un path de operación ajena devuelve404. La prueba de roles SQL demuestra el cableado de las rutas con autorización renovada, sin sustituir la certificación del resolvedor de membresía/roles ni de Supabase Auth real. La telemetría es best-effort y no autoriza efectos empresariales.

## Correcciones verificadas y procedencia

Las primeras ejecuciones detectaron el void del lock y defaults avanzados incompletos. Se corrigieron y reprodujeron con Prisma/PostgreSQL. El arnés necesitó resolución de dependencias, selección del control Runly correcto, esperar la transición de Sheet y cargar runtime.css. Se mantuvieron fuentes y evidencia final compacta; no se conservaron corpus/builds por iteración.

Bloque SQL/UI final: `dc57d462e`. Validación administrativa de whitelist, advertencia de guardado restringido y variante gateway en la proyección técnica tienen verificación dirigida/regresión posterior; no alteran los locks ni esquema SQL. Regresión posterior cubre fallback inexistente, aislamiento de circuitos/credenciales custom y disponible desconocido sin cuota. La conservación del borrador ante refetch y409 se comprueba además en Chromium con DB/auth en memoria, separada de los27 checkpoints SQL. El tamaño de página registrado corresponde al bloque integrado indicado, no a una certificación de cualquier proyección futura.

## Gates que permanecen para MI01-E

Login GoTrue/RBAC/tenant real, ejecución conjunta ERP completo + Home/Chat/streaming, despliegue/versiones de clientes, advertencias bajo pins, frescura entre procesos, concurrencia económica completa, lifecycle/quota ResultSets10k, build/chunks y latencia productivos, accesibilidad exhaustiva y errores/vacíos móviles. Créditos/saldos/capacidades de proveedores reales no se verifican sin autorización posterior.

No hay migración nueva ni roll-forward de datos reales. La limpieza de la caché Vite D fue rechazada por revisión automática, motivo «blocked by policy»; permanece pendiente y no se intentó un mecanismo alternativo. No hay laboratorios activos propios. **APTO PARA MI01-E CON CONDICIONES.**
