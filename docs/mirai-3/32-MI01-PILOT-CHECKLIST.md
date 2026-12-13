# Checklist de piloto MI01

Fecha: 2026-12-13 (México). Laboratorios sintéticos locales y secuenciales: producto/SQL/rendimiento y matriz de navegadores, con la misma fuente funcional y build de producción. Sin tráfico a proveedores comerciales, publicación ni despliegue. Los resultados acreditan este candidato en esos laboratorios, no certificación de producción.

Estado: **APTO CON CONDICIONES**; el piloto no se inició.

- [x] Login y autorización reales en laboratorio, UI/API/SQL nativos.
- [x] Presupuesto5/10 USD concurrente; ResultSets y revalidación.
- [x] Ruta directa OpenRouter, recuperación autorizada y retención tras fallo.
- [x] Build completo y evidencia visual revisable; fuente identificada.
- [ ] Autorizar instancia y ventana de piloto, participantes y límites de gasto.
- [ ] Construir/analizar imágenes api/web/worker desde SHA inmutable; registrar digests y SBOM del candidato MirAI.
- [ ] Respaldo consistente de DB/Storage y master keys por separado; ensayo de restauración y rollback.
- [ ] Verificar proveedor contratado, clave, saldo, modelos, contexto, tools, streaming, precio y ZDR reales con datos sintéticos.
- [ ] Validar Realtime y conectividad de la infraestructura del piloto.
- [ ] Instalar actualización con flujo real; comprobar usuario administrador, operador, sin IA, áreas y empresa dual.
- [ ] Revisar dispositivos reales incluidos, accesibilidad asistida y Safari físico si se requiere.
- [ ] Medir latencia, 429/timeout, costo e incertidumbre y límites ResultSet con carga prevista; definir responsable y umbral de suspensión.
- [ ] Observar no divulgación de datos entre empresas y revocación; canal de incidentes y rollback disponibles.
- [ ] Autorizar publicación/producción en una decisión posterior independiente.
- [ ] Resolver la limpieza manual del build/caché local bloqueada por la revisión automática; no reintentar por otra vía.

No elevar límites para ocultar fallos. No usar documentos privados para el primer smoke del proveedor. No interpretar un check local como autorización de despliegue.
