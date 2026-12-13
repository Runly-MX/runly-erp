# Informe ejecutivo MI01-E

Fecha: 2026-12-13 (México). Laboratorios sintéticos locales y secuenciales: producto/SQL/rendimiento y matriz de navegadores, con la misma fuente funcional y build de producción. Sin tráfico a proveedores comerciales, publicación ni despliegue. Los resultados acreditan este candidato en esos laboratorios, no certificación de producción.

MI01: **COMPLETA para el alcance A–E de laboratorio, con limitaciones operativas explícitas**. Certificación integrada: **APROBADA CON CONDICIONES**. Piloto: **APTO CON CONDICIONES**. Producción: **PENDIENTE DE VALIDACIÓN Y AUTORIZACIÓN**. MI02: **APTO CON CONDICIONES**, sin iniciar su implementación.

1. **MI01:** A–D integradas y corregidas en E; alcance de laboratorio cumplido con condiciones operativas.
2. **Subfases:** A admisión/contabilidad; B rutas/recuperación; C ResultSets; D administración; E integración real y kit. Ninguna equivale a certificación de producción.
3. **SHA:** `aac3b1086c03dd3bbbefd96e5bc6c4c96a26b66a` fuentes/harness; corrección funcional 656c161ec; build frontend 656c161ecb0c8748fe06fcdf5207e51a13b08d36. Ver31 para equivalencia de fuentes.
4. **Commits propios:** siete bloques funcionales detallados en 31; tests/evidencia y documentos en historial propio por ruta.
5. **Cambios ajenos:** trabajo MCP e incidente fixture documentados, preservados, sin push/PR.
6. **Arquitectura:** UI→SDK→Hono/RBAC→política/runtime→router→HTTP; consultas/herramientas→servicios SQL→ResultSet retenido→revalidación al leer. GoTrue autentica; presupuestos SQL reservan antes del pago.
7. **Recorridos:** 30 comprobaciones de producto; lista íntegra en 27 y JSON; consulta originada en Home y conservación de resultados son parte del recorrido real.
8. **Proveedores:** simuladores Groq/OpenRouter HTTP local; no costos comerciales. 19 escenarios de transporte; no confundirlos con proveedores contratados.
9. **Autenticación/permisos:** ocho identidades, roles reales, dos empresas, restricción de área, rechazo de acceso ajeno y revocación. Ver29.
10. **Configuración:** perfiles guardados, vista previa, recarga, 409 sin perder borrador, instancia/empresa y diagnóstico visible; cambios multiproceso y claves comprobados.
11. **Presupuestos:** 5/10 USD, dos clientes Prisma, cuotas/propio, microUSD, cierre idempotente e incertidumbre;9 checks SQL en total con ResultSets incluidos.
12. **ResultSets:** 32/usuario, 128/empresa, 20k/conjunto, 24h conservados.20001 parcial; selección total bloqueada; revisión/borrado invalidan. No son almacenamiento documental universal.
13. **Seguridad:** cifrado, reautorización, egress instrumental local, no secretos en evidencia; gates en 29/JSON. Sin pentest global.
14. **Rendimiento:** 10 000 miembros, página de 50: p50 232.30 ms y p95 283.14 ms; 74–81 consultas; build 8.94 s. Desglose y límites en 28.
15. **Navegadores/móvil:** motores de escritorio disponibles y matriz real en browsers JSON. WebKit no acredita iPhone/Safari físico. No se inventan dispositivos certificados.
16. **Evidencia:** 28 capturas reales, 27 imágenes distintas, 1 par idéntico explicado en manifest (misma página antes/después de recargar), 0 duplicados inesperados. Galería HTML y ZIP fuera de Git. Capturas D históricas no reescritas; decisiones auto/OpenRouter/bloqueo/pin son distintas.
17. **Corregidos:** Home conversationId, frescura de claves, conversación al cambiar de empresa, navegación móvil, jerarquía/cromática local, pin visible y evidencia de decisiones distintas.
18. **Pendientes:** proveedor real, Realtime, dispositivos, actualización/rollback operacional e imágenes del candidato; avisos globales de chunks. No P0 observado en alcance probado.
19. **Pruebas:** 541/541 TAP, 0 omitidas, 9 SQL y30 producto. Sin sumar duplicadamente regresiones dirigidas previas.
20. **Compatibilidad:** sin nueva migración/dependencia/env obligatorio; actualización API/web/worker por flujo existente. No instalador nuevo ni ensayo de rollback sobre producción.
21. **Recursos:** tres imágenes cacheadas reutilizadas, 0construidas; red y volumen temporales, retirada verificada=true. Tamaños y almacenamiento al cierre en 34/registro de gates; no se atribuye liberación del VHDX a Windows.
22. **Liberación:** piloto controlado tras checklist32; ninguna publicación/despliegue ni autorización implícita.
23. **MI02:** puede planificarse con contratos actuales, pero no empezó; mantener gates operativos y coordinar registro MCP.

Respuestas expresas:

- **¿Termina una consulta sencilla?** Sí: Home real contó 100 switches autorizados y no hizo inferencia.
- **¿OpenRouter sin pasar por Groq?** Sí: perfil Avanzado y diagnóstico directo; probado por primera llamada HTTP.
- **¿Recuperación de contexto autorizada?** Sí:400confirmado Groq→OpenRouter después de la herramienta, sin repetirla.
- **¿Resultados si falla generación?** Sí: SQL retenido y tarjeta recuperable; la respuesta narrativa fallida no elimina el resultado.
- **¿Recuperación tras recarga?** Sí: conversación/ResultSet persistidos, página y selección estable.
- **¿Permisos al cambiar empresa?** Sí en API nativa y alcance de prueba documentado; no confiar en el encabezado sin membresía. Ver matriz de navegador para cambio UI.
- **¿Administrador configura/diagnostica desde UI?** Sí: vista previa/aplicar/SQL/recarga, simulador sin cargo y operación recuperada inspeccionada.
- **¿Presupuesto bajo concurrencia?** Sí en PostgreSQL real con dos clientes; las reservas admitidas no excedieron5/10 USD. No se promete precio de proveedor no observado.
- **¿Límites razonables?** Sí para piloto acotado; métricas20k/20001 y bloqueo de parcial sustentan mantenerlos. Requieren seguimiento con carga real.
- **¿Razón técnica para no pilotear?** No se observó un P0 de MI01 que impida un piloto preparado. No iniciar hasta cerrar infraestructura/credenciales/respaldo/dispositivos del checklist.
- **¿Problemas originales pendientes MI02–MI04?** MI02 registro compartido de capacidades Home/MirAI/MCP; MI03 entidades, alias, negación, filtros y continuaciones; MI04 extracción/documento neutral y trazabilidad, incluidas tablas/series. MI01 no certifica comprensión universal, lectura de toda documentación ni conciliación documental completa.

Veredictos independientes: **MI01 COMPLETA** (alcance A–E de laboratorio); **CERTIFICACIÓN INTEGRADA APROBADA CON CONDICIONES**; **PILOTO APTO CON CONDICIONES**; **PRODUCCIÓN PENDIENTE DE VALIDACIÓN Y AUTORIZACIÓN**; **MI02 APTO CON CONDICIONES**.


Cierre administrativo: **pendiente de limpieza manual**. La revisión automática rechazó retirar build/caché propios con «blocked by policy»; quedan 243685564 bytes lógicos regenerables, sin reintentos. Servicios, contenedores, red y volumen del laboratorio ya fueron retirados. Ver [recursos y almacenamiento](34-MI01E-RESOURCES.md). Este pendiente se distingue del veredicto técnico de MI01.
