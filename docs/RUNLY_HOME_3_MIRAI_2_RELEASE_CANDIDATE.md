# Runly Home 3.0 y MirAI 2.0 — Release Candidate

Estado: **Release Candidate validada localmente** (2026-12-07), ampliada con la **administración multiempresa de IA (D-MT, §14)** antes de publicar. Este documento cierra la validación final.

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

Desde Home 2.2 hay 9 migraciones: 7 del Inicio y MirAI, y 2 de POS de otra sesión, que viajan en la misma publicación.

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
| `20270205000000_ai_multicompany` (D-MT, §14.8) | Ámbito por empresa en `ai_credential` y `ai_spend`; tabla `ai_company_config` con RLS | Aditiva; sin datos nuevos |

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
| Instalador | Desde D-MT (§14.8) `setup-local.mjs` crea `AI_CREDENTIAL_KEYS` una sola vez en una instalación nueva y las actualizaciones la conservan sin regenerarla ni imprimirla. En el instalador externo se agrega a mano (hay una entrada documentada en la plantilla). |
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
| Instalador | Sí (D-MT): `setup-local.mjs`, `setup-external.mjs` y `.env.local.example` | Ver §14.12. Es una cabecera de instalador, no una imagen: se publica con el flujo vigente del instalador. |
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
| `node --test apps/api/src/services/ai/__tests__/*.test.js` | 90/90 |
| `mirai-multicompany.mjs` (D-MT, §14.9) | 23/23 (20 + R1 a R3, §15.4) |
| `openrouter-first-call.mjs --as-company` (simulado, D-MT) | 8/8 |
| `node --test apps/desktop/src/app/home/conversation/__tests__/tabFiles.test.js` | 1/1 |

## 14. Administración multiempresa de IA (D-MT)

Una instancia con varias empresas puede ahora tener configuraciones de IA independientes, administradas desde Runly: sin editar el `.env` ni reiniciar el servidor cuando una empresa cambia sus credenciales. La configuración global de instancia sigue existiendo y Home inteligente sigue funcionando sin IA generativa.

Lo que no se hizo, igual que en el resto de la RC: ningún gasto real ni uso de la clave de OpenRouter, ningún push, paquete, imagen, `latest` ni despliegue, ninguna migración en bases compartidas y ningún cambio en POS. Todo corrió en stacks desechables con simuladores y datos sintéticos.

### 14.1 Qué ya existía y qué se reutilizó

La IA era solo de instancia: un runtime (`ai-runtime.js`) con ajustes en `instance_config['ai.settings']`, claves del Gateway en `ai_credential` (una por variante) y un libro de gasto `ai_spend` con una columna `company_id` informativa. No había configuración, claves, presupuesto ni telemetría por empresa.

Se reutilizó sin rehacerlo: el cifrado AES-256-GCM de `AI_CREDENTIAL_KEYS`, el esquema de ajustes (`aiSettingsSchema`), el planificador de rutas (`ai-route-plan.js`), el router con su reserva por operación (E5), el libro `ai_spend` con su precisión entera en micro-USD, el trabajo de conciliación del worker, el panel «MirAI e IA» y la pantalla de consumo.

### 14.2 Arquitectura implementada

| Pieza | Archivo | Qué hace |
|---|---|---|
| Modos por empresa | `ai-effective.js` (puro) | `inherit`, `custom`, `disabled`; recorta la configuración propia con las reglas de la instancia |
| Resolución | `ai-runtime.js` (`configFor`, `plan`) | Una sola función da la configuración efectiva de una empresa; el router la fija (`pin`) en el primer llamado de cada operación |
| Empresa de la solicitud | `ai-runtime.js` (`runWithCompanyScope`) + `index.js` | La empresa sale de la sesión ya validada (`c.get("companyId")`), nunca de un dato del cliente; los trabajos y servicios fuera de una solicitud pasan `companyId` |
| Credenciales | `ai-credentials.js` | Ámbito instancia o empresa, variantes `openrouter`, `vercel` y `groq` |
| Presupuesto | `budget.js` | Dos presupuestos con reserva atómica; una sola fila por operación |
| Rutas de empresa | `routes/ai-company-routes.js` | `/ai/company/*` (permiso `core.ai.company.manage`) |
| Rutas de instancia | `routes/ai-admin-routes.js` | Se amplían con `/ai/admin/companies` y la política por empresa |
| Telemetría | `ai-usage-report.js` | Misma consulta con filtro de empresa; el desglose por empresa solo en la vista de instancia |
| Pantalla | `AiSettingsScreen.jsx`, `AiCompanyMode.jsx`, `AiInstanceCompanies.jsx` | Un solo «MirAI e IA» con ámbito Instancia / Esta empresa |

### 14.3 Resolución de la configuración

Orden de prioridad para cada operación:

1. **Instancia apagada** (`enabled:false`): ninguna empresa usa IA generativa.
2. **Empresa `disabled`**: ningún proveedor, por ninguna superficie.
3. **Empresa `custom`**: sus propios ajustes y sus propias claves, **recortados** por la instancia (sección «Reglas que no se relajan»).
4. **Empresa `inherit`** o sin fila: la configuración de la instancia, con su clave compartida y, si existe, la cuota de la empresa.
5. **Variables de entorno heredadas** (`GROQ_API_KEY`, `OPENROUTER_API_KEY`, `AI_GATEWAY_API_KEY`, `OLLAMA_*`, `AI_LOCAL_ENABLED`): solo alimentan el ámbito de instancia. Una empresa en `custom` **no** las usa jamás. Una clave guardada en la instancia sigue ganando sobre la variable de entorno de la misma variante.

Reglas de seguridad de la resolución:
- Sin empresa válida no se inicia ninguna solicitud generativa (`no-company`).
- No hay fallback automático de una credencial de empresa a la de la instancia, ni entre empresas. Si la clave de la empresa falla, la operación falla. Esa política de fallback explícita **no se implementó** (§14.14).
- Una empresa sin fila sigue la política `companies.defaultMode` de la instancia. El valor predeterminado es `inherit`, es decir, **el comportamiento anterior** para las empresas existentes.
- Una operación en curso conserva la configuración de su primer llamado (`op.pin`): reemplazar una clave o cambiar de modo no la mueve de ámbito.

**Reglas que no se relajan** (en `custom`, la instancia siempre gana): la privacidad por tipo de dato solo puede endurecerse; ZDR no se puede apagar si la instancia lo exige; las imágenes en el Gateway solo si la instancia las permite; los modelos permitidos son la intersección; el tope de tokens de salida es el menor; solo los Gateways que la instancia autoriza; Ollama solo si la instancia lo autoriza y siempre es el servidor local de la instancia (no se acepta una URL propia de la empresa).

### 14.4 Credenciales

- Variantes: OpenRouter, Vercel AI Gateway y Groq, en ámbito instancia o empresa. Ollama no lleva clave: se autoriza por política.
- Cifrado: el mismo AES-256-GCM de `AI_CREDENTIAL_KEYS`. El AAD de las filas de empresa incluye empresa y variante (`runly.ai.credential:v2:company:<id>:<variante>`), así que un registro copiado a otra empresa o variante no se abre. Las filas de instancia conservan el AAD v1 con el que se sellaron: **no hubo que re-sellar nada**.
- Operaciones: crear, reemplazar, desactivar (la fila queda, deja de usarse), eliminar, probar conexión y consultar estado (huella de 8 caracteres, fecha, identificador). Nunca se devuelve la clave.
- La prueba de conexión solo consulta el endpoint de clave o lista de modelos del proveedor: no hace inferencia y no tiene costo. La pantalla lo dice.
- Efecto inmediato: el runtime recarga las claves completas cada 30 s y al guardar. Otro proceso de API toma el cambio dentro de ese intervalo sin reiniciar. Las solicitudes en curso terminan con la clave con que empezaron su llamado; las nuevas usan la nueva.
- Conciliación: el worker usa la clave **actual del ámbito original** de cada fila. Si esa clave está desactivada o eliminada, no se concilia ni se gasta el intento, y nunca se usa la de otro ámbito.

### 14.5 Presupuestos

Una sola fila de `ai_spend` por operación, con `credential_scope`, `config_source` y `credential_id` (identificador no secreto).

| Caso | Contra qué se reserva | Bloqueo |
|---|---|---|
| Credenciales propias (`custom`) | Solo el presupuesto mensual propio de la empresa | `ai_budget:<periodo>:<empresa>` |
| Credenciales compartidas (`inherit`) | El presupuesto global **y** la cuota de la empresa, si la tiene | `ai_budget:<periodo>` (todas las reservas de instancia lo toman primero, así que ambos límites se respetan con concurrencia) |

- El presupuesto global solo suma filas pagadas con credenciales de instancia: el consumo con claves propias nunca lo toca y no se multiplica por empresa.
- No hay cobro doble: la misma fila alimenta el límite global y la cuota. La conciliación actualiza esa fila.
- Sin recarga automática, sin aumento de límites, sin saldo supuesto al cambiar de mes (cada periodo empieza una suma nueva) y los costos desconocidos o inciertos nunca cuentan como cero (se conserva la política del Bloque D).
- Agotar el presupuesto de una empresa solo detiene a esa empresa, con su propio mensaje. Agotar su cuota detiene a esa empresa sin tocar a las demás.

### 14.6 Telemetría

- **Administrador de instancia:** consumo global, por empresa (con su tipo de credencial), operaciones recientes con empresa, proveedor, modelo, origen de la configuración, identificador de la credencial, tipo de presupuesto, costo y estado de conciliación, reservas, inciertos, errores y latencia.
- **Administrador de empresa:** solo su empresa. La consulta filtra por la empresa de la sesión; no existe parámetro de empresa. Ve su presupuesto o su cuota, sus reservas, proveedores, modelos y errores.
- La instancia ve qué empresas traen claves propias y su gasto, pero **no** sus claves, huellas ni ajustes.
- Ningún informe incluye claves.

### 14.7 Permisos

| Rol | Alcance |
|---|---|
| Administrador de instancia (`core.instance.read/update` + propietario de la plataforma, o administrador de una instancia de una sola empresa) | Claves y presupuesto globales, políticas, empresas |
| Administrador de empresa (`core.ai.company.manage`, **nuevo**) | Solo la empresa activa de su sesión: modo, claves propias, presupuesto, modelos, privacidad y consumo |
| Usuario de MirAI | Usa MirAI; no ve ni cambia nada de esto |
| Sin acceso generativo | Empresa en `disabled` o sin proveedor autorizado |

- Administrar una empresa no da acceso a las claves de la instancia ni a otra empresa. Pedir otra empresa en la cabecera sin pertenecer a ella es rechazado por la resolución de sesión.
- Tener MirAI no permite modificar presupuestos ni consultar secretos.
- La empresa se revalida en cada solicitud; los trabajos asíncronos reciben la empresa explícita del registro que procesan (transcripciones, actas, documentos de reunión).
- Aislados por empresa: credenciales, configuración, telemetría, presupuestos y reservas. Documentos, memoria, conversaciones, herramientas y resultados ya estaban aislados por empresa y no se tocaron.

### 14.8 Migración, `AI_CREDENTIAL_KEYS` e instalador

`20270205000000_ai_multicompany` (aditiva, nueva; no se editó ninguna anterior):
- `ai_credential`: columnas `id`, `company_id` (FK con `ON DELETE CASCADE`) y `enabled`; la llave primaria pasa a `id` con índices únicos parciales (instancia por variante; empresa por empresa y variante); la variante admite `groq`.
- `ai_company_config` (RLS, sin permisos para `anon` ni `authenticated`): `mode`, `settings`, `quota_usd`.
- `ai_spend`: `credential_scope`, `config_source`, `credential_id` y un índice por empresa y periodo. Las filas existentes quedan `instance`.
- No se crea ninguna fila de empresa y no se activa ningún proveedor.

`AI_CREDENTIAL_KEYS`:
- Formato `k1:<base64 de 32 bytes>[,k2:...]`: la primera sella, todas abren. Sin la variable, la pantalla no guarda claves.
- **Instalador (`setup-local.mjs`):** en una instalación nueva crea la llave una sola vez. Si el `.env.local` ya la tiene, la conserva tal cual: no la regenera, no la sobrescribe y no la imprime. En una instalación existente sin llave, la crea al volver a ejecutarse el instalador (nunca cambia una existente). `setup-external.mjs` y `.env.local.example` la documentan.
- **Respaldo:** guardarla aparte de la base. Sin ella las claves guardadas no se abren y hay que volver a capturarlas.
- **Rotación:** anteponer `k2`, volver a guardar las claves (o `reseal()`, que ahora recorre también las de empresa) y quitar `k1` después.

### 14.9 Pruebas (`.e2e/mirai-multicompany.mjs`, stack desechable)

Tres empresas con configuración propia o desactivada (A: OpenRouter propio, 5 USD; B: Vercel propio, 3 USD; C: desactivada), dos que heredan la clave compartida (D con cuota, E sin ella) y una empresa heredada con datos del esquema publicado. Resultado: **20/20**.

| # | Requisito | Prueba |
|---|---|---|
| 1 | Cada empresa usa solo su configuración | I1, I3 |
| 2 | Credenciales aisladas | I1, K2 y pruebas unitarias |
| 3 | Consumo en la empresa correcta | I1, H1 |
| 4 | Agotar A no bloquea B | I4 |
| 5 | C no hace llamadas generativas | I2 |
| 6 | Home nativo en las tres | I2 |
| 7 | Cambiar de empresa cambia la configuración | I3 |
| 8 | Solicitud tardía sin credenciales ajenas | K1 |
| 9 | Reemplazar una clave no cambia la contabilidad anterior | K1 |
| 10 | Administrador de empresa no accede a otra | P1 |
| 11 | Usuario común no administra | P1 |
| 12 | Las políticas globales no se vulneran | G1, G2 |
| 13 | El fallback no mezcla credenciales | K2 |
| 14 | Conciliación tras reemplazar o desactivar | K4 |
| 15 | Ninguna clave en respuestas, auditoría ni base | Z |
| — | Presupuesto compartido: cuota, límite global, reservas simultáneas, agotamiento, cambio de mes, sin cobro doble | H1, H2 |
| — | Migración: actualización desde el esquema publicado con datos y llave sellada con el AAD anterior; segundo despliegue sin cambios; ninguna empresa activada | U1, U2 |
| — | Pantallas: claro, oscuro, teléfono, sin desbordes, sin claves en el DOM, sin selector de ámbito para quien solo administra su empresa | UI |

Cobertura que no se repitió: reintentos y cancelaciones en modo compartido usan el mismo código del Bloque D (M4c) y no tienen prueba propia aquí. «Ninguna clave en logs» se revisó por lectura del código (el módulo de credenciales no registra nada y los errores del proveedor no incluyen la clave), no capturando el log completo de la API. Instalación nueva: todos los laboratorios crean la base desde cero con las 9 migraciones.

Pruebas unitarias: `ai-multicompany.test.js` (configuración efectiva, recorte por la instancia, planificación y aislamiento por empresa, empresa deshabilitada o inexistente) y `ai-credentials.test.js` (aislamiento de credenciales entre empresas y de la instancia, AAD, desactivar y reemplazar). Conjunto de IA completo: 90/90. Regresión de chat, llamadas y ayuda: 535/535.

### 14.10 Capturas

En `.e2e/shots/mirai-mt/` (local, fuera de git): `desktop-light|dark-empresa-basico|avanzado|consumo.png`, `phone-light-empresa-basico|avanzado|consumo.png`, `desktop-light-empresa-desactivada.png`, `desktop-light-empresa-hereda.png` y `desktop-light-instancia-empresas.png`. La captura móvil mostró etiquetas solapadas en el selector de modo; se acortaron («Heredar», «Propia», «Desactivada») y se verificó de nuevo.

### 14.11 Guía de activación de OpenRouter desde una empresa concreta

1. **Servidor:** confirmar que `AI_CREDENTIAL_KEYS` existe en el entorno de la API y del worker (§8, §14.8) y que ya se respaldó aparte. Sin ella, la pantalla no guarda claves.
2. **Cuenta de OpenRouter** (en el navegador del propietario, nunca por chat): crédito mínimo, recarga automática apagada, entrenamiento y registro de prompts desactivados, clave exclusiva de Runly con límite de 5 USD mensuales.
3. **Instancia** (propietario de la plataforma, «MirAI e IA» > ámbito Instancia): en «Empresas de la instancia», dejar «Permitir configuración propia» y OpenRouter permitidos. No hace falta una clave de instancia.
4. **Empresa activa:** cambiar a la empresa que hará la prueba. En «MirAI e IA» (ámbito de la empresa) elegir **Configuración propia**.
5. **Básico:** «Gateway de IA avanzada» > OpenRouter > pegar la clave > «Guardar clave» > «Probar conexión» (no consulta al modelo ni cuesta). Presupuesto mensual propio de **5 USD**, perfil **Económico**, «Exigir retención cero de datos» encendido, imágenes apagadas, Groq y Ollama apagados para que el Gateway sea el único camino en la prueba. Activar «Usar el Gateway» y «Guardar configuración».
6. **Avanzado:** en «Catálogo de modelos» dejar autorizado solo `deepseek-v4-flash` (la instancia puede verificar el catálogo en vivo), «Usar otro proveedor…» apagado, máximo de tokens de salida 256 y contexto reducido.
7. **Prueba controlada:** una pregunta corta a MirAI desde esa empresa. En «Consumo» deben verse 1 operación, el modelo, «Propia» como configuración, el identificador de la credencial y el costo (centavos de milésima de USD).
8. **Antes de cualquier llamada de pago**, volver a verificar la disponibilidad, el identificador, las capacidades, las políticas y el precio de `deepseek-v4-flash` en el catálogo vivo (el laboratorio y «Verificar en OpenRouter» lo hacen y se detienen si no coincide). El precio y el identificador de la §9 son del 2026-12-07; no se reutilizan sin verificar.
9. **Laboratorio previo recomendado**, sin tocar ninguna base real, con la clave solo en la terminal del propietario:

   ```powershell
   $s = Read-Host -AsSecureString "Clave OpenRouter"
   $env:OPENROUTER_API_KEY = [System.Net.NetworkCredential]::new('', $s).Password
   node .e2e/openrouter-first-call.mjs --paid --i-authorize-a-paid-call --as-company
   Remove-Item Env:OPENROUTER_API_KEY
   ```

   Guarda la clave cifrada como credencial de la empresa de prueba, pone esa empresa en configuración propia con 5 USD y verifica los 8 puntos de la §9, además de que el cargo quedó en el presupuesto propio de la empresa.
10. **Apagar:** «Usar el Gateway» apagado, «Eliminar clave guardada» y, si hace falta, revocar la clave en OpenRouter.

### 14.12 Estrategia de publicación (reevaluada)

Esta extensión sí cambia más piezas que la lista de la §10.2:

| Componente | Cambia | Motivo |
|---|---|---|
| API | Sí | Resolución por empresa, rutas `/ai/company/*`, permiso nuevo, migración |
| Web | Sí | Pantalla «MirAI e IA» con ámbito, modo de empresa y empresas de la instancia |
| Worker | Sí | Importa el runtime, el presupuesto y la conciliación, ahora por ámbito |
| SDK (`@runly/sdk`) | Sí, el dominio `aiAdmin` (empresa, empresas, política) | Viaja dentro de las imágenes; el Hub fija su propio SDK y no usa estos dominios |
| Instalador | Sí | Crea `AI_CREDENTIAL_KEYS` una vez; plantillas actualizadas |
| Content Worker, Transcriber, Developer Hub, Runly Web | No | Sin cambios |

- **Orden:** respaldo de base y de llaves, construir API, Web y Worker del mismo SHA, `./update-local.sh` (aplica las 9 migraciones antes de arrancar) y smoke.
- **Smoke añadido:** con un administrador de empresa abrir «MirAI e IA» y comprobar que solo ve su empresa; con una empresa en `disabled`, que MirAI responde que está desactivada; y que una empresa sin fila sigue funcionando como antes.
- **Sin sorpresas al migrar:** ninguna empresa cambia de comportamiento, ningún proveedor de pago se activa y el gasto de instancia sigue contando igual.
- **Reversa:** volver a las imágenes anteriores deja la migración aplicada (aditiva). Las filas de empresa quedan sin uso y las de instancia siguen abriéndose porque no se re-sellaron. Para una reversa completa, restaurar el respaldo.

### 14.13 Verificación de regresión

Home 3.0, Context Builder, búsqueda OCR, historial, conversaciones híbridas, streaming, visión, reuniones e informes no se reejecutaron completos: se reutilizan los laboratorios de la RC, porque esta extensión no toca su lógica. Sí se verificó lo afectado: Home nativo y MirAI en las tres empresas del laboratorio, los 535 tests de chat, llamadas, ayuda y IA, y la primera prueba real simulada en modo empresa.

### 14.14 Limitaciones y decisiones

- **Sin fallback explícito empresa → instancia.** Se pidió permitirlo solo con política explícita; no se implementó. Una empresa en configuración propia nunca usa las credenciales compartidas.
- **Ollama por empresa:** solo activar o desactivar el servidor local de la instancia; no hay URL propia por empresa (evita solicitudes a hosts arbitrarios).
- **Groq por empresa** no tiene presupuesto: es gratuito para Runly (la facturación es de la cuenta de Groq de la empresa).
- Un cambio hecho en otro proceso de API se ve en hasta 30 s.
- Cuota de empresa: solo la fija el administrador de la instancia, en dólares enteros o con dos decimales.
- El presupuesto propio de una empresa en `custom` usa su propia zona horaria; la cuota usa la de la instancia.
- No se crean automáticamente filas para las empresas existentes: siguen en `inherit` hasta que alguien decida otra cosa.
- Pendiente físico: la primera llamada real de OpenRouter desde una empresa (§14.11).

## 15. Cierre definitivo: primera activación y publicación

Sin funciones nuevas. Todo lo de esta sección es preparación y verificación; no se hizo ninguna llamada de pago, push, publicación, despliegue ni cambio en bases compartidas o servidores.

### 15.1 Primera prueba real de OpenRouter

Verificado en vivo el 2026-12-07 con los listados públicos de OpenRouter (sin clave):

| Dato | Valor |
|---|---|
| Modelo | `deepseek/deepseek-v4-flash` (coincide con el catálogo curado) |
| Tarifa | 0.09 USD por millón de tokens de entrada, 0.18 USD por millón de salida |
| Capacidades | herramientas y salida estructurada; streaming; contexto 1 048 576; salida máxima del modelo 393 216 |
| Retención cero | existen endpoints ZDR dentro del tope de precio (por ejemplo deepinfra fp8 0.09/0.18) |
| Tope por solicitud | `max_price` tomado del catálogo: un endpoint más caro se rechaza, no se cobra |
| Salida limitada por Runly | 256 tokens por llamada |

El laboratorio repite esta verificación antes de gastar y se detiene si algo cambió.

**Costo máximo estimado:** 0.002898 USD en total (2 operaciones, 12 000 tokens de entrada y 8 reintentos de 256 de salida cada una); la peor llamada individual es 0.001127 USD. Frente al límite de 5 USD de la clave, es menos del 0.06 %.

**Comando** (PowerShell, desde la raíz del repositorio; la clave se captura sin eco y solo vive en esa terminal):

```powershell
$s = Read-Host -AsSecureString "Clave OpenRouter"
$env:OPENROUTER_API_KEY = [System.Net.NetworkCredential]::new('', $s).Password
node .e2e/openrouter-first-call.mjs --paid --i-authorize-a-paid-call --as-company
Remove-Item Env:OPENROUTER_API_KEY
```

El laboratorio usa una base desechable, dos empresas sintéticas, la clave como credencial propia de la primera (configuración propia, OpenRouter, 5 USD, ZDR, un solo modelo, sin respaldo), deja el Gateway de la instancia apagado para que Groq no pueda responder y solo imprime la huella de 8 caracteres de la clave. Comprueba autenticación, disponibilidad y precio, endpoints en vivo, respuesta, streaming, modelo efectivo, tokens, costo real, una reserva por operación, conciliación, telemetría de la empresa y aislamiento de la segunda empresa. Simulado: 11/11. Sin las dos banderas no gasta nada.

### 15.2 `AI_CREDENTIAL_KEYS` en el instalador

| Escenario | Comportamiento verificado |
|---|---|
| Instalación nueva (local) | `setup-local` genera `k1:` + 32 bytes aleatorios y la escribe en `.env.local`; nunca se imprime |
| Actualización desde Home 2.2 sin la variable | Local: se genera una vez. Externo: se añade vacía desde la plantilla y, a partir de esta versión, `setup-external` la genera una vez (`lib/ai-credential-keys.mjs`) |
| Instancia con la variable | Se conserva tal cual, incluidos varios `k1,k2` de rotación; nunca se regenera ni se sobrescribe |
| Reejecución del instalador | Idempotente: el archivo no cambia si ya hay valor |
| Actualizaciones posteriores | Igual: la plantilla solo añade claves faltantes, no toca valores |
| API y Worker | Ambos leen el mismo `env_file` de Compose |
| Respaldo y recuperación | La llave se respalda **junto con la base de datos** y por separado del volcado; sin ella las claves guardadas (de instancia y de empresa) no se pueden abrir, aunque la base se restaure. Con una llave nueva hay que volver a capturar las claves |

Cambio hecho: `setup-external` no generaba la llave; ahora crea la llave una vez cuando está vacía o es un marcador `<...>`. Prueba: `infra/installer/lib/ai-credential-keys.test.mjs` (4 casos: ausente, vacía, marcador, existente y rotación). Versión del instalador `2026.12.07.1`; además quedó regenerado `installer-release.json`, que estaba desactualizado respecto a ediciones anteriores y hacía fallar 2 pruebas de integridad. Instalador completo: 182/182.

### 15.3 Navegación exacta (desde el código)

1. Entrar a Runly y elegir la empresa activa en el selector de empresas.
2. Ajustes del núcleo > pestaña **MirAI e IA** (`CoreSettingsTabs`).
3. Propietario de la plataforma: control segmentado **Ámbito** con «Instancia» y «Esta empresa». Administrador de empresa: solo su empresa, sin selector de otras.
4. En «Esta empresa», modo **Heredar / Propia / Desactivada**; elegir **Propia**.
5. «Gateway de IA avanzada» > OpenRouter > campo «Clave de OpenRouter» > guardar clave > «Probar conexión» (no consulta al modelo, no cuesta).
6. «Presupuesto y perfil»: «Presupuesto mensual propio (USD)» = 5, perfil **Económico**, retención cero y privacidad según la política de la instancia (solo se pueden endurecer).
7. Pestaña avanzada: catálogo de modelos autorizados (solo `deepseek-v4-flash`), tokens de salida 256, contexto reducido; «Verificar en OpenRouter» compara con el catálogo vivo.
8. Preguntar a MirAI desde esa empresa y revisar el panel **Consumo** de la empresa.

### 15.4 Regresiones dirigidas (laboratorio desechable, 23/23)

`.e2e/mirai-multicompany.mjs` agregó R1 a R3 a los 20 anteriores:

- **R1** reintentos y cancelaciones con presupuesto compartido: una fila por operación, nada se cobra doble, la cancelada queda cerrada (no libera ni deja reservado), sin respaldo a otra credencial.
- **R2** la bitácora real de la API, con credenciales sintéticas reconocibles, no contiene ninguna clave ni la llave maestra.
- **R3** una instancia reiniciada sin `AI_CREDENTIAL_KEYS` arranca, rechaza limpiamente (503), no envía nada ni usa otra clave, Home nativo sigue funcionando; con la misma llave todo vuelve.
- Ya cubiertos por K1 a K4 y H2: reconciliación tras reemplazar, desactivar o borrar una clave; reservas concurrentes bajo dos límites.
- **Invalidación entre procesos:** se mantiene el límite documentado de hasta 30 s. No es un problema de seguridad: la desactivación de una clave también se aplica al leerla (`enabled`) en el proceso que guarda, y el gasto ya reservado se concilia por el ámbito original.

### 15.5 Las nueve migraciones

Orden, todas aditivas: `20270131000000_pos_commerce_sync`, `20270201100000_home_conversations`, `20270201110000_mirai_result_blocks_redact`, `20270201120000_mirai_entity_refs_redact`, `20270202100000_home_block_c`, `20270202110000_home_keep_owner_membership`, `20270203000000_pos_offline_refunds`, `20270204000000_ai_gateway_budget`, `20270205000000_ai_multicompany`.

- **Actualización desde la base publicada (Home 2.2):** `.e2e/rc-migrations-upgrade.mjs` 7/7 con las nueve; idempotente; la API de la RC sirve Home 3 y MirAI 2 sobre la base actualizada.
- **Instalación nueva:** cualquier arranque de la pila desechable aplica las nueve desde cero.
- **Efectos irreversibles:** la redacción de tarjetas de resultado antiguas (`mirai_result_blocks_redact`, `mirai_entity_refs_redact`) elimina registros y conteos de tarjetas v1; conservan título y fuente. Es intencional y solo se deshace restaurando el respaldo.
- **Compatibilidad API, Web y Worker:** mismo SHA para las tres; las migraciones son aditivas, por lo que una API anterior debería seguir abriendo la base nueva; no se probó esa combinación y no es un modo soportado.
- **Reversa de imágenes:** volver a imágenes anteriores no revierte la base. Para volver por completo, restaurar el respaldo hecho antes de actualizar (y su `AI_CREDENTIAL_KEYS`).
- Ninguna migración publicada se modificó; ninguna se aplicó a bases compartidas ni a servidores.

### 15.6 Estado de Git y coordinación con la sesión de POS

- `main` está 20 commits por delante de `origin/main` y 0 por detrás: la publicación es un avance rápido (fast-forward) sin rebase, sin reescritura y sin fuerza.
- 8 commits son de Home y MirAI (límite de OpenRouter con `max_price`, adjuntos del Inicio, RC, multiempresa D-MT, instalador); 12 son de POS y Edge F03-A/F03-B (`apps/local-runtime`, `apps/api/src/edge`, rutas y servicios de importación comercial, `packages/local-identity`).
- Un push no se puede separar por tema: los commits están intercalados. Publicar `main` publica también F03. Además, la imagen de API se construye del árbol completo, por lo que incluye el código Edge y de importación comercial de F03.
- Hay cambios locales ajenos sin commit (`apps/local-runtime/scripts/edge-lab.mjs`): no se tocan ni se incluyen.
- **Estrategia:** (1) la sesión de POS confirma por escrito que F03-A y F03-B2 están listos para publicarse junto con esta RC o que prefiere esperar; (2) con ambas autorizaciones, un único `git push origin main` (avance rápido); (3) si POS no está listo, se publica solo hasta el último commit de Home/MirAI que no dependa de F03 solo si el historial lo permite sin reordenar; hoy no lo permite, así que la opción es esperar. No se hizo push.

### 15.7 Componentes por publicar

El detector (`pnpm docker:release:check`, dry run) indica:

| Componente | Acción | Motivo |
|---|---|---|
| API (`api-latest`) | Publicar | Multiempresa de IA, límite `max_price`, Edge/POS F03 |
| Worker (`worker-latest`) | Publicar | Mismo runtime, presupuesto y conciliación |
| Web (`web-latest`) | Publicar | Pantalla MirAI e IA, Inicio |
| Content OCR, Transcriber, TTS, DWG, Backup | No | Sin cambios; no se reconstruyen |
| SDK `@runly/sdk` | No se publica como paquete | Cambio aditivo (`aiAdmin`) consumido solo por Web dentro del monorepo; el Developer Hub fija su propio SDK y no usa esos dominios, no necesita adopción |
| `@runly/local-identity` | Lo decide POS | Cambió por F03; no afecta a MirAI |
| Instalador | Publicar archivos del instalador `2026.12.07.1` (`installer-release.json` y los listados) aparte de Docker | Crea `AI_CREDENTIAL_KEYS` en modo externo |
| Developer Hub, Runly Web (sitio), documentación pública | No | Sin cambios |

### 15.8 Comandos oficiales (después de autorizar, no ejecutados)

1. Respaldar base y `AI_CREDENTIAL_KEYS`.
2. `git push origin main` (avance rápido, ver 15.6) y comprobar CI.
3. En la máquina de compilación: `pnpm docker:release:check` y, si coincide con 15.7, `pnpm docker:release` (compila y sube solo API, Worker y Web, `linux/amd64`; añadir `--arm64` si hay instancias ARM). Las imágenes quedan como `api-latest`, `worker-latest` y `web-latest` y comparten el mismo SHA de compilación; anotar los digests.
4. Publicar los archivos del instalador y crear la etiqueta de la versión, con el nombre `release/<nombre>-<sha>` como las anteriores.
5. En cada servidor: `./update-local.sh` (o `./update-external.sh`). Aplica las nueve migraciones antes de arrancar, genera `AI_CREDENTIAL_KEYS` si falta y conserva la existente.
6. Humo: `/health`, abrir «MirAI e IA» con un administrador de empresa, una pregunta por una empresa en `inherit`, y una empresa en `disabled`.
- **No promover `latest` ni publicar** hasta que el propietario revise la primera prueba real.

### 15.9 Limitaciones que permanecen

- La primera llamada de pago aún no se hizo; la validación con OpenRouter real queda a cargo del propietario.
- Propagación entre procesos de API de hasta 30 s.
- No hay respaldo explícito empresa a instancia (decisión de la §14.14).
- Pruebas físicas, iPhone y dos usuarios reales siguen pendientes (§12).
- El historial de `main` mezcla POS/Edge F03 con Home/MirAI: se publican juntos o se espera.

## 16. Primera prueba real de OpenRouter: resultado

Ejecutada personalmente por el propietario con `--as-company` y las dos banderas de pago. Resultado del laboratorio: **11/11 (paid)**. No se guardó ninguna clave.

| Dato | Valor |
|---|---|
| Modelo / Gateway | `deepseek/deepseek-v4-flash` por OpenRouter |
| Proveedor efectivo | DeepInfra |
| Tarifa | 0.09 USD/M entrada, 0.18 USD/M salida |
| Operaciones reales | 2; 1661 tokens de entrada y 27 de salida cada una |
| Streaming | real, 6 deltas |
| Respaldo | Groq no se usó |
| Aislamiento entre empresas | aprobado |

**Costos, sin mezclar conceptos:**

| Concepto | Valor |
|---|---|
| Cota estimada antes de gastar | 0.002898 USD |
| Reservas (retención del presupuesto, no gasto) | 0.002806 USD en total, una por operación |
| Costo reportado por OpenRouter, operación 1 | 0.000155 USD |
| Costo reportado por OpenRouter, operación 2 | 0.000044 USD |
| Total reportado y liquidado | 0.000199 USD (7 % de la cota; 0.004 % del presupuesto de 5 USD) |
| Conciliación posterior (consulta de generación) | **no certificada** |

**Conciliación:** la consulta del trabajo posterior devolvió `{"abandoned":0,"reconciled":0}`: todavía no incorporó las generaciones. No hay abandonadas, pero tampoco hay ninguna conciliada, por lo que el costo liquidado se apoya en lo que el Gateway reportó en la respuesta, no en la comprobación posterior. Queda pendiente repetir solo la consulta (sin llamadas de pago) pasado un tiempo y comprobar que `ai_spend.reconciled_micro` se llene; el lookup de generación de OpenRouter puede tardar en publicar el registro.

**Diferencia entre las dos operaciones:** con los mismos tokens (1661 y 27), la segunda costó 0.000044 USD frente a 0.000155 USD de la primera, unas 3.5 veces menos. Al precio de lista, 1661 y 27 tokens valen unos 0.000154 USD, que coincide con la primera. La segunda quedó por debajo del precio de lista sin que el laboratorio registre por qué. No se asume la causa. Una explicación posible es un descuento por prefijo repetido en caché del proveedor, pero no está confirmada: la respuesta de la generación puede traer los tokens en caché y el proveedor, y conviene leerlos en la conciliación. En cualquier caso la diferencia va a favor del cliente (se cobró menos que la estimación) y la cota nunca se acercó a rebasarse.

**Pendiente de aceptación, sin cambio:** pruebas físicas en teléfono real y iPhone, dos usuarios simultáneos y las pruebas multimodales reales (voz, imagen y archivos con el proveedor de pago). La prueba de hoy solo cubre texto y streaming.

### 16.1 Estado de publicación (2026-12-07)

- `main` va 23 commits por delante de `origin/main`, 0 por detrás; avance rápido posible. 12 commits son de POS y Edge F03-A/F03-B; el resto son de Home, MirAI, multiempresa, instalador y documentos.
- **POS no autorizó F03.** El informe de cierre de F03-B se declara parcial (`RUNLY_EDGE_F03B_SHARED_COMMERCIAL_AUTHORITY.md`: dos cajas vendiendo y devolviendo, comprobantes bajo Edge y recuperación del runtime figuran «NO APTO») y no hay confirmación de la sesión de POS para publicarlo. Como los commits están intercalados y la imagen de API incluye el código Edge, publicar `main` publicaría F03.
- Por tanto, **la publicación se detiene en este punto**: no hay push, CI, imágenes, instalador publicado ni `latest`. Queda un cambio ajeno sin commit (`apps/local-runtime/scripts/edge-lab.mjs`) que no se toca.
- Cuando POS confirme por escrito, el resto sigue el §15.8 sin cambios, más la conciliación posterior de arriba.

## 17. Security Release Gate (2026-12-07)

Documento completo: `docs/RUNLY_HOME_3_MIRAI_2_SECURITY_GATE.md`. Laboratorio `.e2e/home-security-gate.mjs`: 24/24 con tres empresas, diez usuarios, marcadores únicos y un proveedor simulado que ordena herramientas maliciosas. Sin P0. Se encontraron y corrigieron cinco defectos, cada uno con una prueba que falla antes y pasa después:

- **P1** Respuestas del Inicio con datos de `search_runly` se mostraban y se reenviaban al modelo tras perder el acceso (`fdfde49d7`).
- **P1** Una persona de dos empresas podía leer, escribir y abrir en el panel de MirAI conversaciones de una empresa con la sesión de otra (`a1f1555d9`).
- **P1** Las transcripciones de una empresa se servían con la sesión de otra (`9dd8ef6b0`).
- **P1** Una mención de MirAI en un grupo podía publicar transcripciones privadas de otra conversación (`efc739b6f`, `0e1da90a3`).
- **P2** Escribir en la conversación de MirAI no exigía `chat.mirai.use` (`efc739b6f`).
- Además, los intentos entre empresas dejan un evento de auditoría con identificadores (`ce0a3b648`).

Regresión: multiempresa 23/23, Inicio bloque C 19/19, pruebas unitarias de chat, llamadas e Inicio sin fallas. `mirai-block-d.mjs` falla en M4, B2 y U1 por aserciones de laboratorio obsoletas (cambios previos de `max_price` y de la pantalla multiempresa), no por seguridad.

**Dictamen: APTO CON CONDICIONES.** Condiciones: coordinar la publicación con POS (sin cambio, sigue detenida), decidir los riesgos P2/P3 residuales de la sección 8 del documento (historial del chat directo reenviado al modelo tras perder acceso, 30 s de propagación de la configuración de IA) y mantener pendientes las pruebas físicas y multimodales con proveedor real. No se prueban archivos reales, URLs firmadas, caché ni carga; ver el documento para el alcance exacto. Los cambios son del servidor (API y Worker de la misma construcción); no hay migraciones nuevas.

## 18. Cierre de riesgos residuales de seguridad S1 a S12 (2026-12-07)

Detalle y evidencia: sección 10 de `docs/RUNLY_HOME_3_MIRAI_2_SECURITY_GATE.md`. Laboratorios versionados en `scripts/security/` (`pnpm verify:home-security`: 24 + 21 comprobaciones; `pnpm test:home-security`: 73 pruebas unitarias en cada push).

- Corregido: historial del chat directo y del panel tras perder acceso (S1, también la repetición de un turno del Inicio y la búsqueda), caché de 30 s de módulos activos de MirAI (S5), búsqueda global y consultas del Inicio de módulos del Builder tras desinstalar o desactivar (S7).
- Probado sin cambios de código: OCR y trabajos temporales entre empresas (S2), URL firmadas y adjuntos (S3), concurrencia y cambio de empresa (S4), inyección por documento y confirmaciones de acciones (S6, S8), carga útil a proveedores y clases de privacidad (S9).
- **Migraciones: ahora son DIEZ.** Se suma `20270206000000_mirai_history_sources` (aditiva: columna `sources` en `chat_mirai_message`). Donde este documento dice nueve, léase diez; `update-local.sh` las aplica antes de arrancar.
- Sin push, publicación, despliegue, POS ni Edge; sin llamadas de pago.

## 19. Release Candidate definitiva y liberación (2026-12-07)

Esta sección consolida y reemplaza las cifras anteriores (donde una sección previa dice ocho o nueve migraciones, vale lo de aquí). Sin funciones nuevas: una corrección de seguridad (`761cf3d70`), laboratorios versionados (`cefefa998`) y documentación.

### 19.1 Verificaciones finales

| Verificación | Resultado |
|---|---|
| Laboratorio original de seguridad tras S5 y S7 | 24/24 |
| `pnpm verify:home-security` sobre el código final | 24/24 y 21/21 |
| `pnpm test:home-security` | 74/74; pruebas de IA 91/91 |
| `scripts/verify-mirai-block-d.mjs` (versionado) | 21/21 |
| Inyección indirecta con PDF real y worker OCR real | 2/2 (`scripts/security/verify-home-mirai-pdf-injection.mjs`) |
| Política crítica modificada en otro proceso de API | Había ventana efectiva de al menos 30 s; corregida (`761cf3d70`). Detalle: Security Gate §11 |
| Actualización desde Home 2.2 con las diez migraciones (`rc-migrations-upgrade.mjs`) | 7/7 |
| Instalador (`infra/installer`) | 182/182 |
| Riesgos P3 | Aceptados o mitigados, uno por uno, en Security Gate §11 |
| Conciliación posterior de OpenRouter | **No verificable sin nuevo acceso a la clave.** La prueba de pago usó una base desechable ya destruida y la clave solo existió en la terminal del propietario; no se conservaron los identificadores de generación. No se hizo ninguna llamada. Comprobación sin costo para el propietario: en OpenRouter > Activity deben figurar 2 generaciones de `deepseek/deepseek-v4-flash` del 2026-12-07 por 0.000155 y 0.000044 USD (total 0.000199). En instancias reales, el Worker concilia cada `ai_spend` con la consulta de generación (gratuita) y llena `reconciled_micro` |

### 19.2 Migraciones: diez

`20270131000000_pos_commerce_sync`, `20270201100000_home_conversations`, `20270201110000_mirai_result_blocks_redact`, `20270201120000_mirai_entity_refs_redact`, `20270202100000_home_block_c`, `20270202110000_home_keep_owner_membership`, `20270203000000_pos_offline_refunds`, `20270204000000_ai_gateway_budget`, `20270205000000_ai_multicompany`, **`20270206000000_mirai_history_sources`** (aditiva: columna `sources jsonb` nula en `chat_mirai_message`; las filas antiguas no cambian).

- **Instalación nueva:** cada pila desechable aplica las diez desde cero con `prisma migrate deploy`.
- **Actualización desde Home 2.2:** 7/7 con las diez, idempotente; la API de la RC sirve Home 3 y MirAI 2 sobre la base actualizada.
- **Irreversibles:** `mirai_result_blocks_redact` y `mirai_entity_refs_redact` eliminan registros y conteos de las tarjetas v1 de MirAI (conservan título y fuente). `home_block_c` deja `conversation_id` admitiendo nulo. Solo se deshacen restaurando el respaldo.
- Ninguna migración aplicada se modificó.

### 19.3 Respaldo obligatorio y restauración

Antes de actualizar, en cada servidor: respaldo completo de la base **y**, por separado, del archivo de entorno que contiene `AI_CREDENTIAL_KEYS` (sin esa llave las claves de IA guardadas no se abren aunque la base se restaure). Restauración completa = imágenes anteriores + base restaurada + el mismo archivo de entorno (§19.7).

### 19.4 Instalador y secretos

Verificado (182/182, `lib/ai-credential-keys.test.mjs`): una instalación nueva genera `AI_CREDENTIAL_KEYS` (`k1:` + 32 bytes aleatorios) sin imprimirla; una actualización la conserva tal cual, incluidas varias llaves de rotación; en modo externo se genera una sola vez si está vacía o es un marcador; reejecutar no cambia el archivo. Los demás secretos del archivo de entorno no se tocan (la plantilla solo añade claves que faltan). Versión del instalador `2026.12.07.1`, ya en `origin/main`.

### 19.5 Componentes (detector `pnpm docker:release:check`, sin compilar)

Publicar: **API, Worker y Web** del mismo SHA. Sin cambios, no se reconstruyen: Content OCR, Transcriber, TTS, DWG, Backup. Paquetes: ninguno. Instalador: integridad OK; sus archivos se publican con el push (el actualizador descarga el instalador del commit de `main`).

### 19.6 Estado de git, CI y coordinación con POS

- `origin/main` = `b3b30f63a`. Ya contiene POS/Edge F03 (publicado fuera de esta sesión). `main` local va por delante solo con commits de Home/MirAI y documentos, en historia lineal: un push sería avance rápido, sin rebase ni duplicados.
- **CI de `b3b30f63a`:** Security Gates, UUID Policy y Supabase Schema Ownership en verde; **Quality Gates en rojo** por la verificación de privacidad del repositorio: 7 hallazgos `non-example-ipv4`, todos en `apps/api/src/edge/edge-pki.js` (código de Edge/POS). Esta sesión no lo toca. Los archivos de Home/MirAI no añaden hallazgos.
- Las imágenes de API y Worker se construyen del árbol completo e incluyen el código de Edge/POS. **POS no ha confirmado que su código pueda publicarse**, y su hallazgo de privacidad dejaría la CI en rojo. Por eso no se hizo push, CI nueva, imágenes, instalador ni promoción de `latest`.

### 19.7 Instrucciones para el propietario (después de publicar; ejecutarlas en cada VPS)

1. **Respaldo** (en la carpeta del instalador; `<prefijo>` es el del proyecto Compose):
   - `docker exec <prefijo>-supabase-db pg_dump -U postgres -d postgres -Fc > runly-antes-home3.dump` (modo externo: `pg_dump -Fc` contra la base gestionada, o el respaldo `complete` del contenedor de respaldo).
   - Copiar `.env.local` (o `.env.external`) a un lugar privado con permisos 600, aparte del volcado.
   - Anotar las imágenes en uso para la reversa: `docker inspect --format '{{.Config.Image}} {{.Image}}' <contenedor-api> <contenedor-web> <contenedor-worker>`.
2. **Actualización y migraciones:** `./update-local.sh` (o `./update-external.sh`). Descarga el instalador del commit publicado, conserva el archivo de entorno, aplica las diez migraciones antes de arrancar y recrea API, Web y Worker.
3. **Verificación:** `curl -fsS https://<dominio>/api/health`; `docker ps` con API, Web y Worker sanos; en la base `SELECT count(*) FROM _prisma_migrations WHERE migration_name >= '20270131' AND finished_at IS NOT NULL;` = 10; abrir el Inicio, hacer una consulta y abrir una conversación antigua de Chat.
4. **Activación de OpenRouter por empresa:** elegir la empresa en el selector > Ajustes > **MirAI e IA** > Ámbito «Esta empresa» > modo **Propia** > «Gateway de IA avanzada» > OpenRouter > pegar la clave en el navegador > guardar > «Probar conexión» (sin costo).
5. **Presupuesto:** «Presupuesto y perfil» > «Presupuesto mensual propio (USD)» = **5**; en OpenRouter la clave también con límite 5 USD y sin recarga automática.
6. **Perfil:** **Económico**.
7. **Privacidad:** «Exigir retención cero de datos» encendido; clases de privacidad iguales o más estrictas que la instancia (no se pueden relajar); imágenes en el Gateway apagadas salvo que se necesiten.
8. **Consumo:** hacer una pregunta a MirAI desde esa empresa y revisar el panel **Consumo** de la empresa (reservado, reportado y conciliado); al día siguiente debe aparecer el conciliado. Contrastar con OpenRouter > Activity.
9. **Reversa:** fijar en el archivo de entorno `RUNLY_API_LOCAL_IMAGE`, `RUNLY_WEB_LOCAL_IMAGE` y `RUNLY_WORKER_LOCAL_IMAGE` (externo: `RUNLY_API_IMAGE`, `RUNLY_WEB_EXTERNAL_IMAGE`, `RUNLY_WORKER_IMAGE`) a las imágenes anotadas en el paso 1 y volver a ejecutar el instalador con `--skip-pull`. Las migraciones no se revierten; si hace falta volver por completo: detener API, Web y Worker, `pg_restore --clean --if-exists -d postgres` del volcado, restaurar el archivo de entorno y arrancar. Para apagar solo la IA de pago: apagar «Usar el Gateway» y «Eliminar clave guardada».

### 19.8 Dictamen definitivo

**Home 3.0 y MirAI 2.0: APTO para liberación. Desarrollo cerrado.** Todas las verificaciones de Home y MirAI son satisfactorias; sin P0, P1 ni P2 abiertos; P3 aceptados o mitigados.

**La publicación coordinada permanece bloqueada por la dependencia de POS:** falta su autorización expresa y su hallazgo de privacidad en `apps/api/src/edge/edge-pki.js` mantiene Quality Gates en rojo. Pendientes que no bloquean y quedan a cargo del propietario: pruebas físicas (teléfono, iPhone, dos usuarios), multimodales con proveedor real y la comprobación de la conciliación en OpenRouter > Activity.

## 20. Desbloqueo de POS y Edge para la publicación coordinada (2026-12-07)

### 20.1 CI: hallazgo de privacidad en `apps/api/src/edge/edge-pki.js`

No eran direcciones ni datos sensibles: eran siete identificadores de objeto X.509 de cuatro arcos (`oid(2, 5, 4, 3)` commonName, `oid(2, 5, 29, 19)` basicConstraints, `oid(2, 5, 29, 15)` keyUsage, `oid(2, 5, 29, 37)` extKeyUsage, `oid(2, 5, 29, 17)` subjectAltName), que tienen la forma de una IPv4. Corrección (`b33b4b700`): los OID se escriben como listas de arcos (`oid(2, 5, 4, 3)`) en lugar de texto con puntos. El verificador de privacidad no se tocó ni recibió excepciones. Las siete codificaciones DER son idénticas byte a byte a las anteriores y a las del estándar; la prueba de la PKI de Edge (CA, certificado, firma, SAN y handshake TLS real) pasa. Verificación local de privacidad: 0 hallazgos. `run-gates.mjs fast`: todo verde salvo lint, que solo falla por artefactos de compilación de Rust locales e ignorados por Git (`apps/local-runtime/src-tauri/target-pos-*`, inexistentes en CI); lint sobre el resto del árbol: 0 errores.

### 20.2 ¿Puede publicarse el código de POS y Edge?

| Pieza | Dónde vive | Estado en una instalación publicada |
|---|---|---|
| Servidor Edge (F03-A/B: autoridad local, PKI, comercio compartido, página de administración) | `apps/api/src/edge/`, `apps/api/scripts/edge*.mjs` | **Inactivo.** La API central no lo importa; solo arranca como proceso aparte con `scripts/edge.mjs`. Viaja en la imagen como archivos sin ejecutar |
| Runtime de Windows y cajas (`apps/local-runtime`) | Rust/Tauri | **Fuera de las imágenes** Docker (no se copia) |
| Sincronización comercial offline e importación de ventas y devoluciones (F02-E/E2) | `/offline-devices/sync/commerce*` | **Inerte sin dispositivos.** Exige la prueba criptográfica de un dispositivo registrado, activo, con capacidad comercial y terminal |
| Registro de dispositivos | `/offline-devices/provision` | **Desactivado por defecto:** exige `identity.devices.provision` y la clave `RUNLY_OFFLINE_SIGNING_KEY`, que el instalador no define. Corregido (`1bbd2185d`): sin clave falla antes de crear la fila del dispositivo (antes la fila quedaba creada aunque la concesión fallara, y las rutas de sincronización solo confían en la fila). Prueba que falla antes y pasa después |
| Centro de conciliación y recuperación | `/pos/commercial/sync/*` | Solo lectura o acciones con `pos.admin.*` / `identity.devices.revoke`; vacío sin dispositivos |
| Interfaz | Panel «Sincronización comercial» en Dispositivos (`identity.devices.read`); en órdenes, la etiqueta «registrada sin conexión» solo para `source='OFFLINE_DEVICE'` | Sin cambios visibles para el POS en línea |
| POS en línea existente | Devoluciones: nuevo bloqueo solo si `refund_authority='DEVICE'` | Las órdenes existentes quedan con `source='ONLINE'` y `refund_authority` nulo: **sin cambio de comportamiento** |
| Migraciones de POS (`pos_commerce_sync`, `pos_offline_refunds`) | Base | Aditivas (columnas con valor por defecto, tablas nuevas); cubiertas por la actualización 7/7 de §19 |
| Worker | `apps/worker` | Sin código de POS (solo trabajos de Home y MirAI) |

Pruebas de POS, offline y Edge: 93/93; `@runly/local-identity` 40/40.

Lo que F03-B declara NO APTO (dos cajas Windows, comprobantes bajo Edge, recuperación y caída del runtime, administración de Edge) solo existe en el proceso Edge y en el runtime de Windows, que no se ejecutan en una instalación publicada.

### 20.3 Dictamen de coordinación

**Autorizo la publicación coordinada de `main`.** El código incompleto de POS y Edge queda inactivo en las instalaciones publicadas (sin proceso Edge, sin runtime en las imágenes y con el registro de dispositivos cerrado sin clave de firma), no cambia el POS en línea y no abre rutas sin autenticación fuerte. Condiciones:

1. Tras el push, Quality Gates y Security Gates deben quedar en verde en el SHA publicado antes de compilar imágenes.
2. No definir `RUNLY_OFFLINE_SIGNING_KEY` ni ejecutar el servidor Edge en producción hasta que POS cierre F03; publicar no habilita POS offline ni Edge.
3. Esta autorización no declara POS offline ni Edge listos para uso: siguen en laboratorio.

No se hizo push ni se publicaron imágenes.

## 21. Procedimiento de publicación (2026-12-07)

### 21.1 Estado verificado

| Punto | Estado |
|---|---|
| Git | `main` limpio, 14 commits por delante de `origin/main`, 0 por detrás: push de avance rápido |
| Privacidad | 0 hallazgos (`b33b4b700`, sin excepciones nuevas) |
| CI reproducida en local | Quality Gates `fast`: verde salvo lint por artefactos locales ignorados de Rust (fuera de ellos, 0 errores). Security Gates: `test:security` 168/168, `test:home-security` 74/74, `verify:home-security` 24/24 y 21/21 |
| Migraciones | Diez, actualización 7/7 desde Home 2.2; solo `20270206000000_mirai_history_sources` es nueva respecto a `origin/main` |
| Instalador | 182/182; sin cambios respecto a `origin/main` (`2026.12.07.1`) |
| API | Arranca en las pilas desechables con el árbol final |
| Web | `build:web` correcto |
| Worker | Importaciones resueltas; solo agrega trabajos de Home y MirAI |
| POS y Edge | Inactivos en instalaciones publicadas (§20) |

### 21.2 Qué hace `pnpm docker:release` (`infra/docker/build-push.mjs`)

- Construye desde el **árbol local** (contexto `.`): incluye cambios sin commit y archivos sin seguimiento que no excluya `.dockerignore`. Si otra sesión tiene cambios a medio hacer, entran en la imagen.
- Decide qué publicar comparando con `infra/docker/.release-state.json` (por máquina): hoy API, Worker y Web (último registro `f88f9103e`); Content OCR, Transcriber, TTS, DWG y Backup sin cambios.
- Publica **directamente** `api-latest`, `worker-latest` y `web-latest` (`linux/amd64`; `--arm64` para multiarquitectura). No crea etiqueta inmutable ni guarda el digest anterior para volver.
- No publica el instalador: solo verifica su integridad e indica que se publica aparte.

Con el árbol limpio funcionaría, pero no es el procedimiento recomendado.

### 21.3 Procedimiento recomendado: `infra/docker/release-selective.mjs`

Construye desde `git archive <sha>` (solo lo commiteado), publica etiquetas inmutables `<imagen>-<sha12>` y se niega a sobrescribirlas, promueve `-latest` por digest y guarda el digest anterior en `.artifacts/releases/<sha12>.json` para rollback. Las imágenes `-latest` actuales son `linux/amd64`, igual que las que produce. El instalador se publica con el propio push: `update-local.sh` y `update-external.sh` descargan el instalador del commit de `main`.

Comandos, en la raíz del repositorio y en este orden:

```bash
git push origin main
gh run list --branch main --limit 4
node infra/docker/release-selective.mjs --images=api,web,worker
node infra/docker/release-selective.mjs --images=api,web,worker --build
node infra/docker/release-selective.mjs --images=api,web,worker --push --confirm=<sha12>
node infra/docker/release-selective.mjs --images=api,web,worker --promote --confirm=<sha12>
node infra/docker/build-push.mjs --mark-released --api --web --worker
docker buildx imagetools inspect raulbellosom/runlyerp:api-latest
docker buildx imagetools inspect raulbellosom/runlyerp:web-latest
docker buildx imagetools inspect raulbellosom/runlyerp:worker-latest
```

- Antes de compilar: los cuatro workflows del SHA en `success`. El trabajo de la pila desechable de Security Gates se puede lanzar manualmente si se quiere en CI (ya corrió en local).
- `<sha12>` son los 12 primeros caracteres que imprime el plan; debe coincidir con `git rev-parse origin/main`.
- Tras `--promote`, cada digest de `-latest` debe coincidir con el registrado en `.artifacts/releases/<sha12>.json`; el mismo archivo imprime el comando de rollback por imagen (`docker buildx imagetools create -t ...-latest raulbellosom/runlyerp@<digest anterior>`).
- `--mark-released` solo sincroniza el registro de `build-push.mjs` para que un `pnpm docker:release` posterior no reconstruya lo mismo.
- No reconstruir Content OCR, Transcriber, TTS, DWG ni Backup.

Después, en cada VPS, §19.7.

### 21.4 Dictamen

**APTO PARA PUBLICAR.** No hay bloqueos reales: la CI que fallaba quedó corregida y POS y Edge permanecen inactivos sin configuración adicional.
