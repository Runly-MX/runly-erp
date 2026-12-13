# Matriz MI01-B

Fecha: 2026-12-13. Todas las filas se ejecutan con código real en proceso, datos sintéticos y proveedores simulados. No certifican UI, cuenta comercial, SQL compartido ni funcionalidades CRUD futuras. Implementaciones: [routing](../../apps/api/src/services/ai/__tests__/mi01b-routing.test.js), [capacidades](../../apps/api/src/services/ai/__tests__/mi01b-capabilities.test.js), [fixtures](../../scripts/mirai-mi01b/scenarios.mjs).

| ID | Escenario obligatorio | Oráculo comprobado |
|---|---|---|
| 01 | Consulta determinista | Backend de Inventario cuenta 10k en una consulta; no router/proveedor |
| 02 | Sencilla Groq | Un envío, completed |
| 03 | Sencilla local | Un envío inicial Ollama, compatibilidad acotada |
| 04 | Avanzada directa | Opt-in + requisito avanzado selecciona gateway sin Groq previo |
| 05 | Contexto Groq insuficiente | Capacidad conocida pequeña descarta Groq antes de fetch |
| 06 | 400 contexto | Groq → gateway compatible, transcript conservado |
| 07 | 400 inválido | Un intento, invalid_request, sin gateway |
| 08 | 413 ambiguo | Un intento, payload_too_large, sin escalamiento |
| 09 | Herramienta no soportada | Error conocido permite candidato compatible |
| 10 | Visión no soportada | Imagen sintética, capacidad y switch de gateway conservados |
| 11 | 429 Groq | Alternativa acotada |
| 12 | 503 Groq | Alternativa acotada y circuito recibe fallo de disponibilidad |
| 13 | Gateway sin saldo | Retorna a destino no pagado por Runly |
| 14 | Mensual agotado | Cero fetch de pago; alternativa autorizada |
| 15 | Entrada acumulada | Cero envíos al agotar el ledger, sin reinicio |
| 16 | Custom sin tools | Pin incompatible rechaza antes del envío |
| 17 | Contexto custom desconocido | Texto simple inicial acotado; capacidad no certificada |
| 18 | Salida máxima insuficiente | Rechazo antes del envío |
| 19 | Override Groq heredado | Contexto falla y pin impide gateway |
| 20 | Proveedor fijado | pinned:true no se ignora ante 503 |
| 21 | Circuito abierto | Plan excluye Groq; runtime real también abre tras tres fallos |
| 22 | Cancelar antes de fallback | Un envío inicial, sin otro destino |
| 23 | Cancelar durante cambio | Señal abortada al refrescar antes de segundo fetch, sin envío adicional |
| 24 | Texto streaming emitido | Se conserva parcial, no segunda respuesta |
| 25 | Tarjeta disponible | Se conserva resultBlock/recordLink tras recuperación |
| 26 | Resultado tool disponible | Mismo tool_call_id y valor exacto en transcript del destino alternativo |
| 27 | Efecto de escritura simulado | Contador de efecto permanece en uno; no acredita CRUD real |
| 28 | Cambio de empresa | Contexto ALS cambia durante primer error, segundo envío bloqueado |
| 29 | Revocación | Guard pasa una vez y después deniega; sin segundo fetch |
| 30 | Documento restringido | documents=local dentro de business chat produce cero envíos externos |
| 31 | Finanzas restringidas | Intersección documents=zdr/financial=local, cero envíos externos |
| 32 | Historial sin procedencia | Contexto falla, expansión externa bloqueada |
| 33 | Costo incierto tras timeout | Gateway agota timeout de transporte, conserva uncertainMicro y spentMicro al pasar a Groq |
| 34 | Concurrencia/retries | Tres invocaciones, una reserva, máximo compartido dos envíos |
| 35 | Ningún proveedor | Cero fetch, provider_unavailable |
| 36 | Reduced explícito | >4k se rechaza aunque se solicite adaptive |
| 37 | Adaptable autorizado | >4k completa sin modificar perfil global ni ledger de operación |
| 38 | Solo otro candidato admite | Groq con ventana pequeña descartado, un fetch gateway |
| 39 | Ningún candidato admite | Entrada mayor que techo ERP, cero fetch |
| 40 | Compactar y recuperar | Instrucciones exactas duplicadas eliminadas, misma serie y respuesta final |
| 41 | Tools dinámicas | Tres schemas tras activación, payload medido y transcript conservado |
| 42 | Empresas distintas | Política custom no amplía instancia, otra empresa mantiene ruta propia |

Adicionales: cinco envelopes de routing para journeys A–E con herramientas backend y muestras acotadas; no prueban interpretación personal/temporal, creación de campos, compras ni lotes reales. Builder + loop Home efectivos prueban contexto adaptable y reduced explícito. Guard scoped prueba cambio de identidad/permisos/membresía. Se prueban snapshots de custom pinned, requisitos de salida/streaming, procedencia desconocida, segundo error de contexto y freshness no verificable.

Resultado consolidado: [mi01b-verification.json](evidence/mi01b-verification.json), 426/426, 52 archivos, sin omitidas, 24 fuentes estables. Las 64 pruebas nuevas están en los dos archivos MI01-B. Se transformaron expresamente expectativas antiguas de paid retries, admisión sin alternativa, tres 400 conocidos y circuito Groq; no se borraron pruebas ni evidencias MI00/MI01-A.
