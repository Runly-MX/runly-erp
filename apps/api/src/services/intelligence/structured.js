const invalid = message => { throw Object.assign(new Error(message), { status: 422, code: 'invalid_extraction' }); };
const fieldName = name => /^[A-Za-z][A-Za-z0-9_]{0,59}$/.test(name) && !['constructor', 'prototype', '__proto__'].includes(name);

export function normalizeValue(raw, rules = {}) {
  let value = String(raw ?? '');
  if (rules.trim) value = value.trim();
  if (rules.ignoreSpaces) value = value.replace(/\s/g, '');
  if (rules.ignoreCase) value = value.toUpperCase();
  const replacement = rules.equivalences?.find(e => e.from === value);
  if (replacement) value = replacement.to;
  return value;
}

// Explicit column/label mapping, never model inference or character repair.
export function extractRows(document, { mode = 'table', table = 0, fields, delimiter = ',', rules = {}, skipLines = 0 }, sourceId) {
  if (!fields?.length || fields.length > 32 || fields.some(f => !fieldName(f.field))) invalid('Declara campos válidos.');
  if (new Set(fields.map(f => f.field)).size !== fields.length) invalid('Hay campos repetidos.');
  const out = [];
  const add = (values, provenance) => {
    const rawValues = Object.fromEntries(fields.map((f, i) => [f.field, String(values[i] ?? '')]));
    const normalized = Object.fromEntries(Object.entries(rawValues).map(([key, raw]) => [key, normalizeValue(raw, rules)]));
    out.push({ values: normalized, rawValues,
      classification: Object.keys(rawValues).some(k => rawValues[k] !== normalized[k]) ? 'normalized' : 'extracted', rules, provenance: { sourceId, ...provenance } });
    if (out.length > 10000) invalid('Máximo 10,000 filas por fuente.');
  };
  if (mode === 'table') {
    const t = document.tables?.[table];
    if (!t) invalid('No hay una tabla en esa posición.');
    if (t.records) {
      for (const [i, row] of t.records.entries()) {
        if (!row || typeof row !== 'object' || Array.isArray(row)) invalid('JSON debe contener objetos.');
        add(fields.map(f => { const value = Object.hasOwn(row, f.column) ? row[f.column] : undefined; if (value != null && typeof value === 'object') invalid('Selecciona propiedades escalares.'); return value; }), { reference: t.reference, row: i + 1 });
      }
    } else {
      const headers = t.headers ?? t.rows?.[0]?.values ?? [];
      const columns = fields.map(f => typeof f.column === 'number' ? f.column : headers.indexOf(f.column));
      if (columns.some(c => !Number.isInteger(c) || c < 0 || c > 127)) invalid('No se encontró una columna explícita.');
      if (fields.some(f => typeof f.column === 'string' && headers.filter(h => h === f.column).length !== 1)) invalid('Encabezado ambiguo.');
      const rows = t.headers ? t.rows : t.rows.slice(1);
      for (const row of rows) add(columns.map(c => row.values[c]), { reference: t.reference, row: row.row,
        cells: columns.map(c => t.cells?.find(v => v.row === row.row && v.cell.match(/^[A-Z]+/)[0] === columnName(c))?.cell ?? null) });
    }
  } else {
    for (const p of document.pages ?? []) {
      const lines = p.text.split(/\r?\n/);
      for (let i = skipLines; i < lines.length; i++) {
        if (!lines[i].trim()) continue;
        if (mode === 'labels') {
          const values = fields.map(f => { const label = String(f.column); return lines[i].startsWith(`${label}:`) ? lines[i].slice(label.length + 1) : null; });
          if (values.some(v => v !== null)) add(values, { reference: p.reference, unit: p.unit, line: i + 1 });
        } else if (mode === 'tokens') {
          if (fields.length !== 1) invalid('Tokens requiere un campo.');
          for (const token of lines[i].match(/[A-Za-z0-9][A-Za-z0-9._/-]*/g) ?? []) add([token], { reference: p.reference, unit: p.unit, line: i + 1 });
        } else if (mode === 'lines') {
          const values = lines[i].split(delimiter);
          add(fields.map(f => values[typeof f.column === 'number' ? f.column : 0]), { reference: p.reference, unit: p.unit, line: i + 1 });
        } else invalid('Modo de extracción no válido.');
      }
    }
  }
  return { state: document.state, rows: out, totalRows: out.length, warnings: document.warnings ?? [], untrusted: true };
}
function columnName(index) { let out = ''; for (let n = index + 1; n; n = Math.floor((n - 1) / 26)) out = String.fromCharCode(65 + (n - 1) % 26) + out; return out; }
