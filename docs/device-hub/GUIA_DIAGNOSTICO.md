# Guía de diagnóstico del Device Hub

Para: soporte y administradores. Estado: F04-E (2026-12-12).

## 1. Qué es

Un informe único (`runly.device-hub-diagnostics/v1`) generado por el runtime local de Runly POS a partir de lo que ya tiene guardado y de lo que Windows lista en ese momento. **No abre ningún dispositivo ni transmite ningún byte**: no imprime, no pesa, no abre el cajón, no sondea la red. Requiere `printer.manage`; cada consulta y exportación queda en la auditoría local (`device-diagnostics`).

Se ve en Device Hub, pestaña **Diagnóstico**, y se exporta con el botón "Exportar diagnóstico".

## 2. Contenido

| Bloque | Datos |
|---|---|
| `app` | Versión del runtime, aplicación, identidad de compilación |
| `os` | Familia y arquitectura del sistema |
| `adapters` | Adaptadores disponibles (RAW, GDI, TCP, COM, báscula, pantalla, etiquetas) con nivel `SOFTWARE_VERIFIED` (nunca certificado físico) |
| `systemSeen` | Cuántas impresoras de Windows, puertos COM y monitores ve el sistema (solo cantidades, nunca nombres) y si el sumidero de laboratorio está activo |
| `devices` | Cada dispositivo: tipo, nombre, transporte, perfil, propósitos, capacidades, restricciones, compatibilidad y evidencia (sección 2 de `CONFIGURACION_PERIFERICOS.md`) |
| `queue` | Trabajos en espera, fallidos y con resultado desconocido; acciones de cajón en espera y desconocidas |
| `recentJobs` | Últimos trabajos: tipo, origen, estado, adaptador, bytes y huella SHA-256 (nunca el contenido) |
| `recentErrors` | Últimos códigos de error (sin mensajes libres) |
| `physicallyCertified` | Siempre vacío en F04 |

## 3. Qué nunca contiene la exportación

Dirección IP, puerto, nombre de puerto COM, nombre de monitor o de impresora de Windows, PIN, tokens, texto de bienvenida, textos escritos por operadores, contenido de tickets o etiquetas y códigos de producto. Lo comprueba el lab integrado (paso I3) buscando cada uno de esos valores en el archivo exportado.

## 4. Cómo leerlo

| Síntoma | Qué mirar | Acción |
|---|---|---|
| "No imprime" | `queue.jobsUnknown`, `recentErrors`, evidencia `sent` | UNKNOWN: revisar el papel físico y resolver con supervisor (nunca reenviar sin resolver). FAILED con `TCP_CONNECT_*`: red o impresora apagada |
| Impresora Windows desaparecida | `detected: false` | Revisar Windows; Runly no reinstala ni cambia la predeterminada |
| Báscula sin respuesta | estado de la última lectura (`TIMEOUT`, `DISCONNECTED`) | Cable, puerto COM, parámetros de serie según su manual |
| Pantalla del cliente no aparece | `detected` del monitor | Monitor desconectado: se reabre al volver a conectarlo y abrirla desde el Hub |
| Cajón no abre | acciones en `queue`, evidencia del cajón | Cajón depende de su impresora: revisar primero la impresora |
| Lecturas que no llegan | Perfil del lector (pausa máxima) | Repetir el asistente de lector |

## 5. Laboratorio

En labs el informe marca como `simulated: true` el sumidero RAW, los puertos y monitores simulados y los receptores en loopback. Un informe de laboratorio nunca es evidencia física.
