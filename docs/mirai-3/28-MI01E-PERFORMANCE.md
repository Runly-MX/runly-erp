# Rendimiento MI01-E

Fecha: 2026-12-13 (México). Laboratorios sintéticos locales y secuenciales: producto/SQL/rendimiento y matriz de navegadores, con la misma fuente funcional y build de producción. Sin tráfico a proveedores comerciales, publicación ni despliegue. Los resultados acreditan este candidato en esos laboratorios, no certificación de producción.

Página de 50 filas sobre 10 000 miembros: 20 muestras, p50 **232.30 ms**, p95 **283.14 ms**. Queries SQL por ventana: 74–81; filas devueltas a Node 13898–13898; máximo por sentencia 500. Bytes SQL decodificados 2377639–2377653. RSS API 416886784–608329728 bytes; no es memoria exclusiva del ResultSet.

El instrumento envuelve las dos modalidades reales de pg.query (callback/promesa). Una corrida preliminar contaba queries pero devolvía0 filas: se descartó esa medición. La ventana final incluye autorización y trabajos de fondo superpuestos. Filas devueltas no son filas físicas recorridas: no se ejecutó EXPLAIN ANALYZE. No afirmar ese dato. La revalidación recorre miembros en lotes acotados; no es una consulta SQL por cada miembro. 74 queries por página no equivalen a 50 consultas de hidratación individual ni a costo constante independiente de los chunks.

| Miembros | Retenidos | Cobertura | Crear+primera página ms | Bytes respuesta |
|---:|---:|---|---:|---:|
| 0 | 0 | complete | 195.18 | 2204 |
| 1 | 1 | complete | 209.35 | 2479 |
| 50 | 50 | complete | 182.42 | 16098 |
| 500 | 500 | complete | 192.93 | 16150 |
| 1000 | 1000 | complete | 205.96 | 16203 |
| 10000 | 10000 | complete | 889.72 | 16256 |
| 20000 | 20000 | complete | 1435.38 | 16256 |
| 20001 | 20000 | partial | 2034.69 | 16253 |

mcp_state físico antes/después de cohortes: 1892352/5611520 bytes (tablas/índices/TOAST incluidos por pg_total_relation_size). Base completa final 63149759 bytes. Datos sintéticos generados dentro de PostgreSQL; no corpus descargado. Límites conservados: 20k miembros, 32 por usuario, 128 por empresa, 24 h. 20001 es parcial y no permite selección completa silenciosa. Son razonables para piloto acotado; medir distribución real antes de aumentarlos. No se relajaron permisos, revalidación ni consistencia.

Build completo Vite: 8.94s, 1804 archivos, 126955146 bytes totales, 37232305 bytes JS. La suma de todos los artefactos no es descarga inicial. entryStaticClosure del JSON excluye carga perezosa del shell y Home. Sin build histórico completo comparable: no afirmar mejora porcentual. Persisten avisos de chunks grandes y externalización node:path/fs en código de ayuda; no impidieron el build ni el recorrido probado, requieren seguimiento fuera del lote MI01. No se construyeron imágenes Docker ni instaladores.
