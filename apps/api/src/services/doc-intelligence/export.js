// CSV / XLSX of a reconciliation result. Every cell is text: serials keep leading zeros and are never written in scientific
// notation; spreadsheet formulas from imported files cannot run (CSV cells that start with = + - @ tab CR get a leading apostrophe,
// XLSX cells are typed strings). XLSX is the lossless format: Excel re-reads a bare CSV and may drop zeros.
import ExcelJS from 'exceljs';

export const VIEWS = { full: null, matches: ['exact', 'normalized'], differences: ['difference'], missing: ['missing'], extra: ['extra'], duplicates: ['duplicate'], review: ['ambiguous'] };
export const STATUS_LABEL = { exact: 'Coincide', normalized: 'Coincide (normalizado)', difference: 'Diferencia', missing: 'Faltante', extra: 'Sobrante', duplicate: 'Duplicado', ambiguous: 'Clave vacía' };
export const FLAG_LABEL = { empty_key: 'Clave vacía', duplicate_expected: 'Repetido en esperado', duplicate_observed: 'Repetido en observado', count_differs: 'Cantidad distinta', deduplicated: 'Deduplicado', deduplicated_into_first: 'Deduplicado' };

export function pickRows(result, view = 'full') {
  const want = VIEWS[view];
  if (want === undefined) throw Object.assign(new Error('Vista no válida.'), { status: 400 });
  return want ? result.rows.filter((r) => want.includes(r.status) || (view === 'duplicates' && r.flags?.some((f) => f.startsWith('duplicate')))) : result.rows;
}
const cell = (v) => (v == null ? '' : String(v));
export function exportTable(result, view = 'full') {
  const { keys, properties } = result.rules;
  const headers = ['Fila', 'Estado', ...keys.map((k) => `Clave: ${k.expected}`), ...properties.flatMap((p) => [`Esperado: ${p.expected}`, `Observado: ${p.observed}`]), 'Diferencias', 'Indicadores', 'Referencia esperada', 'Referencia observada', 'Candidatos por revisar (no son coincidencias)'];
  const rows = pickRows(result, view).map((r) => [
    r.n, STATUS_LABEL[r.status] ?? r.status, ...keys.map((_, i) => cell(r.key?.[i])),
    ...properties.flatMap((p) => [cell(r.expected?.values?.[p.expected]), cell(r.observed?.[0]?.values?.[p.observed])]),
    r.diffs.map((d) => `${d.field}: ${d.expected} -> ${d.observed}${d.delta ? ` (dif. ${d.delta})` : ''}${d.reason ? ` [${d.reason}]` : ''}${d.accepted ? ' [aceptada]' : ''}`).join(' | '),
    (r.flags ?? []).map((f) => FLAG_LABEL[f] ?? f).join(', '), cell(r.expected?.ref), (r.observed ?? []).map((o) => o.ref).filter(Boolean).join(' ; '),
    (r.candidates ?? []).map((c) => `${c.value} (${c.reason === 'lookalike' ? 'caracteres parecidos' : 'un carácter de diferencia'})`).join(' | '),
  ].map(cell));
  return { headers, rows };
}
export function summaryRows(result) {
  const s = result.summary, out = [['Concepto', 'Valor'], ['Filas del documento esperado', s.expectedRows], ['Filas del documento observado', s.observedRows]];
  for (const [k, label] of Object.entries(STATUS_LABEL)) out.push([label, s[k] ?? 0]);
  for (const [u, t] of Object.entries(s.totalsByUnit ?? {})) out.push([`Cantidad en ${u} (esperado / observado / diferencia)`, `${t.expected} / ${t.observed} / ${t.difference}`]);
  for (const [m, t] of Object.entries(s.totalsByCurrency ?? {})) out.push([`Importe en ${m} (esperado / observado / diferencia)`, `${t.expected} / ${t.observed} / ${t.difference}`]);
  out.push(['Reglas', JSON.stringify(result.rules)], ['Fuentes', (result.sources ?? []).map((x) => x.name).join(' ; ')]);
  return out.map((r) => r.map(cell));
}
const FORMULA = /^[=+\-@\t\r]/;
export function toCsv(table) {
  const q = (v) => `"${(FORMULA.test(v) ? `'${v}` : v).replace(/"/g, '""')}"`;
  return `﻿${[table.headers, ...table.rows].map((r) => r.map(q).join(',')).join('\r\n')}\r\n`;
}
export async function toXlsx(result, view = 'full') {
  const wb = new ExcelJS.Workbook(), table = exportTable(result, view);
  const sum = wb.addWorksheet('Resumen'), data = wb.addWorksheet('Resultado');
  for (const r of summaryRows(result)) sum.addRow(r).eachCell((c) => { c.numFmt = '@'; c.value = String(c.value); });
  sum.getRow(1).font = { bold: true }; sum.columns = [{ width: 52 }, { width: 70 }];
  data.addRow(table.headers).font = { bold: true };
  for (const r of table.rows) data.addRow(r).eachCell((c) => { c.numFmt = '@'; c.value = String(c.value ?? ''); });
  data.columns = table.headers.map((h) => ({ width: Math.min(48, Math.max(12, h.length + 2)) }));
  data.views = [{ state: 'frozen', ySplit: 1 }];
  return Buffer.from(await wb.xlsx.writeBuffer());
}
