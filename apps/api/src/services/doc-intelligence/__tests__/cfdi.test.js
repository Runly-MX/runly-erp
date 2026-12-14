import test from 'node:test';
import assert from 'node:assert/strict';
import { readCfdi, isCfdiXml } from '../cfdi.js';

const xml = (extra = '', attrs = '') => Buffer.from(`<?xml version="1.0"?><cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" Version="4.0" Serie="A" Folio="77" Fecha="2026-01-02T10:00:00" Moneda="MXN" SubTotal="100.00" Total="116.00"${attrs}><cfdi:Emisor Rfc="AAA010101AAA" Nombre="Proveedor SA"/><cfdi:Receptor Rfc="BBB020202BBB" Nombre="Cliente SA"/><cfdi:Conceptos><cfdi:Concepto Cantidad="2" Unidad="Pieza" Descripcion="Switch" ValorUnitario="50.00" Importe="100.00"/></cfdi:Conceptos>${extra}</cfdi:Comprobante>`);

test('reads concepts and header as exact strings and never claims authenticity', () => {
  assert.equal(isCfdiXml(xml()), true);
  const r = readCfdi(xml());
  assert.equal(r.header.total, '116.00');
  assert.equal(r.tables[0].rows.length, 1);
  assert.ok(r.warnings.includes('CFDI_NOT_VALIDATED_WITH_SAT'));
  assert.match(r.notice, /no prueba que el comprobante sea aut/);
});

test('refuses DTD/entities and non-CFDI XML', () => {
  assert.throws(() => readCfdi(Buffer.from('<?xml version="1.0"?><!DOCTYPE x [<!ENTITY e SYSTEM "file:///etc/passwd">]><x>&e;</x>')));
  assert.equal(isCfdiXml(Buffer.from('<a/>')), false);
});

test('flags a foreign currency without exchange rate', () => {
  const r = readCfdi(Buffer.from(xml().toString().replace('Moneda="MXN"', 'Moneda="USD"')));
  assert.ok(r.warnings.includes('CFDI_MISSING:TipoCambio'));
});
