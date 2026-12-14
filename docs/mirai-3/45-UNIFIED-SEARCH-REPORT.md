# Buscador unificado del navbar y MirAI (2026-12-14)

Candidato publicado de referencia: `0598bd5f1305` (sin cambios). Este trabajo es local, sin push.

## 1. Causa raiz
El proveedor de Inventario del navbar pedia hasta 500 ids al servicio de busqueda profunda (`searchItemIds`, limite 500) y recien despues los ordenaba. Esa consulta aplica `LIMIT` sin `ORDER BY`: con mas de 500 candidatos (una marca, un fragmento corto, o notas que citan una serie) el equipo con la serie exacta podia quedar fuera antes del ranking. Ademas: el ranking solo premiaba serie/activo exactos o al inicio/final (un fragmento del medio quedaba igual que una mencion en notas), el total mostrado se topaba en 500, la etiqueta "Coincide en" decia "Datos relacionados" aunque el dato estuviera en modelo, folio o ubicacion, y "S/N: ..." no encontraba nada (la palabra "S/N:" se exigia como token). No era un problema de IA ni de indexacion: toda la busqueda es SQL directo, sin indice que actualizar.

Reproduccion (PostgreSQL real, 650 equipos de relleno + equipo objetivo + serie parecida + otra empresa): 7/13 antes, 13/13 despues (`scripts/search-lab/inventory-search-lab.mjs`, evidencia en `evidence/search-lab-before.json` y `-after.json`).

## 2. Servicios reutilizados y duplicacion eliminada
- `searchItemIds` sigue siendo el unico motor: lo usan navbar, lista de Inventario, exportacion, reporte de bajas y `runly_inventory_search` de MCP. La correccion vive ahi, asi que todos la heredan.
- Nuevo en ese servicio: `exactIdentifierIds` (serie, activo, folio, parte, factura; comparacion sin acentos ni mayusculas, solo para comparar) que se une siempre a los resultados, y `identifierQuery` en `lib/search-tokens.js` (quita una etiqueta escrita "S/N:", "serie", "folio"... solo si lleva separador, asi "SN1" o "SN-100" siguen siendo series).
- Home y MirAI (`inventory_deep_search`, resolucion determinista de series) no se tocaron; no se creo otro registro, indice ni motor.

## 3. Que se puede buscar ahora
Serie exacta o fragmento (inicio, fin o medio), numero de activo, folio, numero de parte, factura, marca, modelo, marca+modelo, ubicacion, campos personalizados, notas, compras y resguardos (ya existian). Orden: identificador exacto, luego inicio/fin, luego dentro del identificador, luego el resto. Cada fila indica el campo ("Número de serie (exacto)", "Modelo", "Ubicación"...). Los valores guardados no se alteran.

## 4. Experiencia
Se conservo el modal y su estetica. Nuevo: fila "Continuar con MirAI en Inicio" (solo con MirAI disponible, 3+ caracteres, busqueda general), que lleva el texto escrito a `/app/home?ask=`; Home lo consume una vez, lo quita de la URL y lo envia por el turno normal de MirAI (autorizacion en servidor, sin crear ResultSets desde una busqueda, sin escrituras desde el modal). Ya existian cancelacion de respuestas obsoletas, teclado, estados de carga/vacio/error y alcance por modulo.

## 5. Evidencia de navegador (pila desechable, `.e2e/search-ui.mjs`)
Escritorio y movil, tema claro y oscuro: serie exacta en 320-825 ms con su campo, estado vacio, prefijo S/N, traspaso a un turno de Home, sin desbordes ni errores de pagina. Capturas en `evidence/search-shots/`.

## 6. Rendimiento (laboratorio, 650+ equipos)
Mediana por consulta del proveedor: 51 ms antes, 78 ms despues (maximo 83 -> 107 ms). Es mas lento: ahora se ordena sobre hasta 5000 candidatos en SQL y se hace la busqueda exacta aparte. A cambio ya no se pierden coincidencias exactas.

## 7. Pruebas
662 pruebas dirigidas pasan (busqueda API, rutas, Inventario, paleta de escritorio), eslint limpio en los archivos tocados. Se ajustaron 2 pruebas existentes cuya expectativa cambio a proposito (llamadas del servicio y `matchedIn`).

## 8. Limitaciones
- No se pasa un registro seleccionado como contexto a MirAI: solo el texto escrito. No hay ResultSet desde la busqueda del navbar (los resultados estan truncados a 5-10).
- OCR de archivos sigue su propio carril (busqueda de contenido en Archivos); no se probo con OCR real.
- Un equipo sin permiso de area o de otra empresa no aparece (cubierto por el proveedor existente); no se repitio una prueba de usuario con area restringida en PostgreSQL real.
- En movil "Coincide en: Número de serie (exacto)" se corta con puntos suspensivos.
- Si hay mas de 5000 candidatos parciales, el exacto sigue apareciendo, pero los parciales del medio pueden recortarse.
