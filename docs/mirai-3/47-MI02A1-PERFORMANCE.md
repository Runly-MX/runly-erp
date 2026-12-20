# MI02-A1 — Rendimiento del descubrimiento

El laboratorio en memoria compara el registro indexado y una copia histórica del escaneo completo. Ejecuta catálogos sintéticos de 10, 50, 100, 250, 500, 1 000, 2 500 y 5 000 capacidades, una prueba sobre el catálogo real y lotes concurrentes. El estimador es el de MI01 y las cifras dependen de los contratos presentes. [JSON reproducible](evidence/mi02a1-scale-current.json).

| Capacidades | Todos los schemas | Catálogo resumido | Progresivo | Dominio conocido | ResultSet de Inventario |
|---:|---:|---:|---:|---:|---:|
| 500 | 49 494 | 6 371 | 1 110 | 627 | 3 823 |
| 1 000 | 99 097 | 12 847 | 1 110 | 627 | 3 823 |

Las cifras son tokens estimados de los datos de descubrimiento. La exposición inicial añade tres definiciones y 451 tokens estimados. El recorrido progresivo mide tres pasos y un esquema final, con 3 329 bytes a 500 y 1 000. El recorrido sobre un ResultSet usa las acciones y el esquema real de Inventario Home, con 11 467 bytes. Este último informa el costo de pedir un contrato completo en vez de proyectar únicamente la acción seleccionada. El contexto inicial sigue acotado en ambos casos.

A 500 y 1 000, el p50/p95 indexado fue 0,236/0,979 ms y 0,261/1,228 ms. El escaneo histórico dio 3,178/5,121 y 5,990/10,026 ms. Dos comprobaciones de permisos y seis candidatos examinados por búsqueda en ese fixture. La memoria incremental estimada fue 1,5 y 2,9 MiB. El resultado depende de la selectividad de los términos y del proceso Node. La prueba pequeña de 10 capacidades tiene una sola muestra útil. Los lotes concurrentes en memoria miden el event loop, no un servidor multiusuario.

Para un turno, usar hasta cinco candidatos iniciales y solicitar un único esquema. Presupuestar aproximadamente 1 600 tokens para el recorrido sintético completo con definiciones iniciales. Antes de inyectar un contrato real, aplicar la admisión de MI01 al payload final. Una proyección por acción sobre un ResultSet evitaría enviar el contrato entero de Inventario.

PostgreSQL mide aparte el costo de autorización por solicitud, incluyendo membresías, permisos y módulos. La revalidación de filas de un ResultSet sigue en el servicio MI01-C. [Autorización real](evidence/mi02a1-postgres-current.json).

Reproducción local: `node --expose-gc scripts/mirai-mi02a1/perf.mjs --current`. Los generadores `matrix.mjs --current` y `accuracy.mjs --current` producen el inventario y la exactitud de la misma revisión.
