# Runly MCP 2.0 — candidato y liberación M11–M14

Actualización al 2026-12-13: **candidato publicado, CI de release fallida; NO APTO para avanzar a imágenes**. [Resultados exactos, diagnóstico y plan](RUNLY_MCP_RC1_CI.md). Piloto y clientes comerciales siguen pendientes. No hay autorización de builds, promoción o producción. Esta entrega no abre otra fase funcional.

## Candidato y componentes

Base de producto propuesta: `6ccfbb494dd4df6e0243d0513f56272d32050843`, versión de MCP `2.0.0-rc.1`. No cambia la versión general del ERP. Contiene la entrega M09–M10 y la corrección acotada del puente del laboratorio. El Installer de esa base es `2026.12.11.1`, contrato `studio-realtime-1`; el motor requiere `entityIntelligence: 1` para módulos nuevos compilados con esta capacidad.

Tras fetch inicial, `origin/main` era `6c6df357f1119921d8e8ca75c3eb9c42dad2a124`. El rango propuesto para publicar el producto tiene cuatro commits: `f95bb0418`, `5def8262c`, `8a1e22cf7` y `6ccfbb494`. Los commits posteriores de MirAI y la documentación operativa local no se incorporan silenciosamente al artefacto. Revisar de nuevo el remoto y el rango antes de cualquier push; rechazar divergencia y nunca forzar.

Durante una verificación local, una fixture heredó indebidamente contexto Git y produjo `e051624c2`, ajeno al candidato. La configuración fue restaurada y los cambios administrativos se conservaron mediante el commit de su sesión `a21f3f441`; `c6aecfdec` confirmó un árbol idéntico sin escribir archivos. No se reescribió historia ni se utilizó reset. Las pruebas posteriores no heredan ese contexto. Este incidente no está en la base de producto propuesta.

| Componente | Acción necesaria |
| --- | --- |
| API + paquetes module-engine/compiler/SDK | Reconstruir desde el SHA aprobado: incluye discovery, contratos, validación, gateways y operaciones. No basta modificar descriptores del conector. |
| Content worker | Proveer imagen compatible, fijada por digest y escaneada. El piloto no tiene proceso ni heartbeat; OCR nuevo no funciona por migrar tablas. |
| Web | Verificar/reconstruir la revisión de aprobación y administración compatible; la imagen observada carece de etiqueta de fuente, por lo que no se presume equivalencia. |
| Worker general | No recibió funcionalidad MCP en el rango propuesto. Conservar solo tras verificar contrato y compatibilidad; si no se demuestra, incluir su imagen del mismo SHA en el plan aprobado. No confundir con content-worker. |
| DB/Storage | Conservar datos y servicios. Las migraciones MCP/Content solicitadas aparecen aplicadas; comparar el historial completo antes de actualizar. Storage observado es anterior al laboratorio y necesita smoke/ACL propios, sin reemplazo automático. |
| Installer | Fijar `RUNLY_INSTALLER_REF` y digests aprobados. No seguir `main` o tags móviles durante la certificación. No reconstruir auxiliares ajenos a esta entrega. |

El plan selectivo existente usa `git archive <SHA>` y tags inmutables. Los builds no se ejecutan desde el árbol de trabajo compartido. Las dependencias y lockfile de la base no se modificaron en esta preparación. El catálogo candidato tiene 74 herramientas; las entidades RME3 nuevas no añaden una herramienta por entidad.

## Seguridad y gates

[Auditoría actual](RUNLY_MCP_FINAL_SECURITY.json): `pnpm audit --prod --json`, 0 críticas, 22 altas, 5 moderadas, 1 baja. Son conteos del registro, no de un escaneo de imagen; 27 advisories únicos pueden afectar varias versiones. La clausura exacta del runtime API comprende 1,007 snapshots, opcionales incluidos.

- `uuid`, `deepmerge-ts` y `glob` permanecen incluidos en runtime. Revisar respectivamente el uso de v3/v5/v6 con buffer externo, grafos recursivos en la configuración Prisma y glob con exclusiones absolutas y directorio con llaves. El intake documental acotado no se utiliza como configuración ejecutable ni búsqueda arbitraria del filesystem. No se marca el paquete corregido por no identificar una ruta alcanzable en MCP. Fuentes: [uuid](https://github.com/advisories/GHSA-w5hq-g745-h8pq), [deepmerge-ts](https://github.com/advisories/GHSA-ggr8-5vv4-36mx), [glob](https://github.com/advisories/GHSA-c6wh-w8c3-cv3g).
- Fabric, image-size, KaTeX y tar pertenecen a otras clausuras de frontend/build/instalación. Eso no certifica el artefacto Web: conservar la revisión de sus parches y rutas específicas. [Fabric SVG](https://github.com/advisories/GHSA-hfvx-25r5-qc3w). No introducir overrides generales ni actualizar dependencias sin un bloqueo demostrado y regresión dirigida.
- Antes de promover: SBOM y escaneo actuales de **cada imagen concreta por digest**, incluyendo paquetes OS y Python del content-worker. Un SBOM de lockfile es inventario de fuente, no una imagen escaneada. No hay resultados nuevos de imagen mientras no se construya el candidato autorizado.

Las 565 comprobaciones M09–M10 son evidencia previa, separada de CI. Se reutilizan solo componentes sin cambios. Los gates exactos de release son Quality `release` con comparación de suite completa, Security con sus comprobaciones de aislamiento, UUID y schema ownership, privacidad/Gitleaks, políticas de dependencias, ESLint, company scope, pruebas MCP/OAuth/SDK/Inspector y escenarios reales dirigidos. No existe un script/configuración de typecheck en el proyecto JavaScript consultado; registrar esa ausencia, sin inventar un pase de TypeScript.

La primera ejecución de gates sobre la extracción de Git aprobó los siete gates estáticos y falló contratos por resolución de dependencias y contexto de fixture. No es una CI verde. Los 108 contratos se repitieron correctamente sobre la instalación existente; la CI aislada del SHA propuesto sigue siendo necesaria. Los detalles finales y sus límites se registran en [estado de release](RUNLY_MCP_FINAL_STATUS.json).

## Rendimiento acotado

[Mediciones consolidadas](RUNLY_MCP_FINAL_PERFORMANCE.json), con origen explícito. Las operaciones de 165 altas, actualización, 1,000 por lotes, selección de 10,000, PDF de Compras y reporte de Flota tienen datos históricos; no se presentan como mediciones nuevas del piloto. La aceptación RME3 verificó lotes de 200, pero requiere contadores actuales de coste para el RC. El flujo transversal registra 6,302 consultas y unos 5.5 segundos localmente. El escenario de 1,000 puede superar 900 MiB de RSS del proceso.

Estos datos justifican medir headroom real y usar inicialmente **un lote o plan masivo activo por vez**, lotes de hasta 200 y los límites existentes de selecciones. Es una condición operativa de certificación, no un limitador nuevo implementado por este documento. No certifica carga concurrente del piloto ni una ausencia general de saturación. No elevar presupuestos ni reintentar efectos inciertos para mejorar métricas.

## Estado observado del piloto y clientes

El propietario ejecutó diagnósticos de solo lectura en su terminal autorizada. Se conservaron privadamente los digests anteriores de API, worker, Web y Storage; no tienen etiqueta OCI de revisión, por lo que no se atribuyen a un SHA. Observaciones:

- 338 migraciones, ninguna incompleta; los dos historiales MCP y los doce de Content consultados aparecen terminados.
- API habilita MCP y configura sus URLs; anuncia **67 herramientas**, frente a 74 del candidato.
- No hay contenedor de contenido, credencial/URL configuradas para él ni worker registrado con heartbeat reciente.
- No existe una empresa habilitada con nombre exacto `E2E`; crear una empresa sintética aislada y registrar su ID antes de probar.
- Runly Aero visible en esta conversación tiene **64 herramientas**. Es metadata del cliente, no un `tools/list` autenticado del candidato. No se modificó esa conexión.

La búsqueda de directorio de plugins no devolvió una entrada Runly administrable. No se inventa una modificación de catálogo mediante ese resultado. Crear/refrescar la conexión de prueba por la interfaz autorizada, completar OAuth y verificar herramientas/schemas/allowlist actuales. [Estado de conectores](RUNLY_MCP_FINAL_CONNECTORS.json).

## Publicación, actualización y reversión

El push exacto siguiente y sus gates fueron autorizados y ejecutados; sus resultados están en el informe RC1 enlazado. Los comandos de **build, publicación/promoción de imágenes y actualización permanecen sin ejecutar y sin autorización**. Antes de esas acciones se requiere un candidato con gates aprobados. Producción y tags `latest` requieren otra autorización explícita.

```powershell
# Publicar exclusivamente el candidato revisado, nunca HEAD por conveniencia.
git fetch origin --no-tags
git log --oneline origin/main..6ccfbb494dd4df6e0243d0513f56272d32050843
git push origin 6ccfbb494dd4df6e0243d0513f56272d32050843:refs/heads/main
# Verificar después que cada ejecución de Actions tiene ese head_sha exacto.
```

Ejecutar Quality Gates con `tier=release, full_suite=true` y Security Gates con `disposable_stack=true` sobre ese SHA publicado; no atribuirle un resultado de otro commit. Conservar URLs, estados y jobs omitidos. No construir/promover si falla un gate aplicable.

```powershell
$env:RELEASE_SHA='6ccfbb494dd4df6e0243d0513f56272d32050843'
node infra/docker/release-selective.mjs --images=api,web,content-worker --ref=$env:RELEASE_SHA
# Tras presupuesto, BuildKit/GC y autorización del build:
node infra/docker/release-selective.mjs --images=api,web,content-worker --ref=$env:RELEASE_SHA --build
# Solo tras escaneo y revisión, publicar tags inmutables; no mover latest.
node infra/docker/release-selective.mjs --images=api,web,content-worker --ref=$env:RELEASE_SHA --push --confirm=6ccfbb494dd4
```

Incluir worker general únicamente si lo exige la revisión de compatibilidad. Antes de construir, confirmar plataforma del piloto, espacio de workspace/temporales/Docker, presupuesto, constructor existente y su GC. La API Windows de Docker estuvo bloqueada y otra sesión posee el laboratorio: no reiniciar ni evadir el constructor mientras esté reservado. El presupuesto debe cubrir imágenes, SBOM, base del scanner y temporales; ninguna instalación o build está autorizado solo por mostrar el plan.

Después del build, generar SBOM y escaneo por digest con el scanner aprobado; comprobar etiqueta de SHA y contrato. El análisis reproducible del lockfile admite inventario de fuente:

```powershell
node scripts/check-mcp-pilot-reachability.mjs $env:RELEASE_SHA --audit=<audit-prod.json> --output=<security.json> --sbom=<source.cdx.json>
```

En el **directorio de la instalación piloto**, con configuración y respaldo operativos privados, fijar las imágenes a `registry.example/runly@sha256:<digest-aprobado>` mediante los nombres reales del Installer: `RUNLY_API_IMAGE`, `RUNLY_WEB_EXTERNAL_IMAGE`, `RUNLY_WORKER_IMAGE` y `RUNLY_CONTENT_WORKER_IMAGE`. Preservar el digest del worker general si se reutiliza. Establecer `RUNLY_CONTENT_MODE=local`, CPU/memoria revisadas, backend y política HEIC del artefacto certificado. El Installer genera y conserva el token privadamente; no pegarlo en chat. Mantener transformaciones de imágenes desactivadas donde lo exige la política vigente.

```bash
# SOLO después de aprobar digests, migraciones, compatibilidad y ventana del piloto.
export RUNLY_INSTALLER_REF='<SHA-completo-aprobado>'
# Las variables de imagen anteriores proceden del inventario privado aprobado.
bash ./update-external.sh
```

El updater existente refresca Installer, migra, siembra y recrea servicios; no es un comando limitado a cambiar el API. Revisar su alcance y la configuración local antes de autorizarlo. `pilot-database.mjs` permite repetir el diagnóstico redaccionado desde el API. Verificar JSON real de salud, API interna correcta, Storage autenticado/ACL, heartbeat/capabilities del worker, políticas de la empresa, motor RME3 y catálogo autenticado de 74 herramientas. Un 200 de la SPA no es health del API.

Para revertir: detener nuevas propuestas del piloto y conservar claims, recibos y auditoría; restablecer los digests/configuración anteriores mediante el Installer compatible. Conservar migraciones aditivas, DB, índices y originales. **No volver a código que redistribuya operaciones inciertas**: si el código anterior no entiende sus tombstones, mantener MCP del piloto deshabilitado hasta revisión. No borrar estados para forzar retry ni hacer down/drop de migraciones. Verificar API/worker/Web/Storage y Runly Aero tras la reversión. No promover `latest`, purgar Docker ni borrar recursos compartidos.

La publicación comercial requiere después los ocho escenarios del [kit final](RUNLY_MCP_FINAL_ACCEPTANCE.md). [Guía práctica](RUNLY_MCP_CHATGPT_GUIDE.md). La [matriz M09–M10](RUNLY_MCP_M09_M10_COVERAGE.md) y [contratos exactos](RUNLY_MCP_M09_M10_CONTRACTS.json) continúan siendo el catálogo técnico; los estados local/comercial/publicado/desplegado deben distinguirse en el dictamen.
