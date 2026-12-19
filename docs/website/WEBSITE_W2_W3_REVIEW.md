# Website W2 y W3: entrega local para revisión

## Estado de aceptación

| Área | Estado | Alcance real |
| --- | --- | --- |
| Visual | Verificada en los casos descritos, con límites | Demos en Chromium y WebKit; comparaciones del mismo borrador en Chromium; no dispositivos físicos. |
| Paquete | Candidato local verificado | Atlas 0.12.1 instalado desde el tgz exacto; ESM, CJS, SSR y bundle normal sin alias. Los pins normales permanecen en 0.11.1. |
| Comercial | Pendiente | No se publicó npm, no hubo push, despliegue, DNS ni cobros. Faltan adopción del candidato y el circuito HTTP completo del Hub. |

Atlas fuente: `2f70552ba1a97b092f9811962122f6ce8e31f0a7`.
SHA-256 del tgz: `26d5dd810acac5e94ef6139642a79063ecb3bf9b707006cb22189908ff793b26`.
Los hashes de JS, CJS y CSS instalados están en `results/package-proof.json` del ZIP.
La instalación aislada utilizó pnpm 10.14.0 y Node 22.23.3; el workspace usa pnpm 9.15.0. No se cambiaron sus manifiestos de dependencias ni lockfile.

## Verificación final ejecutada

| Comprobación | Resultado |
| --- | --- |
| Atlas unitarios / lint / build | 355 aprobados; lint y build aprobados |
| Atlas W2/viewport/escala fluida | 19 casos por motor, Chromium y WebKit; negativo W2 incluido |
| Atlas paridad responsive | Siete anchos, fixture sintético y revisión histórica 8; ambos motores |
| ERP contratos dirigidos | 166 aprobados, sin omisiones |
| PostgreSQL desechable | 90 aprobados, sin omisiones; contenedor y red retirados |
| Matriz pública final | Chromium 183, WebKit 182; sin fallos ni 5xx |
| Geometría de acciones esenciales | 364 capturas geométricas reales; sin solapamientos entre acciones y titulares; negativo con CTA solapado detectado |
| Mismo borrador entre cuatro superficies | Nueve comparaciones, sin diferencias mayores de 1 px |
| Estado / accesibilidad dirigida | Tres casos reales de estado y seis de contraste, foco y movimiento reducido |
| Hub normal | 861 aprobados, cinco omisiones; lint y build aprobados |
| Hub candidato aislado | Tres pruebas aprobadas, incluidos catálogos canónico/ERP y muestra 0.11.1 |
| Privacidad | Cero hallazgos en los 59 archivos propios del índice; chequeo global con un hallazgo ajeno en POS |

Las cinco omisiones del Hub normal son los tres casos del perfil candidato, un caso histórico de otro candidato responsive y una prueba de permisos POSIX que no aplica en Windows. El perfil candidato actual se ejecutó por separado. Las omisiones no se suman como pruebas aprobadas.

## Matriz de hallazgos

| Hallazgo | Cambio y evidencia | Estado |
| --- | --- | --- |
| H-1 | Nimbus anterior reproducido con título 64/720 y adorno 200/900; negativo detecta 1284 px. Resolución responsive y viewport real del editor. | Verificado |
| H-2 | Metadatos inmediatos sin reenviar ni reemplazar el documento; permisos, revisión y conflictos en unitarios y PostgreSQL. | Verificado |
| H-3 | Portada preseleccionada si falta `/`; slug independiente; raíz ocupada y creación concurrente rechazadas sin desplazar la portada. | Verificado |
| H-4 | Capas: nombre completo y ruta accesibles, foco y desplazamiento horizontal corregidos; F2 real en ERP. | Verificado en el recorrido y pruebas de Atlas |
| H-5 | Pegar después como hermana; pegar dentro explícito; bloqueo y selección protegidos. Se verifican padre, hijos y orden. | Verificado |
| H-6 | Los 12 convertidores siguen como API; la UI exige `conversionParityVerified` y conserva el bloque original cuando falta paridad. | Limitado: no certificada la paridad visual de los 12 ni las tres variantes de Hero |
| H-7 | Celdas nuevas de texto sin mínimo genérico de 120; los mínimos explícitos y documentos históricos permanecen. | Verificado en Atlas |
| H-8 | Detección incluye ancestros que recortan; selección del bloque y ajuste reversible por dispositivo. Zoom y ancho lógico separados; escala fluida sigue el ancho lógico. | Verificado |
| H-9 | Mis diseños informa ocultación y ofrece conservar o restablecer. Recorrido ERP verifica ambas opciones, deshacer/rehacer y original intacto. | Verificado |
| H-10 | Miniaturas reales; los cuatro modos coinciden en marca, borde y aria-checked. | Verificado en ERP |
| H-11 | `new` reservado en navegación, hooks y API; cero consultas de sitio a `new` en el alta real. | Verificado |
| H-12 | Tildes y mensajes corregidos; publicación del editor no compite con la publicación del borrador guardado. | Verificado en código y recorrido |
| H-13 | Preview del editor separado del preview privado guardado. HTTPS aislado real de laboratorio, cookie Secure/HttpOnly y ruta administrativa 404. Estado sin aislamiento cubierto por contratos. | Verificado; no se relajó el aislamiento |

## Casos adicionales y correcciones encontradas durante la verificación

- Seis sitios: Aurum informativa de control, Aurum ecommerce, Nimbus, Vértice, ocultación intencional separada y Blog con entrada publicada. Aurum utiliza una imagen sintética identificada; los productos y cifras son ficticios.
- Publicación: 182 combinaciones por motor (13 rutas × siete anchos × JavaScript sí/no). Chromium añade el recorrido de catálogo, producto, variante y carrito. Cero 5xx, errores de navegador, imágenes rotas, titulares recortados, desbordamientos mayores de 1 px o enlaces de demo a `#` en la matriz final.
- Nueve comparaciones del MISMO borrador entre lienzo, iframe del editor, preview privado y publicación: tres demos principales a 390, 834 y 1440. Se registran revisión, release, renderer y rectángulos; las diferencias finales están vacías.
- El sellado utilizaba el catálogo antiguo y descartaba estilos nuevos: `website-template-conform.js` ahora usa el mismo catálogo que la validación. El documento original no se reescribe.
- Las referencias `file:` públicas ahora se resuelven al reabrir, con autorización normal de Files. No se amplió el acceso a archivos privados.
- El catálogo público específico de sitio consulta el modo de la versión ACTIVA, no la columna histórica ni el borrador. Cambiar Blog a ecommerce sin activar no expone productos; activar los expone; rollback los retira. El acceso a pedidos anteriores conserva sus permisos y aliases históricos.
- Precio real de catálogo: 1200 → 1400; variante heredada actualizada, variante explícita conservada en 1500; precio restaurado al terminar. Pedido previo ficticio cancelado; ningún proveedor de pagos invocado.
- Tema: primario y escala fluida cambian los elementos que heredan, conservan color y tamaño locales y vuelven al valor anterior con rollback, sin modificar el documento.
- Seis comprobaciones de contraste de CTA (≥4.5), foco visible, Tab y movimiento reducido. No representan una auditoría WCAG completa ni certificación de zoom físico al 200 %.
- Las 105 secciones están clasificadas en `WEBSITE_W3_SECTIONS.md`; las 18 prioridades son hipótesis sin telemetría. Las demos nuevas utilizan composiciones, sin bloques especiales.

## Límites y condiciones de publicación

1. Las conversiones incompletas están bloqueadas en UI. No se afirma equivalencia visual de los 12 convertidores ni de las tres variantes de Hero. Los bloques originales y las APIs permanecen disponibles.
2. `BlogIndexBlock` heredado es un marcador. El Blog mínimo usa un enlace editable a la entrada publicada y declara su índice manual. No se certifica listado automático.
3. El validador real aislado del Hub verifica escritura, validación y reapertura del paquete candidato con catálogos canónico/ERP, `name`, `locked`, tipos inválidos y muestra 0.11.1. No equivale a crear recursos autenticados por HTTP en el Hub ni a importar una composición de Marketplace. Ese circuito no se ejecutó: no estaban disponibles sus servicios locales dedicados (SQL, Auth y correo). No se utilizó una base compartida o remota como sustituto.
4. La suite integral HTTP del Hub no se ejecutó por la misma dependencia. La certificación de adopción y publicación queda pendiente. Los errores iniciales al ejecutar builds normales con el perfil candidato se conservan en la evidencia; la comprobación normal se repite sin ese perfil.
5. Sin JavaScript, el contenido editorial y la entrada Blog se leen por SSR. Catálogo, variantes, formularios y carrito declaran o mantienen su dependencia de JavaScript; no se presentan precios estáticos como prueba de integración.
6. Las imágenes de laboratorio originales se sirven sin transformación: esa instancia no incluye imgproxy. Las peticiones del navegador se transportan a loopback con Host conservado; no se modificó DNS ni la confianza de certificados del sistema.
7. `pnpm check:privacy` detectó un hallazgo en `docs/RUNLY_POS_B319_ISOLATION.md`, cambio ajeno a esta entrega que no se modificó ni incluyó. Se verifica además el índice Git propio, sin omitir el resultado global.
8. Se eliminaron los seis contenedores, tres volúmenes y una red propios; API, web y proxies quedaron apagados. La revisión automática rechazó el borrado recursivo de las carpetas propias verificadas. Por ese bloqueo permanecen el consumidor aislado (337 MB lógicos), la carpeta inactiva del laboratorio (127 MB) y el runtime regenerable (2,4 MB). La limpieza de archivos queda pendiente; no se declara cierre limpio. No se compactó Docker/WSL ni se atribuye ese espacio a bytes exclusivos o recuperados por Windows.

## Reproducción

Los scripts consumen exclusivamente el laboratorio propio descrito en `.git/agent-sessions/website-w3-private/lab.json`. El ZIP no contiene credenciales, certificados ni esa carpeta. Los hosts y UUID de evidencia pertenecen a datos ficticios eliminables; tras cerrar el laboratorio sus enlaces dejan de responder.

1. Atlas: `pnpm lint`, `pnpm test`, `pnpm build`; `node scripts/test-website-w2.mjs` y `node scripts/test-responsive-parity.mjs`. Elegir WebKit con `ATLAS_TEST_BROWSER=webkit` y resolver Playwright mediante `ATLAS_BROWSER_TOOLS` cuando no esté instalado en Atlas.
2. ERP: `node scripts/verify-website-w3-package.mjs` verifica el consumidor aislado instalado; `node scripts/generate-website-block-catalog.mjs --atlas-root=<paquete-instalado> --output=<snapshot-candidato>` genera el catálogo sin tocar los pins normales.
3. ERP: `node scripts/test-website-postgres.mjs --skip-browser` usa un PostgreSQL desechable propio. Los contratos dirigidos incluyen `website-w2-regressions.test.js`, `website-candidate.test.js`, `website-template-conform.test.js` y los de `studio-interchange`.
4. Laboratorio: establecer `RUNLY_ATLAS_EDITOR_ROOT` al paquete instalado; `node scripts/website-w3-lab.mjs`, `node scripts/website-w3-public-proxy.mjs`, `node scripts/seed-website-w3-demos.mjs`. Requiere imágenes locales Supabase ya disponibles y OpenSSL; no construye imágenes Docker.
5. ERP: `node scripts/test-website-w3-ui.mjs`, `node scripts/test-website-w3-surfaces.mjs`, `node scripts/test-website-w3-state.mjs`, `node scripts/test-website-w3-accessibility.mjs`, `node scripts/test-website-w3-demos.mjs`. Repetir demos con `WEBSITE_TEST_BROWSER=webkit`. El script de estado restaura precios y modo y borra su pedido sintético.
   `node scripts/verify-website-w3-geometry.mjs` revisa las acciones estáticas contra los rectángulos capturados y exige que un negativo solapado falle. Los controles internos dinámicos del catálogo y carrito se verifican mediante su recorrido real, sin afirmar cobertura geométrica exhaustiva de ellos.
6. Hub: preparar el candidato con `scripts/prepare-website-editor-candidate.mjs` y el consumidor con `scripts/prepare-website-validator-consumer.mjs`; ejecutar `tests/website-w2-interoperability.test.js` con `WEBSITE_EDITOR_CANDIDATE=true` y `RUNLY_W3_VALIDATOR_ROOT`. Ejecutar `pnpm test` y `pnpm build` SIN ese perfil para verificar la distribución normal.
7. Limpieza: detener los proxies y API propios, solicitar el cierre mediante `lab.json.stop` y comprobar contenedores, volúmenes y red del proyecto registrado. No usar purgas globales ni detener Docker/WSL.

La evidencia final se ensambla con `scripts/build-website-w3-review.mjs`. `index.html` funciona desde disco y no requiere estos servicios.
