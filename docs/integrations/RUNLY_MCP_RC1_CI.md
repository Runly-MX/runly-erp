# MCP 2.0.0-rc.1 — publicación y CI del candidato autorizado

Fecha: 2026-12-13. **Código publicado; candidato NO APTO para avanzar a imágenes.** [Evidencia estructurada, fallos y diagnóstico](RUNLY_MCP_RC1_CI.json).

## Publicación exacta

Se actualizó la referencia remota y se comprobó nuevamente `origin/main = 6c6df357f1119921d8e8ca75c3eb9c42dad2a124`. El rango contiene exclusivamente `f95bb0418`, `5def8262c`, `8a1e22cf7` y `6ccfbb494`. Se verificó la relación de ancestro y se publicó explícitamente:

`6ccfbb494dd4df6e0243d0513f56272d32050843:refs/heads/main`

El push fue **fast-forward**, sin force, reset ni reescritura. La lectura posterior del remoto confirmó ese SHA completo. No se publicó el HEAD local ni los commits posteriores de MirAI o de preparación documental.

## GitHub Actions

Todas las siguientes ejecuciones terminaron y se comprobaron con `head_sha = 6ccfbb494dd4df6e0243d0513f56272d32050843`.

| Ejecución | Disparo / alcance | Resultado |
| --- | --- | --- |
| [Quality release](https://github.com/Runly-MX/runly-erp/actions/runs/49156667351) | Manual: `tier=release`, `full_suite=true`; ambos argumentos confirmados en el log | **FAIL** |
| [Security integral](https://github.com/Runly-MX/runly-erp/actions/runs/49156670693) | Manual: `disposable_stack=true` | **FAIL** |
| [UUID Policy](https://github.com/Runly-MX/runly-erp/actions/runs/49156645534) | Push | **PASS** |
| [Schema Ownership](https://github.com/Runly-MX/runly-erp/actions/runs/49156645616) | Push | **PASS** |
| [Quality fast](https://github.com/Runly-MX/runly-erp/actions/runs/49156645692) | Push; no sustituye release | **PASS** |
| [Security suites](https://github.com/Runly-MX/runly-erp/actions/runs/49156645669) | Push; laboratorio omitido por condición del workflow | **PASS**, alcance parcial |

Quality release aprobó ESLint, privacidad, company scope, dependencias, UUID, schema ownership, guardas de rendimiento de fuente, contratos dirigidos, build Web y suites de seguridad. Fallaron la guarda del bundle y la regresión completa. Security manual aprobó sus suites, incluida autorización unitaria Home/MirAI; falló el arranque del laboratorio. **PostgREST y el gate integrado de Home/MirAI quedaron omitidos**, no aprobados.

La suite completa reportó **7,905 pruebas: 7,795 aprobadas, 27 fallidas y 83 omitidas**, con 29 nombres de fallo distintos al incluir agregados y archivos fallidos. No se alteró su baseline vacía. El JSON conserva todos los nombres. El workflow no retiene el TAP íntegro de cada lote; no se inventan causas particulares para errores que no mostró.

Los hallazgos corresponden al árbol completo del SHA autorizado; no se atribuyen automáticamente a sus cuatro commits pendientes ni a otra sesión. Un defecto anterior que sigue presente también debe resolverse para aprobar la release.

Gitleaks tiene la comprobación local previa sobre el índice exacto del candidato: 9,811 archivos, cero hallazgos. No existe un job separado de Gitleaks en estos workflows; no se atribuye ese resultado a CI. Las 565 comprobaciones anteriores y las pruebas locales posteriores conservan su alcance propio. El workflow manual de publicación de paquetes npm no se activó: esta autorización no publica paquetes ni requiere distribuir por npm los paquetes incluidos en el API.

## Diagnóstico y bloqueos

| Hallazgo | Evidencia / clasificación | Corrección mínima requerida antes de otro candidato |
| --- | --- | --- |
| Arranque del laboratorio Security | `docker compose up` termina con código 1 antes de las comprobaciones. La fixture impone `pull_policy: never` y el runner limpio no precarga las imágenes. El stderr concreto quedó en `startup.log` privado del runner, sin artefacto publicado. **Bloqueo de infraestructura CI**; no prueba que RLS o cuarentena hayan pasado. | Precargar las imágenes exactas de la fixture y conservar diagnóstico acotado/redaccionado; ejecutar los dos gates omitidos. No relajar aislamiento ni cambiar a una DB real. |
| Bundle del login | 548.7 KB gzip, dentro del presupuesto de 580 KB, pero aparece la firma `AnimatePresence` de la guarda `motion/react`. **Bloqueo de rendimiento**. | Inspeccionar la clausura de imports y corregir la carga anticipada o demostrar un detector preciso no vacío. No aumentar presupuesto ni desactivar la guarda. |
| Auditoría de invitados de Inventarios | Reproducidas dos pruebas sobre el candidato congelado: altas/cambios ya no llegan al decorador `createGuestAuditBridge.logAndPublish`. Los colectores transaccionales guardan directamente la auditoría. **Regresión de atribución del actor**, aunque otras comprobaciones de área sigan rechazando escrituras indebidas. | Aplicar la transformación del invitado antes de persistir dentro de la transacción, conservando publicación posterior al commit. Verificar metadata del actor duradera y aislamiento; no sacar auditoría de la transacción para hacer pasar el mock. |
| Fechas LMS | Bajo host UTC, una evaluación de México muestra 15:00 en vez de 09:00. `Intl.DateTimeFormat` combina estilos con `timeZoneName`, cae al catch y usa zona del host. **Defecto de producto reproducido**. | Opciones Intl válidas que conserven la zona explícita y regresión multizona. |
| Clave ausente del scaffold | `moduleSlug` ejecuta `split` sobre clave ausente antes de devolver errores normales. **Defecto de validación reproducido**. | Rechazar la entrada antes de derivar identificadores; mantener el test de dato inválido. |
| Tres tests de Dockerfiles | El parser exige `FROM node:22-alpine AS deps` sin digest; los Dockerfiles fijan `@sha256` y la expresión devuelve null. **Tests obsoletos**, reproducidos. | Reconocer y verificar la base fijada por digest; conservar los asserts de manifests y etapas compartidas. No quitar el pin. |
| Contrato del motor | El test omite la capacidad intencional `entityIntelligence: 1` en su lista esperada. **Expectativa obsoleta**, reproducida. | Actualizar la expectativa explícita y mantener las validaciones de versión. |
| Prerrequisitos de navegador y SDK | Hay pruebas Playwright sin instalación explícita de navegadores; el test de empaquetado requiere build previo del SDK y reproduce ausencia de `dist/react/index.js`. | Preparar navegadores, bibliotecas OS y build del SDK antes de los tests correspondientes. No declarar todos los fallos de navegador resueltos sin rerun. |
| Driver nativo descubierto como test Node | Exige nombres de targets Rust; el descubrimiento global lo invoca sin argumentos. | Un gate explícito con sus prerrequisitos y targets; no eliminar cobertura sin ejecutarla por su vía correcta. |
| Edge y otros casos de navegador/Atlas | Los tests Edge de backup y grant pasan en reproducción dirigida Windows, pero fallaron en CI. Los demás nombres permanecen registrados. **Causa aún no cerrada en Linux**. | Conservar TAP acotado y reproducir el entorno Linux. No aceptar una excepción general ni incorporar fallos a la baseline para obtener verde. |

La reproducción dirigida fue diagnóstica: 62 comprobaciones, 53 aprobadas y nueve fallidas, sobre archivos del candidato retenido y dependencias existentes. No reemplaza ni corrige los resultados del runner. No se modificó código del producto, workflows, controles o baseline como parte de esta publicación autorizada. Resolver estos bloqueos exige un candidato corregido y una nueva aprobación explícita de su SHA antes de publicarlo; no se atribuirá una CI futura a este SHA fallido.

## Plan de imágenes, aún no autorizado

Plataforma confirmada por el propietario: **Linux/amd64**. Reconstruir desde el SHA que resulte aprobado tras corregir los gates:

1. **API**, con module-engine/compiler y servicios del mismo commit; etiqueta OCI de fuente y contrato verificables.
2. **Web**, para mantener revisión de login, runtime y aprobaciones coherente; comprobar URL efectiva de la instancia en el smoke.
3. **Content Worker**, con dependencias, binarios y modelos fijados por checksum; es un componente ausente en el piloto.

Conservar el **worker general** por su digest anterior registrado privadamente: el propietario confirmó `studio-realtime-1` y `node-1`. Ejecutar smoke de compatibilidad con el API actualizado. Si falla, revisar y autorizar su sustitución por separado. No reconstruir ni actualizar Storage, Supabase, Collabora, transcriber u otros auxiliares sin un motivo demostrado.

Usar el constructor existente `runly-multiplatform`, una imagen por vez, sin otro laboratorio local simultáneo. El flujo existente `release-selective.mjs` obtiene la fuente mediante `git archive <SHA>`; nunca usar el working tree compartido. Registrar digests, SBOM y escaneo por imagen antes de pedir promoción o despliegue. No hay digest nuevo mientras no se construya.

### Presupuesto propuesto

| Concepto | Reserva incremental |
| --- | --- |
| Imágenes finales API + Web + Content | 4 GiB |
| Etapas, paquetes y caché de compilación | 14 GiB |
| Scanner, bases de vulnerabilidades y SBOM | 2 GiB |
| Fuente y evidencia acotada | 1 GiB |
| Margen | 4 GiB |
| **Total** | **25 GiB** |

Es un presupuesto de parada/revisión, no una medida de bytes nuevos ya construidos. Referencias de imágenes locales previas: API alrededor de 1.82 GB, Web 0.30 GB y Content 0.97 GB lógicos; capas compartidas y tags duplicados impiden sumar esas cifras como uso físico exclusivo.

Lectura de BuildKit: caché 53.57 GB; máximo 100 GB, reserva 10 GB y mínimo libre 202 GB; fuentes/cachemount limitados a 512 MB por 48 horas. El presupuesto cabe sin purga global ni otro constructor. Volver a medir espacio y GC antes de ejecutar. Windows tenía aproximadamente 373 GiB libres en C y 325 GiB en D durante este paso; otra sesión continúa usando recursos.

El motor local ofrece cuatro CPU y 5,161,996,288 bytes de RAM, unos 4.81 GiB. Se recomiendan **8 GiB** para reducir riesgo durante compilaciones nativas; cualquier cambio de RAM/reinicio requiere autorización y coordinación separadas. No ocultar una limitación de memoria aumentando concurrencia. La reserva pesada de MirAI se respeta.

El piloto tiene 145 GiB libres según el propietario. Reservar inicialmente **10 GiB** para pull, coexistencia de imágenes anteriores, Content y temporales, además del crecimiento de originales sintéticos. Los builds se planifican fuera del piloto; conservar los digests de reversión y nunca deducir espacio Windows recuperado a partir de una eliminación lógica dentro del VHDX.

## Empresa E2E y OCR del piloto

- Crear una empresa sintética habilitada y registrar su ID real: el diagnóstico encontró cero empresas habilitadas con nombre exacto `E2E`. Conceder membresía y permisos específicos para los módulos de los ocho escenarios; no otorgar acceso global como sustituto de ACL.
- Usar una conexión de prueba independiente y consentimiento limitado a esa empresa. Conservar Runly Aero y su grant. Confirmar 74 herramientas y schemas/allowlist actualizados; el API observado ofrece 67 y esta conversación conserva metadata de 64.
- Fijar el digest aprobado de Content y habilitar el modo existente `RUNLY_CONTENT_MODE=local`. El Installer genera/conserva el token privadamente; no compartirlo. La variable `RUNLY_CONTENT_API_URL` corresponde al **worker**, apuntando al API por red privada; no es obligatorio que exista en el entorno del API.
- Mantener el worker sin credenciales DB/Storage ni salida a Internet, root de solo lectura, red `content-private`, un CPU, memoria inicial de 1 GiB y tmpfs de 256 MiB del contrato existente; logs rotados. Revisar esos límites con las mediciones del piloto.
- Habilitar deliberadamente perfiles de instancia y de la empresa sintética, sin estado OFF/paused ni backfill global; conservar las políticas de las otras empresas.
- Verificar heartbeat `ready` reciente, carga y procesamiento de **una foto nueva**, hash original, OCR/coverage, ACL y recibos. Una tabla migrada, un health de la SPA o un replay del laboratorio no certifica OCR real.
- Completar después el [kit comercial de ocho escenarios](RUNLY_MCP_FINAL_ACCEPTANCE.md), con transferencia e invocación MCP observables. ChatGPT, Claude, piloto y producción mantienen dictámenes separados.

## Recursos y límites de esta autorización

No se construyeron ni promovieron imágenes de release, no se movió `latest`, no hubo despliegue ni modificación de Runly Aero. No se crearon contenedores o volúmenes locales. Solo se consultaron capacidades, imágenes y GC del constructor existente. Los laboratorios de los jobs pertenecen a los runners efímeros de GitHub.

La extracción bloqueada permanece sin cambios: ruta privada registrada, **196,792,112 bytes lógicos**, 9,811 archivos; stream original de Git de 205,015,040 bytes. Continúa disponible para limpieza manual. No se reintentó eliminarla ni se usó una vía alternativa. Se conservan las evidencias mínimas de CI y diagnósticos; no se publican logs completos, credenciales ni datos empresariales.
