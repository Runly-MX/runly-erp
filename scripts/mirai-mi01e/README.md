# Laboratorio de certificación MI01-E

Ejecutar desde la raíz, con dependencias del monorepo y motores Playwright ya disponibles. Coordinar antes la reserva de operaciones pesadas en `.git/agent-sessions`, medir C/D y la unidad de Docker y conservar al menos el presupuesto indicado en AGENTS.md. No instalar dependencias ni arrancar una segunda infraestructura compartida para usar este harness.

Secuencia:

```sh
node scripts/mirai-mi01e/build.mjs
node scripts/mirai-mi01e/integration.mjs
node scripts/mirai-mi01e/verify.mjs --write
node scripts/mirai-mi01e/gates.mjs
node scripts/mirai-mi01e/gallery.mjs
```

`gates` requiere Gitleaks en PATH, sin omitir el gate si falta. El transporte al engine Desktop usa el helper local existente en modo socket diagnosticado; no abre un Docker TCP listener. Reutiliza las imágenes cacheadas; no descarga ni construye imágenes. El laboratorio nombra y etiqueta sus tres contenedores, red y volumen y los elimina en `finally`, comprobando la retirada. Las credenciales aleatorias viven en memoria, nunca en `.env` ni en evidencias. Los JWT de usuarios se obtienen de GoTrue real mediante login; solo los tokens anon/service pertenecen al bootstrap sintético.

El build de producción y sus archivos temporales viven bajo el registro privado de esta sesión. Se escribe su archivo público runtime-config.js con la configuración local, como en un despliegue, de modo que también los fetch del service worker reciban la configuración correcta. El frontend usa la API completa normal; no se reemplazan autenticación, rutas, permisos ni SQL. La variante de pin en segundo proceso reutiliza una sesión GoTrue real en memoria en un contexto sin service worker y sustituye solo esa configuración pública. El preload de prueba bloquea fetch externo, fija escucha loopback y mide llamadas pg; no forma parte del producto. El simulador HTTP conserva metadatos de herramientas y coincidencias booleanas de credenciales, nunca mensajes, claves ni Authorization.

`integration` sobrescribe exclusivamente los JSON finales MI01-E y las capturas de su galería privada. No modifica evidencias A–D. Un fallo conserva `errors` y retira recursos; una captura antigua por sí sola no acredita una corrida completa. `report.mjs` solo genera documentación si todos los controles de evidencia requeridos pasaron, los tres motores completaron la matriz y la retirada fue verificada. Revisar los informes generados, el candidato y los hashes; no ejecutar el generador como certificación automática de producción.

Para repetir solo la matriz se admite `integration.mjs --browsers-only`; conserva la evidencia de producto/SQL anterior y registra por separado la retirada de ese laboratorio. `--engine=webkit` (o chromium/firefox) es diagnóstico parcial: el generador exige los tres motores y el cambio UI de empresa, por lo que una corrida de un solo motor no certifica la matriz completa.

Tras revisión visual, conservar HTML/manifest/capturas y un ZIP fuera de Git. Retirar solo build/cache de esta sesión después de preservar la evidencia. No tocar limpiezas históricas bloqueadas, archivos personales ni laboratorios ajenos. El kit no publica, no hace push ni actualiza ninguna instancia.
