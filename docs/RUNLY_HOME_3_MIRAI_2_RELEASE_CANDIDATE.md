# Runly Home 3.0 y MirAI 2.0 — Release Candidate

Estado: **Release Candidate validada localmente** (2026-12-07). Este documento cierra la validación final.

Lo que no se hizo:
- No hubo push, ni publicación de paquetes o imágenes, ni promoción de `latest`, ni despliegue.
- No se tocó ningún VPS ni se aplicaron migraciones a bases compartidas.
- No hubo ninguna llamada de pago.

Todas las pruebas corrieron en stacks desechables propios, con datos sintéticos. No se usaron contenedores ni bases de otras sesiones.

Documentos por bloque, que siguen vigentes como detalle:
- `docs/RUNLY_HOME_3_CONVERSATIONAL_C0.md` (§17 A, §18 B, §19 C).
- `docs/RUNLY_MIRAI_2_BLOCK_D.md`.
- `docs/RUNLY_MIRAI_2_BLOCK_E.md`.

## 1. Dictamen

**APTA para publicación coordinada, con condiciones.** Ningún defecto bloqueante abierto.

Condiciones:
1. Respaldo de la base antes de migrar, porque dos migraciones son irreversibles (§7).
2. Publicar API, Web y Worker juntos, con las migraciones aplicadas antes de arrancar la API nueva (§10).
3. La primera prueba real con OpenRouter solo se hace con autorización expresa y siguiendo la §9. Hasta entonces, el Gateway queda **IMPLEMENTADO y VERIFICADO con simulador**, no verificado con el proveedor real.
4. Las pruebas físicas de la §12 siguen pendientes; no bloquean la publicación.

Defectos encontrados y corregidos durante la validación (solo defectos concretos, sin funciones nuevas):

| Commit | Defecto | Cómo se detectó |
|---|---|---|
| `6ea55a5f8` | La conversación dejaba de seguir el final cuando el contenido encogía y volvía a crecer (el navegador recortaba el scroll y se interpretaba como lectura hacia arriba). El panel de MirAI no usaba `useStickToBottom`. | `rc-ux.mjs` a 768×1024 y 320×640 |
| `45b812fc7` | El widget de Menciones abría `?conversation=`, que en el teléfono se ignora. El botón «Opciones» del chat no tenía nombre accesible. | `rc-ux.mjs` P1/C1 |
| `e1d10a5a9` | Con ZDR, OpenRouter podía elegir un endpoint más caro que el precio usado en la reserva (los endpoints ZDR de `deepseek-v4-flash` van de 0.05/0.14 a 0.32/0.97 USD/M). Ahora cada solicitud lleva `max_price` con el precio del catálogo. | Revisión de precios en vivo para la §9 |
| `dee5f6a0b` | Un Excel/CSV adjunto solo caducaba al recargar; una pestaña abierta lo conservaba en memoria e IndexedDB más de 45 minutos. Ahora se barre cada minuto. | `rc-documents.mjs` D6 |

## 2. Alcance y commits

Línea base publicada: **Home 2.2 = `516012a2d`** (imágenes `-516012a2d89a`).

| Bloque | Commits principales | Contenido |
|---|---|---|
| A Fundación | `52313c1ef` (auditoría C0), `4e8aac326`, `f4cec0188`, `7974f0e34`, `3f444e862` (cierre) | Conversaciones del Inicio (`chat_conversations` tipo `mirai`, `surface='home'`), contrato `metadata.home`, `client_key` idempotente, memoria, tarjetas v2 que guardan el plan |
| B Experiencia | `17b51bb39`, `b54e70337`, `8bde2b7b8`, `c9359c262`, `bab3e8b20`, `3bde67757`, `f88f9103e` (cierre) | `?c=<id>`, historial, resultados históricos solo bajo demanda, exportaciones explícitas, OCR recuperable tras recargar |
| C Memoria de MirAI | `218082d24`, `d2b1b77ad`, `c5aadc0cc`, `110f6e25e`, `87ea9831e`, `0cbd4a58e`, `f81bd9d1f` (cierre) | Memoria v2, Context Builder, turnos @MirAI dentro del Inicio, telemetría, borrado/restauración/purga a 30 días, Excel/CSV en IndexedDB |
| D Gateway | `c9fb62d3e`, `f74b9698d`, `d058f517a`, `db61929a5`, `9947d77e5`, `57694a99c`, `bf12c7e39` (cierre) | OpenRouter y Vercel, catálogo curado, perfiles de ruta, presupuesto mensual, claves cifradas, «MirAI e IA» |
| E Live y multimodal | `a279b8342`, `4b90c78c0` E0, `8f0448c85` E1, `19217b8d4` E2, `d306709fd` E3, `16fa5f7d7` E4, `b9a05dc40` E5, `43b05bace` (cierre) | Diseño y búsqueda, streaming, visión, reuniones, informes, una operación por solicitud |
| RC | `6ea55a5f8`, `45b812fc7`, `e1d10a5a9`, `dee5f6a0b`, este documento | Correcciones de la §1 |

## 3. Arquitectura en una página

- **Inicio conversacional.** `/home/conversations/*` sobre `chat_conversations` con `surface='home'`. Nunca aparecen en la bandeja de Chat.
  - Cada turno guarda la *receta* (plan de consulta, búsqueda, referencia de archivo), nunca filas ni conteos.
  - Al reabrir, nada se vuelve a descargar hasta «Ver con cifras actuales», que consulta con los permisos de ese momento.
- **Consultas deterministas.** `POST /home/query` y `GET /search` + `GET /content/search`, sin IA. La búsqueda une registros, inventario, nombres de archivo, metadatos y texto OCR.
- **MirAI.**
  - Un clasificador por turno elige entre chat, general y live.
  - El Context Builder arma el contexto según perfil (reducido: 12 000 tokens por operación).
  - Herramientas por módulo, todas con revalidación de permisos: `show_query_result`, `read_home_document`, `look_at_image`, `calls_*`.
  - Streaming SSE solo en el Inicio.
- **IA multiproveedor.** `ai-route-plan.js` ordena los destinos por perfil.
  - En económico y equilibrado: local, luego Groq, luego Gateway. Groq responde primero cuando está disponible.
  - El Gateway (OpenRouter o Vercel) es opcional.
  - Cada solicitud reserva **una** operación en `ai_spend` (`reserved`). Se liquida al terminar (`settled`) o se libera; si se interrumpe queda `uncertain`.
  - El worker concilia cada 10 minutos con la consulta de generación (hasta 3 intentos).
- **Archivos adjuntos.**
  - Excel, CSV, PDF y Word se leen en la API de la instancia solo al pulsar «Procesar».
  - Las fotos y PDF escaneados pasan por el OCR temporal de Content Intelligence.
  - Los originales de Excel y CSV quedan en IndexedDB de la pestaña durante 45 minutos, ligados a la sesión de trabajo y a la persona.

## 4. Estado por capacidad

Leyenda:
- IMPLEMENTADA: código en `main`.
- VERIFICADA: prueba automatizada o de navegador en esta RC.
- PENDIENTE: falta una prueba física o real.
- BLOQUEADA: no puede hacerse sin una decisión o recurso externo.

Lo verificado solo con simulador se marca como tal.

| Capacidad | Estado | Evidencia |
|---|---|---|
| Conversaciones del Inicio (crear, historial, borrar, restaurar, purga) | VERIFICADA | Bloques A–C (26/26, 19/19); `rc-ux.mjs` 5/5 |
| Encabezado fijo, un solo scroller, seguir el final, no mover al lector | VERIFICADA | `rc-ux.mjs` 5/5 en 8 tamaños, claro y oscuro (§5) |
| Búsqueda en Inicio: registros, inventario, nombres, OCR | VERIFICADA | `rc-ocr-search.mjs` 8/8 con worker real |
| OCR temporal real (JPG, PNG, WebP, HEIC, PDF digital, escaneado, mixto) | VERIFICADA | `verify-home-ocr-real.mjs` 32/32 |
| Excel/CSV: selector, arrastrar, portapapeles, celdas de Excel, recarga, caducidad, logout, otra persona, otra empresa | VERIFICADA | `rc-documents.mjs` 7/7 |
| Consultas, indicador y gráfica sin IA | VERIFICADA | `rc-reports.mjs` P1-P2 |
| Análisis de MirAI con tarjeta de Runly y «Descargar informe» | VERIFICADA con simulador | `rc-reports.mjs` P3-P6 6/6; E4 5/5 |
| Reuniones: transcripción, minuta, dicho vs sugerido, confirmación, errores | VERIFICADA con simulador | `rc-meetings.mjs` 5/5 |
| Streaming, etapas, «Detener», cobro incierto al cancelar | VERIFICADA con simulador | E1 5/5 |
| Visión (`look_at_image`) | VERIFICADA con simulador | E2 5/5; fotos reales en teléfono: PENDIENTE |
| Una operación de presupuesto por solicitud (Inicio, directo, mención, panel; visión dentro del turno; reuniones por documento) | VERIFICADA con simulador | E5 4/4; `rc-reports.mjs` P3; E3 |
| Ninguna operación convencional consume créditos | VERIFICADA | `rc-reports.mjs` P1-P2 y P5, `rc-ocr-search.mjs`, OCR real (sin proveedor generativo en logs) |
| Gateway OpenRouter: autenticación, catálogo, texto, streaming, uso, costo, reserva, conciliación | VERIFICADA con simulador | `openrouter-first-call.mjs` 8/8 (simulado) |
| Gateway OpenRouter con proveedor real | BLOQUEADA | Requiere la autorización del propietario y su clave (§9) |
| Gateway Vercel | IMPLEMENTADA; VERIFICADA con simulador en el Bloque D (21/21) | Alternativa; sin prueba real |
| Claves cifradas (`AI_CREDENTIAL_KEYS`) | VERIFICADA | Bloque D 21/21; §8 |
| Migraciones: instalación nueva | VERIFICADA | Cada laboratorio aplica todas las migraciones desde cero |
| Migraciones: actualización desde Home 2.2 | VERIFICADA | `rc-migrations-upgrade.mjs` 7/7 |
| Rendimiento frente a Home 2.2 | VERIFICADA (laboratorio) | §6 |
| Chat directo y panel con streaming | No incluido | Solo el Inicio hace streaming (limitación conocida) |

## 5. Validación de experiencia (UX)

Script: `.e2e/rc-ux.mjs`. Capturas en `.e2e/shots/rc-ux/` y medidas en `.e2e/shots/rc-ux/measurements.json`.

Tamaños: 320×640, 360×740, 390×844, 430×932, 768×1024, 1024×768, 1440×900 y horizontal de altura baja, en claro y oscuro.

| Verificación | Resultado |
|---|---|
| Inicio: Regresar, Historial, Título y Nueva siguen visibles al desplazar (el Inicio no tiene menú «Opciones») | correcto |
| Espacio entre el último mensaje y el final del scroller | 16 px |
| Espacio entre el último mensaje y el compositor | 24 px en escritorio y tableta; en teléfono el compositor está en el dock |
| Scroll de la página / scrollers anidados | 0 / uno solo |
| Cargar mensajes anteriores | desplazamiento del lector 0 px |
| Streaming estando al final | sigue el final (distancia 0) |
| Streaming leyendo arriba | lector no movido (0 px) |
| Chat directo | Volver, Opciones y Buscar visibles al desplazar; separación con el compositor 34 px |
| Panel de MirAI | abre al final, no mueve al lector, compositor visible. En menos de 640 px se abre desde «Opciones». |
| Tarjetas, gráficas, documentos e informes en la conversación | `rc-reports.mjs` (`.e2e/shots/rc-reports/`) y `rc-documents.mjs` (`.e2e/shots/rc-documents/`) |

En el chat directo, el teléfono abre en el primer mensaje no leído. Es el comportamiento diseñado, no un defecto.

## 6. Rendimiento frente a Home 2.2

Método (`.e2e/rc-perf.mjs`):
- Base: estáticos de la imagen publicada `web-516012a2d89a`. RC: build del árbol de trabajo con `VITE_BASE_PATH=/app/`.
- Mismo servidor estático (gzip, sin caché), misma API desechable y mismo usuario.
- Chromium emulado a 1280×900; mediana de 3 corridas. Son cifras de laboratorio, no de un dispositivo.

| Métrica | Home 2.2 | RC | Lectura |
|---|---|---|---|
| Solicitudes web iniciales | 556 | 566 | +10 |
| Solicitudes a la API hasta el Inicio | 51 | 51 | igual |
| Transferencia total | 2808 KB | 2834 KB | +0.9 % |
| JS inicial | 1729 KB (527 archivos) | 1755 KB (538) | +1.5 % |
| LCP | 620 ms | 528 ms | dentro del ruido |
| CLS | 0.0037 | 0.0037 | igual |
| Tiempo del login al Inicio | 984 ms | 1052 ms | dentro del ruido |
| Interacción del compositor | 74 ms | 71 ms | igual |
| Heap | 27.2 MB | 28.2 MB | +1 MB |
| Bloques pesados en el Inicio inicial | 2 (gráficas, ya en Home 2.2) | los mismos 2 | sin nuevos |

Solo RC: abrir una conversación de 60 turnos tarda 95-110 ms, con 3 solicitudes (conversación, mensajes y `sync/pull`) y heap de 27-29 MB. Una consulta nueva es 1 solicitud (`POST …/turns`).

El Context Builder no corre en las consultas deterministas. En MirAI suma 0 solicitudes del navegador: todo ocurre dentro del turno.

La carga diferida está confirmada: recharts, lectores de documentos, visión e informes no entran en el Inicio inicial.

**Sin regresión relevante.** No se hizo campaña de optimización.

## 7. Migraciones

Desde Home 2.2 hay 8 migraciones: 6 del Inicio y MirAI, y 2 de POS de otra sesión, que viajan en la misma publicación.

| Migración | Efecto | Reversible |
|---|---|---|
| `20270131000000_pos_commerce_sync` (POS) | Tablas de sincronización comercial | Aditiva |
| `20270201100000_home_conversations` | Columna `surface` (por defecto `chat`), `client_key`, `chat_conversation_memory` con RLS | Aditiva |
| `20270201110000_mirai_result_blocks_redact` | Las tarjetas v1 de MirAI pierden `rows`, `groups`, `total`, `more` y `dimension` (queda `redacted:true`) | **Irreversible** |
| `20270201120000_mirai_entity_refs_redact` | Las referencias de respuestas de MirAI quedan en tipo e id (las de personas se conservan) | **Irreversible** |
| `20270202100000_home_block_c` | Columnas de telemetría en `chat_mirai_run`; `conversation_id` pasa a admitir nulo; índice | Aditiva (el nulo no se revierte solo) |
| `20270202110000_home_keep_owner_membership` | Reemplaza `runly_prune_membership_access` para no borrar el historial del Inicio al cambiar de rol | Reemplazo de función |
| `20270203000000_pos_offline_refunds` (POS) | Devoluciones offline | Aditiva |
| `20270204000000_ai_gateway_budget` | `ai_credential` y `ai_spend` con RLS | Aditiva |

Verificación:
- **Instalación nueva.** Todos los laboratorios crean la base desde cero con `prisma migrate deploy`.
- **Actualización desde el esquema de Home 2.2** (`rc-migrations-upgrade.mjs`, 7/7):
  - Aplica las 8 migraciones.
  - La redacción es correcta: el título y el origen se conservan y las tarjetas v2 no cambian.
  - Las referencias propias de las personas se conservan.
  - Las conversaciones existentes quedan en `surface='chat'` y las tablas nuevas tienen RLS.
  - Un segundo despliegue no hace nada.
  - La API de la RC sirve el Inicio 3 y nada del Inicio aparece en la bandeja de Chat.

Respaldo y reversa realistas:
1. **Antes de migrar:** `pg_dump` completo (o el respaldo del instalador) y respaldo **separado** de `AI_CREDENTIAL_KEYS`. Las dos redacciones solo se deshacen restaurando ese respaldo.
2. **Volver a imágenes de Home 2.2 no revierte las migraciones.** El esquema nuevo queda, y Home 2.2 lo tolera porque los cambios son aditivos.
   - Efecto conocido, no probado en vivo: Home 2.2 no conoce `surface`, así que las conversaciones del Inicio (tipo `mirai`) podrían aparecer en su bandeja de Chat.
   - Si eso es inaceptable, la reversa completa es restaurar el respaldo del paso 1, perdiendo lo escrito después.
3. Nunca editar migraciones aplicadas; cualquier corrección es una migración nueva hacia adelante.

## 8. Credenciales: `AI_CREDENTIAL_KEYS`

| Aspecto | Detalle (verificado en `apps/api/src/services/ai/ai-credentials.js`) |
|---|---|
| Para qué | Cifra con AES-256-GCM las claves de Gateway guardadas desde «MirAI e IA». El AAD liga cada fila a su variante. |
| Formato | `k1:<base64 de 32 bytes>[,k2:...]`. La primera sella y todas abren. |
| Generación | `node -e "console.log('k1:'+require('crypto').randomBytes(32).toString('base64'))"` en la terminal del servidor |
| Ubicación | Entorno de la API **y** del worker, que concilia costos con la clave. En el instalador ambos leen el mismo `.env.external` o `.env.local`. |
| Persistencia | Solo en el archivo de entorno; nunca en la base, la UI ni los logs |
| Rotación | Poner la nueva primero (`k2:...,k1:...`), volver a guardar cada clave de Gateway (o `reseal()`) y luego quitar la vieja |
| Respaldo y recuperación | Respaldar aparte de la base: las filas no sirven sin la llave maestra. Si se pierde, hay que volver a capturar la clave del Gateway. |
| Instalador | Conserva `AI_CREDENTIAL_KEYS` y `OPENROUTER_API_KEY` al volver a ejecutarse (`preserveEnvAssignments`, verificado). No los genera y no están en `.env.local.example`: se agregan a mano. |
| Sin ella | La UI no guarda claves («no configurado»); `OPENROUTER_API_KEY` o `AI_GATEWAY_API_KEY` por entorno siguen funcionando |

## 9. Activación de OpenRouter (primera prueba real)

Configuración objetivo:

| Parámetro | Valor |
|---|---|
| Presupuesto mensual | 5 USD |
| Perfil | Económico |
| Groq | Se conserva |
| Ollama | Opcional |
| Recarga automática | Apagada |
| Clave | Exclusiva de la instancia |
| Privacidad | ZDR exigido, `data_collection: deny` |

Modelo de la prueba:
- `deepseek-v4-flash`, id OpenRouter `deepseek/deepseek-v4-flash`. Es el más barato del perfil económico en el catálogo curado.
- Precio del catálogo: 0.09 USD/M de entrada y 0.18 USD/M de salida. Contexto de 1 048 576 tokens. Salida máxima: 384 000 en el catálogo curado (393 216 en el listado en vivo); la prueba la limita a 256 por llamada.
- Desde `e1d10a5a9` cada solicitud lleva `max_price` con ese precio, así que OpenRouter rechaza un endpoint más caro en lugar de cobrarlo.
- No se usan modelos `auto` ni de costo desconocido.

**Costo máximo estimado:** 2 operaciones × (12 000 tokens de entrada + 8 × 256 de salida) = **0.0029 USD**; la peor llamada individual cuesta 0.0011 USD.

El script imprime esta cota antes de cualquier llamada. La corrida simulada midió 0.000042 USD por operación.

### Paso a paso para el propietario

1. **En la cuenta de OpenRouter** (tú, en el navegador, nunca por chat):
   - Carga el crédito mínimo y deja la recarga automática apagada.
   - En la configuración de privacidad de la cuenta, desactiva el entrenamiento con tus datos y el registro de prompts.
   - Crea una clave nueva exclusiva, con límite de 5 USD y reinicio mensual.
2. **Prueba controlada en stack desechable** (recomendada, sin tocar ninguna base real). En PowerShell, en la raíz del repo:

   ```powershell
   $s = Read-Host -AsSecureString "Clave OpenRouter"
   $env:OPENROUTER_API_KEY = [System.Net.NetworkCredential]::new('', $s).Password
   node .e2e/openrouter-first-call.mjs --paid --i-authorize-a-paid-call
   Remove-Item Env:OPENROUTER_API_KEY
   ```

   - La clave queda solo en esa terminal; el script imprime únicamente su huella de 8 caracteres.
   - Fuerza el Gateway: sin clave de Groq, Groq y Ollama apagados, `fallback:false`, un solo modelo permitido, 256 tokens de salida y contexto reducido. Por eso Groq no puede responder.
   - Verifica 8 puntos: autenticación, catálogo y precio vigentes, texto, streaming, tokens, costo reportado, una reserva por operación bajo la cota y conciliación.
   - Si fallan la autenticación o el catálogo (modelo ausente o con precio distinto al del catálogo), el script se detiene antes de cualquier llamada de inferencia, sin costo.
3. **Comprobar:** en el registro de actividad de OpenRouter deben aparecer 2 generaciones de `deepseek/deepseek-v4-flash` con un costo que coincida con lo impreso.
4. **Activación en una instancia** (después de una prueba exitosa y de publicar):
   - Define `AI_CREDENTIAL_KEYS` (§8) y reinicia la API y el worker.
   - En Configuración > «MirAI e IA» > Básico > «Gateway de IA avanzada»: OpenRouter, pegar la clave, «Guardar clave» y «Probar conexión» (no consulta al modelo ni tiene costo).
   - Presupuesto 5 USD, «Exigir retención cero de datos» encendido, perfil Económico, «Permitir imágenes en el Gateway» apagado, Groq encendido, Ollama opcional.
   - Activar «Usar el Gateway». En perfil Económico, Groq sigue respondiendo primero y el Gateway solo entra cuando Groq no está disponible.
5. **Apagar:**
   - Apagar «Usar el Gateway».
   - «Eliminar clave guardada».
   - Si hace falta, revocar la clave en OpenRouter.

Vercel AI Gateway queda como alternativa: `AI_GATEWAY_API_KEY`, la misma pantalla y variante `vercel`. Su ZDR requiere un plan con créditos comprados.

## 10. Publicación coordinada

### 10.1 Estado de git (2026-12-07)

- `origin/main` ya contiene todos los commits de Home 3 y MirAI 2 hasta `45b812fc7`. Se publicaron fuera de esta sesión, sin duplicados.
- `main` local va 5 commits por delante, en orden:
  1. `316d2c1f2` (POS F03-A)
  2. `e1d10a5a9` (RC)
  3. `dee5f6a0b` (RC)
  4. `31d7a2589` (POS F03-A)
  5. `5b30cacea` (POS F03-A)
  Más este documento.
- Historia lineal: no hay que hacer rebase ni merge.
- La sesión de POS tiene archivos sin commit (`apps/local-runtime/*`, `packages/local-identity/*`, `apps/api/src/edge/`) que esta sesión no tocó.

**Estrategia:**
- Un solo push fast-forward de `main`, hecho por el propietario o acordado con la sesión de POS.
- Incluye los commits de POS F03-A, porque están intercalados. No hay que publicar solo una parte ni reordenar.
- Las imágenes se construyen desde el SHA resultante.

### 10.2 Componentes

| Componente | ¿Cambia desde Home 2.2? | Acción |
|---|---|---|
| API | Sí (Inicio, MirAI, IA y POS) | Imagen nueva desde el SHA publicado. Requiere las 8 migraciones antes de arrancar. Variables opcionales nuevas: `AI_CREDENTIAL_KEYS`, `OPENROUTER_API_KEY`, `AI_GATEWAY_API_KEY`, `MIRAI_CONTEXT_PROFILE`. `AI_GATEWAY_LOCAL_OVERRIDE_URL` es solo para laboratorio: nunca en producción. |
| Web | Sí | Imagen nueva del mismo SHA. Sin variables nuevas. |
| Worker principal | Sí (purga a 30 días y conciliación de `ai_spend`, que importan servicios de la API) | Imagen nueva del mismo SHA. Mismo archivo de entorno que la API. |
| Content Worker | No (último cambio `28c4163f0`, anterior a Home 2.2) | Ninguna. Se mantiene la imagen vigente. |
| Transcriber | No | Ninguna |
| Instalador | Solo una prueba (POS) | Ninguna. Agregar a mano las variables de IA si se usan. |
| Paquetes compartidos | `@runly/sdk` (dominios `home`, `aiAdmin`, `posCommercial`), `@runly/validators`, `local-identity` (POS) | Van dentro de las imágenes. No hay que publicar paquetes: el Hub fija `@runly-mx/sdk@0.1.0-source.516012a2d…` y no usa los dominios nuevos. |
| Developer Hub | No | Ninguna |
| Runly Web | No (sin cambios en `docs/developers`) | Ninguna |

Orden y arquitectura:
1. Respaldo de base y de llaves (§7).
2. Construir y publicar API, Web y Worker del mismo SHA con el flujo vigente (`pnpm docker:release`; `infra/docker/build-push.mjs` publica multiplataforma). No se construyeron en esta RC.
3. En cada VPS, `./update-local.sh`: aplica las migraciones y luego arranca la API, la web y el worker.
4. Smoke:
   - `/health`.
   - Inicio con consulta y búsqueda.
   - Abrir una conversación antigua de Chat.
   - «MirAI e IA» visible solo para el administrador de la instancia.
5. Promover `latest` solo después del smoke.

**Reversa:** volver a las imágenes `-516012a2d89a` del API, la web y el worker, con el efecto de la §7. Si eso no basta, restaurar el respaldo.

## 11. Guía de activación del OCR en el Inicio (verificada contra el código)

| Pregunta | Respuesta |
|---|---|
| ¿Requiere Content Intelligence? | Sí, para buscar en el texto de imágenes y PDF. Sin él, la búsqueda del Inicio encuentra nombres de archivo, metadatos y registros. |
| Ajustes | Instalador: `RUNLY_CONTENT_MODE=local`, que genera `RUNLY_CONTENT_WORKER_TOKEN` y levanta `content-worker`. En la UI: Configuración > «Archivos y OCR» (`/app/m/runly.core/settings/ocr`) > «Comportamiento» > «Buscar en el texto reconocido». |
| Ámbitos | La política efectiva exige que la instancia **y** la empresa estén activas. Instancia: `core.instance.update` y administración de la instancia. Empresa: administrador de la empresa con `files.assets.update`. |
| ¿Indexación histórica? | Solo para archivos subidos antes de activar. Al guardar la política de la empresa se crea el recorrido «nuevos», y los archivos nuevos se indexan solos (unos 5 s en el laboratorio). Para los anteriores: misma pantalla > recorrido histórico > «Iniciar recorrido». |
| ¿Cómo saber si un documento está indexado? | En el visor del archivo (o `GET /content/files/:id`): estado `done` con fuente `ocr` o `digital`. Si está pendiente, la búsqueda lo muestra como «procesamiento pendiente». |
| ¿Cómo buscar desde el Inicio? | Escribir «busca …», «documentos que mencionen …» o «fotos donde aparezca …». Se puede añadir «en archivos», «en el contenido» o «en el inventario». |
| Filtros y comandos | Alcances «Todo», «Archivos», «Texto en archivos» (solo OCR) y «Registros». Refinamientos en la misma conversación: «solo las imágenes», «solo PDF», «solo inventario». «Abrir» abre el visor con el fragmento resaltado. |
| Permisos | `files.assets.read`. Cada resultado se revalida con Archivos: lo que la persona no puede abrir no aparece y la lectura siguiente responde 403. |
| ¿IA generativa? | No. Ninguna llamada a proveedores en la búsqueda ni en el OCR (verificado en los logs). |

## 12. Limitaciones y pruebas físicas pendientes

- El chat directo y el panel no hacen streaming; solo el Inicio.
- En horizontal con altura muy baja (740×360) queda poco espacio para la conversación.
- Un cargo cancelado o con error se acota por el peor caso incierto hasta que el worker concilia.
- Detalles del OCR real:
  - La cancelación se probó con el trabajo aún pendiente, no a mitad del procesamiento.
  - En HEIC se reconoció el texto, pero 0/2 identificadores, porque la etiqueta del fixture difiere.
  - La recuperación tras recarga se verificó en el Bloque B (26/26), no con el worker real.
- Rendimiento: cifras de laboratorio en Chromium emulado.
- Pendientes físicas:
  - Visión con fotos reales en teléfono.
  - Streaming en redes móviles lentas.
  - Safari e iOS.
  - Dos personas reales en una reunión.
  - La primera llamada real de OpenRouter (§9).

## 13. Laboratorios de esta RC

Todos los laboratorios están en `.e2e/`, salvo `verify-home-ocr-real.mjs`, que está en `scripts/`. Son locales, se ignoran en git y crean un stack desechable.

| Script | Resultado |
|---|---|
| `rc-ux.mjs` | 5/5 |
| `scripts/verify-home-ocr-real.mjs` | 32/32 |
| `rc-ocr-search.mjs` | 8/8 |
| `rc-documents.mjs` | 7/7 |
| `rc-meetings.mjs` | 5/5 |
| `rc-reports.mjs` | 6/6 |
| `rc-migrations-upgrade.mjs` | 7/7 |
| `openrouter-first-call.mjs` (simulado) | 8/8 |
| `rc-perf.mjs` | §6 |
| `node --test apps/api/src/services/ai/__tests__/*.test.js` | 86/86 |
| `node --test apps/desktop/src/app/home/conversation/__tests__/tabFiles.test.js` | 1/1 |
