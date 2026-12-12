# Contrato para el Ticket Designer (F05-B, no implementado)

Para: la sesión que implemente F05-B. Estado: contrato preparado en F04-E; **no hay editor visual ni código nuevo**. Parte de lo que ya existe: `packages/local-identity/src/receipt-layout.js` (`RECEIPT_LAYOUT_VERSION`, `PAPER` 58/80 mm, `layoutReceipt`, `receiptEscPos`, `receiptHtml`, `receiptText`), el perfil de recibo sincronizado desde la instancia (`/offline-devices/sync/receipt-profile`), los generadores de etiquetas de `label.rs` y la cola persistente de F04-B.

## 1. Principios

1. **El documento histórico es inmutable.** Una venta, devolución o cierre guarda su instantánea comercial. Una plantilla nueva nunca cambia lo que dice un recibo ya emitido: una reimpresión usa la **misma versión de plantilla** con la que se emitió (o la instantánea del documento renderizada con esa versión), marcada como copia.
2. **Bloques estructurados, no comandos.** La plantilla es un árbol de bloques tipados de un conjunto cerrado. Ningún bloque transporta bytes, ESC/POS, ZPL, TSPL, HTML libre, URL ni rutas.
3. **Plantillas versionadas.** Cada plantilla tiene `templateId`, `version` entera creciente, estado (`DRAFT`, `PUBLISHED`, `RETIRED`) y huella SHA-256 de su contenido canónico. Solo se publica por permiso administrativo y queda auditado.
4. **Datos con autoridad.** Los valores comerciales (importes, impuestos, folio, artículos) vienen del documento emitido; la plantilla solo decide disposición y textos fijos aprobados.

## 2. Modelo

```
TicketTemplate {
  templateId, version, kind: SALE | REFUND | CASH_CLOSE | LABEL_*,
  paper: { widthMm: 58 | 80 | <etiqueta>, printableMm, columns, dpi: 203 | 300 },
  blocks: Block[], sha256, publishedAt, publishedBy
}
Block = Logo | Text | Field | Lines | Totals | Taxes | Payments | Qr | Barcode | Separator | Spacer | Footer
```

| Bloque | Parámetros permitidos | Restricciones |
|---|---|---|
| `Logo` | referencia a imagen aprobada (huella), ancho máx. | Monocromo, ancho <= ancho imprimible, tamaño acotado (p. ej. 64 KiB), procesado y convertido por Runly, nunca un archivo arbitrario |
| `Text` | texto fijo, alineación, estilo (normal, negrita, doble alto) | Sin caracteres de control; longitud máxima; tipografías del conjunto de la impresora |
| `Field` | nombre de un campo del esquema cerrado (`business`, `folio`, `cashier`, ...) | El campo debe existir en el esquema del tipo de documento |
| `Lines` / `Totals` / `Taxes` / `Payments` | columnas visibles del conjunto cerrado | Importes con el formato de `money.js` |
| `Qr` / `Barcode` | campo fuente y simbología (QR, Code 128, EAN-13) | Validación de simbología como en etiquetas |
| `Separator` / `Spacer` / `Footer` | estilo, alto | - |

## 3. Renderizado y adaptadores

- Un único modelo intermedio (como el de `layoutReceipt`) alimenta: vista previa HTML, texto, ESC/POS (RAW/TCP/COM), GDI y, para etiquetas, ZPL/TSPL.
- Ancho de papel y área imprimible por perfil del dispositivo (`PAPER`), resolución 203/300 dpi.
- La vista previa es aproximada y lo dice; la evidencia física sigue las reglas de F04 (trabajo enviado no es impreso).
- Los trabajos entran a la cola persistente existente (estados, UNKNOWN, reenvío único, supervisor). El Ticket Designer **no** crea otra cola ni otro transporte.

## 4. Lo que el contrato prohíbe

- Comandos de hardware arbitrarios o bloques "RAW".
- Cambiar plantillas de documentos ya emitidos o regenerar su contenido con datos actuales.
- Que una vista CUSTOM de RME3 o el navegador envíen una plantilla directamente a una impresora.
- Editor visual en F04-E (es alcance de F05-B).

## 5. Migraciones previsibles (para F05-B)

- Instancia: tabla de plantillas versionadas por empresa (y opcionalmente por sucursal), auditoría de publicación.
- SQLite local: plantillas publicadas sincronizadas; cada documento local guarda `templateId` + `version` usados al emitir.
- Contrato offline: versión nueva del perfil de recibo con referencia a plantilla.
