# Recursos y cierre administrativo MI01-E

Fecha: 2026-12-13 (México). Validación técnica terminada; **cierre administrativo pendiente de limpieza manual**. La revisión automática rechazó la eliminación recursiva de los temporales propios `mi01e-build` y `mi01e-work` con el motivo literal «blocked by policy». No se ejecutó la eliminación ni se reintentó por otro shell, script, herramienta o ruta. No se solicita autorización de despliegue.

| Recurso | Estado y tamaño |
|---|---|
| PostgreSQL 18, GoTrue, Storage | Imágenes cacheadas reutilizadas; ninguna construida ni descargada. Tres contenedores por iteración secuencial, retirados con comprobación 404. No servicios propios activos al final |
| API nativa, segundo proceso API, Vite preview, motores de navegador | Iniciados exclusivamente para el laboratorio y cerrados. Verificación posterior sin procesos Node con el comando de esta sesión |
| Red y volumen Storage | Uno por laboratorio secuencial, identificados por sesión/commit/finalidad/vencimiento y retirados. Sin volúmenes ni redes propios abandonados |
| DB sintética final | 63 149 759 bytes por pg_database_size antes de retirar el laboratorio; mcp_state físico final en el JSON de recursos. No es tamaño de imagen ni espacio recuperado por Windows |
| `.git/agent-sessions/mi01e-build` | **Conservado por bloqueo de política**, 1 804 archivos, 126 955 415 bytes lógicos. Incluye la configuración pública sintética del laboratorio; regenerable, no necesario para conservar los resultados |
| `.git/agent-sessions/mi01e-work` | **Conservado por bloqueo de política**, 838 archivos, 116 730 149 bytes lógicos. Caché Vite y carpeta de módulos aislados; regenerable |
| Total regenerable bloqueado E | **243 685 564 bytes lógicos**, pendiente de retirada manual. No volver a ejecutar un build que vacíe estos destinos como alternativa al rechazo |
| Galería de revisión | 28 PNG reales y HTML/manifest; 3 386 567 bytes antes de añadir los informes. Evidencia final solicitada, se conserva |
| ZIP de revisión | Fuera de Git, bajo el directorio hermano de artefactos del proyecto. Contiene galería, informes y JSON; conservar para revisión, sin build/caché ni sesiones/credenciales |
| Código, JSON y Markdown finales | Versionados por su valor de reproducción y auditoría. Ningún dato empresarial privado incorporado |
| Herramientas | Dependencias, Playwright y Gitleaks ya existentes reutilizados; sin instalación, duplicación de node_modules ni modificación de herramientas ajenas |
| Recursos compartidos | Collabora/BuildKit observados, sin reinicio ni eliminación. Sin mantenimiento de Docker/WSL, compactación, purga o traslado de almacenamiento |

Hubo iteraciones de diagnóstico y fallos del harness, no solo una ejecución exitosa. Sus contenedores/redes/volúmenes se retiraron; una interrupción temprana del bridge se atendió exclusivamente por etiqueta de propietario y se corrigió el manejo del reset. La evidencia final corresponde a la última corrida íntegra sobre `656c161ecb0c8748fe06fcdf5207e51a13b08d36` y el build limpio de ese SHA. La matriz final incluyó los tres motores, renovación real Firefox y cambio UI de empresa. Los registros de recursos de diagnósticos anteriores quedan identificados separadamente y no sustituyen esa corrida.

Los temporales de fases C/D/M06 rechazados anteriormente siguen separados y **no se reintentaron**. En particular, las mediciones históricas C (53 101 987 bytes más 105 490 de intermediarios) y D (54 283 350 bytes lógicos) no son bytes creados ni liberados por E.

Espacio libre Windows observado:

| Unidad | Inicial sesión, bytes | Final tras laboratorios, bytes |
|---|---:|---:|
| C | 401 951 653 888 | 400 522 268 672 |
| D | 349 867 749 376 | 349 377 122 304 |

Docker/WSL usa C. Se comprobó el presupuesto antes de las operaciones pesadas; ambas unidades permanecieron ampliamente sobre los umbrales de AGENTS.md. Estas diferencias incluyen actividad compartida y no se atribuyen como consumo exclusivo de esta tarea. No se midieron bytes exclusivos de capas Docker frente a capas compartidas, ni espacio recuperado físicamente por Windows. Retirar datos de un contenedor o dentro del VHDX no equivale a compactar el VHDX ni a devolver esos bytes a C.

La reserva de infraestructura se libera tras la retirada verificada. No habrá nuevas operaciones pesadas de esta sesión. La condición administrativa de limpieza manual permanece abierta y debe entregarse a la siguiente sesión junto con los directorios exactos anteriores.
