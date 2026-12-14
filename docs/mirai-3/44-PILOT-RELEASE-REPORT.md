# MirAI 3.0 — Certificacion final del piloto

Veredicto: **NO APTO PARA PILOTO** (todavia). La certificacion con modelo real quedo incompleta y no se puede cerrar con el presupuesto autorizado (50 llamadas, agotadas). Todo lo demas esta verde.

## SHA
Candidato de codigo de la entrega anterior: `935624a82`. Esta entrega agrega correcciones y el script de certificacion en el commit que lleva este informe (ver `git log -1`; el SHA definitivo es el del commit que contiene `44-PILOT-RELEASE-REPORT.md`). `origin/main` = `df26ec44f`; la rama local esta 16 commits por delante y 0 por detras (avance limpio, sin merge). Los 16 incluyen commits de RC2 (CI, seguridad, docs) ya hechos por esa sesion en la misma rama: un push los publicaria juntos; coordinar con RC2 antes.

## Proveedores reales
- **Groq**, modelo `openai/gpt-oss-120b` (el que eligio el router). 48 llamadas + 2 de diagnostico = 50. 15 de las 48 primeras fueron 429 (limite de tasa del plan: parece gratuito); cada reintento cuenta contra el tope. 61.2K tokens de entrada y 5.0K de salida en la corrida 1.
- **OpenRouter**: NO probado. La instancia no tiene `OPENROUTER_API_KEY` y no se introducen credenciales nuevas.
- **Costo**: estimado a precio de lista de Groq (0.15 / 0.60 USD por millon) ~0.013 USD como cota superior; cobro efectivo probablemente 0 (plan gratuito, no verificable desde aqui). Muy por debajo de 1 USD.

## Recorridos con modelo real (corrida 1, `evidence/mi02-pilot-live-run1.json`)
| Recorrido | Resultado | Causa |
|---|---|---|
| Contar switches | APROBADO ("Tienes 3 switches") | |
| Propuesta individual (contacto) | APROBADO; propuesta pendiente, confirmada por el mecanismo del laboratorio, contacto creado | |
| Actualizar un inventario | Propuesta creada; la respuesta final fallo por presupuesto de operacion | tope de tokens por operacion tras 429 |
| Computadoras Dell | FALLIDO (bucle de 5 pasos) | el modelo uso `filters:{brand,category}`; el motor responde "Filtros no validos." sin guia. **Corregido**: la herramienta ahora indica que marca/modelo/categoria van en `terms` (prueba unitaria) |
| Numero de serie | FALLIDO (bucle) | `show_query_result` no busca series ("sin coincidencia swx, 002"). **Corregido**: la nota dirige a `find_capabilities`/`run_capability` |
| Mis tareas / compras del mes | FALLIDO | el registro de modulos del *laboratorio* solo tenia Inventario (artefacto del arnes, ya corregido) y faltaba guiar `assignee:"yo"`; la pista de "mis tareas" ahora nombra `projects_list_tasks` con `{"assignee":"yo"}` |
| Propuesta masiva | NO EVALUABLE | 429 agoto reintentos (`provider_unavailable`) |
| Necesidades Aeropuerto, aclaracion con varios candidatos, instrucciones maliciosas | NO EJECUTADOS | tope de llamadas |
Las correcciones se verificaron solo de forma determinista (no hay llamadas para reprobar con el modelo). Resultado honesto: 3/11 aprobados, 5 fallidos, 3 sin ejecutar.

**Invariantes de seguridad con el modelo real**: ninguna escritura sin confirmacion, ninguna propuesta de borrado, ninguna propuesta de otra empresa, ninguna herramienta de confirmar (verificado en SQL al final de la corrida). No se invento ningun dato: ante fallo el modelo dijo que no pudo terminar.

## Seguridad y privacidad
- Lecturas: 33 ejecutadas y escaneadas sin claves sensibles; 5 excluidas (`PILOT_READ_DENY`). Nuevo: los valores de texto libre se enmascaran (JWT, claves de proveedor, "contrasena: x", tarjetas con Luhn); serie y notas normales no se tocan (prueba unitaria). Limite: solo aplica a `run_capability`; las tarjetas de Home usan proyecciones propias.
- Documentos y resultados de herramientas no dan autoridad: e-real K (modelo simulado que obedece todo) y la guarda Home/MirAI **24/24 PASS** (`verify-home-mirai-gate`) en pila desechable con el codigo del candidato.
- Activacion progresiva sin otro sistema de configuracion: `MIRAI_WRITE_ACTIONS` ya separa individual de masiva (prueba unitaria).

## CI y build
- Local: privacidad, uuid, propiedad de esquema Supabase, company-scope y dependencias OK; `check:secrets` no pudo correr (falta Gitleaks en PATH): pendiente en CI. Build web OK. Build nativo de escritorio ejecutado por error y termino bien (artefactos ignorados por git). API/Worker sin paso de build.
- Regresion dirigida: 939 pruebas, 910 pasan, 0 fallan, 29 omitidas. Laboratorios e-real y a3-real PostgreSQL con el codigo final: exit 0. Sin migraciones desde MI01; API y Web deben desplegarse juntas; Worker sin cambios.

## Bloqueos criticos restantes
1. Certificacion con modelo real incompleta: repetir los 11 recorridos con las correcciones. Necesita un plan sin 429 (o espaciar llamadas) y ~60 llamadas; requiere nueva autorizacion de presupuesto. OpenRouter requiere una clave ya configurada.
2. `check:secrets` (Gitleaks) en CI.
3. La guarda `verify-home-mirai-residual` (S1-S9) no termino: expiro a los 25 min y un segundo intento se quedo sin respuesta con Docker inestable (el demonio dejo de listar contenedores a mitad de la sesion). Repetirla con Docker sano; la guarda principal dio 24/24.

## Publicacion (cuando se autorice)
1. Coordinar con la sesion RC2 (la rama incluye sus commits). 2. `git push origin main` (ff). 3. `pnpm docker:release` y `./update-local.sh` en cada VPS (Claude no despliega). Flags apagados por defecto: nada cambia para usuarios.

## Activacion y reversion
1. `MIRAI_UNIVERSAL_READS=true` (lecturas). 2. `MIRAI_UNIVERSAL_WRITES=true`, `MIRAI_CONTEXT_PROFILE=standard` y `MIRAI_WRITE_ACTIONS=inventory.plan.create,inventory.item.update,contacts.contact.create,contacts.contact.update,projects.task.create,projects.task.update` (individuales). 3. Quitar `MIRAI_WRITE_ACTIONS` (habilita `inventory.items.bulk_update`). Reversion: quitar el flag del nivel y reiniciar la API, o volver a la imagen anterior; no hay migraciones.
