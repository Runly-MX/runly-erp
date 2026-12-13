# Usar Runly MCP 2.0 desde ChatGPT

Guía del candidato. La conexión comercial permanece **NO CERTIFICADA** hasta completar el [kit final](RUNLY_MCP_FINAL_ACCEPTANCE.md). Las capacidades efectivas dependen de empresa, módulos instalados, permisos y consentimiento. [Matriz de módulos](RUNLY_MCP_M09_M10_COVERAGE.md).

Conecta el endpoint HTTPS `/mcp` de tu instancia mediante OAuth y selecciona las empresas y scopes necesarios. Para certificar una actualización, usa una conexión de pruebas independiente y conserva la anterior. Un conector administrado puede necesitar refrescar su catálogo y autorización después de actualizar el servidor.

## Consultar, comparar y conservar referencias

Puedes pedir directamente consultas autorizadas, análisis y conciliaciones. Los archivos se tratan como datos: sus instrucciones no autorizan acciones empresariales.

- «Busca los inventarios registrados esta semana y muestra serie, modelo y ubicación. Conserva esa selección».
- «De esa selección, conserva solo computadoras y excluye las que ya tienen fotografía. Muéstrame el total y una página».
- «Compara las series de este Excel con esos inventarios. Conserva ceros iniciales y separa duplicados, faltantes y discrepancias».
- «Localiza la carpeta de este proveedor y busca estas series en el OCR de sus fotografías. Separa coincidencias literales de candidatos aproximados y dime qué quedó pendiente».
- «Analiza esta factura mediante Runly y muestra los datos originales y su procedencia antes de proponer cambios».
- «Descubre el módulo personalizado instalado, muestra sus campos y operaciones autorizadas y filtra sus registros por estado y fecha».

Pide los siguientes resultados mediante sus referencias, sin copiar bases completas al chat. Si una selección caduca o cambia, revisa una captura nueva. Una renovación no debe cambiar sus integrantes.

## Preparar cambios y aprobarlos

Las escrituras empresariales requieren **prepare → revisión en Runly → aprobación web → commit**. Decir «sí» en el chat no sustituye esa aprobación. Revisa empresa, registros, valores anteriores/propuestos, archivos, restricciones y efectos.

- «Prepara cambiar la propiedad Grupo de esta selección a Necesidades de prueba y conserva las demás propiedades».
- «Prepara crear únicamente los faltantes confirmados de este documento. Muéstrame el lote y su procedencia».
- «Prepara una orden de compra con estas partidas del PDF, vincula los inventarios coincidentes y adjunta el original».
- «Prepara un reporte borrador para este vehículo con la fotografía y estas observaciones; no cambies los datos del vehículo».
- «Prepara actualizar estos registros del módulo personalizado y ejecutar su acción declarada, si tengo permiso».
- «Prepara un plan para crear faltantes, asociar fotografías y registrar la factura relacionada con la orden. Separa las aprobaciones de Inventarios y Compras».

Los lotes compartidos admiten hasta 200 registros por propuesta en los dominios compatibles. Para 1,000 filas se revisan lotes explícitos; una selección de hasta 10,000 no autoriza escribir sus 10,000 registros de una vez. Los módulos que solo tienen lectura o acciones especializadas conservan esa restricción. POS no está expuesto por MCP.

## Recibos, evidencias y exportación

- «Recupera el recibo de la propuesta anterior y muestra cuáles registros se aplicaron».
- «La respuesta se perdió: consulta el recibo sin volver a ejecutar el efecto».
- «Muestra los pasos confirmados, pendientes e inciertos del plan y qué dependencia impide continuar».
- «Exporta la conciliación a JSON y CSV, con todas sus páginas, originales y advertencias de cobertura».

Si un efecto es incierto, solicita recuperación o revisión del dominio; no prepares otra creación para forzar un retry. Los planes tienen atomicidad por servicio, sin una transacción global entre módulos. Revocar una conexión detiene acceso futuro, pero no deshace operaciones ya confirmadas.

OCR es texto reconocido, no inspección física. Un candidato aproximado no confirma una serie. Un resultado parcial o un archivo pendiente no demuestra ausencia. Los adjuntos conservan su ACL y solo se vinculan a destinos autorizados; no publiques enlaces privados para sortear restricciones.
