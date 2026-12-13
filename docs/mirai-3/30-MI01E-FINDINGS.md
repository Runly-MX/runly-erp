# Hallazgos MI01-E

Fecha: 2026-12-13 (México). Laboratorios sintéticos locales y secuenciales: producto/SQL/rendimiento y matriz de navegadores, con la misma fuente funcional y build de producción. Sin tráfico a proveedores comerciales, publicación ni despliegue. Los resultados acreditan este candidato en esos laboratorios, no certificación de producción.

| ID/severidad | Reproducción | Corrección/estado |
|---|---|---|
| E-P1-01 | Crear consulta Home nativa devolvía HTTP201 con reply.home.kind=error; conversationId no definido al retener | a0817ac4f; variable enlazada al id de conversación; regresión nueva/existente y SQL nativo |
| E-P1-02 | Calentar API B, rotar clave en A, nueva operación B seguía con clave anterior | 3f77c81a0; incluir ai_credential en sello; prueba nativa y regresión |
| E-P1-03 | Cambiar A→B conservaba c de A tras remontar Home y mostraba conversación no disponible | 656c161ec; hint de empresa en URL y descarte antes de leer; enlaces antiguos compatibles, 4 regresiones y cambio UI100→7 |
| E-P2-01 | Pestaña activa móvil fuera del strip | d6b85f107/a21f3f441; revelado local al cambiar selección/ancho/identidad; desplazamiento manual conservado |
| E-P2-02 | Resumen confuso y controles naranjas del panel | CSS limitado a administración IA y resumen con prioridad de perfil/proveedor/presupuesto; tokens compartidos intactos |
| E-P2-03 | Simulador no explicaba origen del pin | 240dc7d9b; mostrar CHAT_MIRAI_MODEL como origen sin filtrar valor arbitrario; segundo proceso con pin real |
| E-P2-04 | Capturas D08/D09 idénticas | Evidencia D preservada; nuevas capturas de antes/auto/OpenRouter/bloqueada/pin con decisión visible y hashes distintos |
| E-TEST-01 | Reset TCP de un bridge podía terminar harness antes del finally | 6ccfbb494; manejar reset; retiros verificados |
| E-TEST-02 | Medición inicial pg solo interceptaba promesas | Instrumentar callbacks y descartar ceros inconsistentes |
| E-TEST-03 | Interceptar runtime-config en el navegador no cubría peticiones del service worker; WebKit abría selector de servidor | Servir el archivo público real del despliegue local; HTML de producto sin cambios |

No hay P0 abierto observado en el alcance probado. Esto no afirma inexistencia en el ERP completo. Pendientes operativos: proveedor comercial y catálogo/saldo/políticas reales; servicio Realtime; dispositivos físicos/Safari; ensayo de actualización/rollback sobre un respaldo autorizado; artefactos API/web/worker inmutables construidos y escaneados. Estos son gates de piloto/producción, no se trasladan como funcionalidades MI02.

Mejoras fuera del alcance: chunking global del frontend, registro universal de herramientas MI02, semántica/alias/negaciones MI03 e inteligencia documental universal MI04. No reconstruir esas funciones dentro de la certificación E. Limpiezas C/D/M06 previamente bloqueadas siguen separadas: no se reintentaron ni se borraron recursos ajenos.

P2 de observación: en una corrida preliminar Firefox emitió dos errores Navigator LockManager al inicializar Supabase. En la matriz final se registran 2 pageErrors; renovación automática real más allá del JWT original: {"status":200, "renewed":true}. No declarar consola históricamente libre de errores ni atribuir una causa corregida sin prueba. Seguir esta intermitencia en los clientes del piloto; Realtime y Web Push sin configurar producen avisos esperados y no se acreditan como servicios certificados.
