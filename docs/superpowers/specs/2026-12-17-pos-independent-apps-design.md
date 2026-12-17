# Runly POS independiente y apps (Entrega 4: F06/F07)

Estado: aprobado por el propietario (autorizacion de ejecucion continua, 2026-12-17). Base: `94aec06e1`, seccion 18.20 del registro de continuidad (`RUNLY_COMMERCE_F05C0_UNITS_WEIGHTED_SALES.md`), plan maestro 8.8 y 8.9.

## 1. Alcance y reglas

Convertir el POS en producto comercial independiente reutilizando el motor comercial, el runtime local, Edge, Device Hub, permisos y sincronizacion. No se crea otro ERP ni otro motor de ventas. Sin push, despliegues, DNS ni certificados reales, migraciones reales, firma ni publicacion en tiendas (F08). Produccion y piloto: NO APTO; B3-19/S8 sigue abierto.

## 2. F06a: dominios y shell independiente (web)

Decisiones:

- **Tabla hermana `pos_app_domain`**, no `website_domain`: esta exige `site_id` con FK a un sitio. La unicidad de hostname entre ambas tablas se impone con dos triggers de insercion (ninguna tabla acepta un hostname que ya vive en la otra) y la resolucion rechaza como ambiguo cualquier host presente en las dos.
- Tipos: `official` (host oficial `RUNLY_POS_OFFICIAL_HOST`, sin empresa: la empresa sale del inicio de sesion), `platform` (`<slug>.<RUNLY_POS_NAMESPACE_ROOT>`, asignado en modo autonomo), `custom` (dominio del cliente: prueba de propiedad por TXT `_runly-verify.<host>`, reutilizando la normalizacion y reglas de reservados del servicio de dominios propios de Website).
- El host **nunca elige empresa por si solo ni autoriza**: solo (a) acota a una empresa (un host ligado a la empresa A rechaza peticiones con `X-Runly-Company-Id` distinto) y (b) restringe la superficie. La autorizacion sigue siendo el token del usuario y su membresia.
- **Origen de la identidad de host**: la autoridad de la peticion (`gateway.authority`, que ya ignora cabeceras reenviadas salvo verificador de pares confiable) cuando la peticion llega por el propio host del POS (despliegue same-origin) y, si llega al host de la API, el encabezado `Origin` (SPA en otro origen). Un `Origin` falsificado solo aplica restricciones adicionales.
- **Guard de host POS** (`pos-host-guard`): en host POS conocido solo pasan prefijos de una lista explicita (sesion, perfil minimo, `/pos/*`, catalogo, contactos para clientes, archivos firmados, dispositivos, tiempo real, `/public/pos/*`); el resto responde 404 uniforme. Host desconocido, no vinculado, pendiente, liberado o ambiguo: 404 uniforme sin revelar si existe.
- `admin-origin-check` (compuerta de nginx) extiende su decision con `X-Original-URI`: en un host POS vinculado solo autoriza las rutas estaticas del shell; el ERP completo sigue siendo 403. Se agrega `proxy_set_header X-Original-URI` a esa compuerta; no hay otros cambios de nginx.
- TLS: el operador lo termina como en Website; `httpsState` informativo (mismo probe).
- **Shell independiente**: en un host POS (o perfil `pos`/`?shell=pos` en nativo) la SPA monta solo rutas del POS dentro de `PosShell`: marca Runly POS, inicio de sesion, seleccion de empresa (en host de empresa, fija), navegacion comercial por permisos (Ventas, Productos, Clientes, Cotizaciones y apartados, Caja y cortes, Reportes, Dispositivos, Configuracion, Restaurantes si aplica) reutilizando las pantallas existentes. Ocultar rutas no es la barrera: la barrera es el guard de API + permisos. Limite honesto: el bundle JS es el mismo; el shell monta solo POS.
- Administracion: pestana "Dominios" en Configuracion POS (agregar, verificar TXT, estado HTTPS, liberar, subdominio), permiso `pos.settings.manage`.

## 3. Modo kiosco

Capa de UI/aplicacion, no seguridad del SO. Web: pantalla completa, sin navegacion global, bloqueo de operador por inactividad con PIN de operador (modo dispositivo ya existente) o contrasena del usuario, y salida administrativa solo con permiso `pos.settings.manage` re-autenticado. Windows: ventana a pantalla completa sin decoraciones + autoarranque configurable; se documenta que el bloqueo real del sistema (Assigned Access, shell replacement) es responsabilidad del administrador del equipo.

## 4. Asistente de configuracion inicial

El asistente de Windows (`setup.js`) es la base. Se reutiliza y se completa con un paso comun de **preparacion** (conexion, autenticacion, empresa/sucursal/terminal, modalidad, Edge, descarga de catalogo/reglas, perifericos, verificacion, comenzar) cuyo estado de preparacion es una funcion pura compartida (`readiness`): la terminal no vende sin conexion si autoridad, catalogo, folios, cupos o perfil de recibo no son validos. Sin secretos persistidos; errores comprensibles y reintento.

## 5. Windows

Se conserva Tauri (`apps/local-runtime`). Completar: identidad e icono Runly POS, accesos directos, kiosco + autoarranque, version del producto y verificacion de compatibilidad de datos al actualizar (esquema local N/N-1, operaciones pendientes intactas), recuperacion tras reinicio. El mecanismo de actualizacion firmado (`tauri-plugin-updater`) requiere clave de firma: la implementacion deja el contrato (manifiesto de version/canal/compatibilidad y comprobacion) y la activacion firmada queda para F08.

## 6. Android

Inspeccion previa y decision en `docs/RUNLY_POS_ANDROID_F07.md`. Principio: sin contenedor web que simule garantias offline. Si el runtime local compila para Android, se empaqueta con almacenamiento local protegido; si no, la app declara capacidad ONLINE con cola de reintento acotada y no ofrece venta autonoma. Camara/lectores y transportes de impresion solo se declaran si se prueban en emulador o dispositivo; el resto se registra para F08.

## 7. Integridad apartados/cupos

Auditar que reservas de apartados y cupos/delegaciones offline son mutuamente excluyentes y que existe procedimiento seguro de recuperacion para una venta offline ya cobrada rechazada por stock reservado. Corregir con los mecanismos existentes (recuperacion de sincronizacion). Credito y puntos siguen en linea. Reportes programados con destinatarios y permisos explicitos. Brecha fiscal sin cambios.

## 8. Verificacion

Unitarias (guard, resolucion de host, readiness, kiosco), integracion PostgreSQL desechable (dominios, aislamiento, ambiguedad), navegador (shell, kiosco, host simulado), ejecutable Windows real, emulador Android si existe, sin hardware fisico (se registra para F08). Entrega 5: certificacion local autorizada.
