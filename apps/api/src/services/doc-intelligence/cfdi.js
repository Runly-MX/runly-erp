// Safe structured reader for fiscal XML (CFDI 3.3 / 4.0). It only READS what the file says: it never stamps, never validates
// against the tax authority and never declares a document authentic or in force. DTD, entities and external references are refused
// before parsing; every attribute stays text (no floats), absent and invalid values are reported instead of guessed.
// Output tables: "Conceptos" (one row per line, currency repeated so reconciliation can guard it) and "Comprobante" (one row of header data).
import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { parseDecimal } from './decimal.js';

const MAX_BYTES = 5 * 1024 * 1024, MAX_CONCEPTS = 10000;
const NOTICE = 'Lectura del XML. No se valida el timbre, la firma ni la vigencia ante el SAT: no prueba que el comprobante sea auténtico.';
const fail = (message, status = 422) => { throw Object.assign(new Error(message), { status }); };
const asArray = (v) => (v == null ? [] : Array.isArray(v) ? v : [v]);
const attr = (node, name) => { const v = node?.[`@_${name}`]; return v == null ? '' : String(v); };

export function isCfdiXml(buffer) {
  const head = buffer.subarray(0, 4096).toString('utf8');
  return /<(\w+:)?Comprobante[\s>]/.test(head);
}

export function readCfdi(buffer) {
  if (buffer.length > MAX_BYTES) fail('El XML supera 5 MB.', 413);
  const xml = buffer.toString('utf8').replace(/^﻿/, '');
  if (/<!DOCTYPE|<!ENTITY|<!\[CDATA\[\s*<!/i.test(xml)) fail('XML no seguro: se rechazan DTD y entidades.');
  const valid = XMLValidator.validate(xml);
  if (valid !== true) fail('XML mal formado.');
  const doc = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@_', removeNSPrefix: true, parseAttributeValue: false, parseTagValue: false, processEntities: false,
    isArray: (n) => ['Concepto', 'Traslado', 'Retencion', 'CfdiRelacionado', 'CfdiRelacionados'].includes(n) }).parse(xml);
  const root = doc?.Comprobante;
  if (!root) fail('El XML no es un comprobante fiscal (CFDI).');
  const warnings = ['CFDI_NOT_VALIDATED_WITH_SAT'];
  const version = attr(root, 'Version') || attr(root, 'version');
  if (!['3.3', '4.0'].includes(version)) warnings.push(`CFDI_VERSION_UNSUPPORTED:${version || 'missing'}`);
  const need = (label, value) => { if (!value) warnings.push(`CFDI_MISSING:${label}`); return value; };
  const num = (label, value) => { if (value && !parseDecimal(value)) warnings.push(`CFDI_INVALID_NUMBER:${label}`); return value; };
  const timbre = root.Complemento?.TimbreFiscalDigital;
  const emisor = root.Emisor ?? {}, receptor = root.Receptor ?? {};
  const related = asArray(root.CfdiRelacionados).flatMap((g) => asArray(g.CfdiRelacionado).map((r) => ({ tipoRelacion: attr(g, 'TipoRelacion'), uuid: attr(r, 'UUID') })));
  const moneda = need('Moneda', attr(root, 'Moneda'));
  const header = {
    version, uuid: need('UUID', attr(timbre, 'UUID')), serie: attr(root, 'Serie'), folio: attr(root, 'Folio'), fecha: need('Fecha', attr(root, 'Fecha')), tipo_comprobante: attr(root, 'TipoDeComprobante'),
    emisor_rfc: need('Emisor.Rfc', attr(emisor, 'Rfc')), emisor_nombre: attr(emisor, 'Nombre'), receptor_rfc: need('Receptor.Rfc', attr(receptor, 'Rfc')), receptor_nombre: attr(receptor, 'Nombre'),
    moneda, tipo_cambio: num('TipoCambio', attr(root, 'TipoCambio')), subtotal: num('SubTotal', need('SubTotal', attr(root, 'SubTotal'))), descuento: num('Descuento', attr(root, 'Descuento')),
    total: num('Total', need('Total', attr(root, 'Total'))), impuestos_trasladados: num('TotalImpuestosTrasladados', attr(root.Impuestos, 'TotalImpuestosTrasladados')),
    metodo_pago: attr(root, 'MetodoPago'), forma_pago: attr(root, 'FormaPago'), relacionados: related.map((r) => `${r.tipoRelacion}:${r.uuid}`).join(' ') };
  if (moneda && moneda !== 'MXN' && !header.tipo_cambio) warnings.push('CFDI_MISSING:TipoCambio');
  const concepts = asArray(root.Conceptos?.Concepto);
  if (!concepts.length) warnings.push('CFDI_NO_CONCEPTS');
  if (concepts.length > MAX_CONCEPTS) { warnings.push('ROWS_TRUNCATED'); concepts.length = MAX_CONCEPTS; }
  const rows = concepts.map((c, i) => {
    const iva = asArray(c.Impuestos?.Traslados?.Traslado).filter((t) => attr(t, 'Impuesto') === '002').map((t) => attr(t, 'Importe')).filter(Boolean);
    for (const k of ['Cantidad', 'ValorUnitario', 'Importe', 'Descuento']) num(`Concepto ${i + 1}.${k}`, attr(c, k));
    return { n: i + 1, ref: `Concepto ${i + 1}`, v: { concepto: String(i + 1), clave_prod_serv: attr(c, 'ClaveProdServ'), no_identificacion: attr(c, 'NoIdentificacion'), descripcion: attr(c, 'Descripcion'), cantidad: attr(c, 'Cantidad'),
      clave_unidad: attr(c, 'ClaveUnidad'), unidad: attr(c, 'Unidad'), valor_unitario: attr(c, 'ValorUnitario'), importe: attr(c, 'Importe'), descuento: attr(c, 'Descuento'), iva: iva.join(' + '), moneda } };
  });
  const cols = (r) => Object.keys(r.v);
  const tables = [
    { index: 0, name: 'Conceptos', reference: 'Conceptos', headers: rows.length ? cols(rows[0]) : ['concepto'], rows, rowCount: rows.length, approximate: false, warnings: [] },
    { index: 1, name: 'Comprobante', reference: 'Comprobante', headers: Object.keys(header), rows: [{ n: 1, ref: 'Comprobante', v: header }], rowCount: 1, approximate: false, warnings: [] },
  ];
  return { tables, header, warnings, notice: NOTICE };
}
