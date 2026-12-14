// MI03 essential: deterministic reading of the everyday expressions MirAI must not guess ("este mes", "mis tareas", "esos equipos").
// It only resolves what is unambiguous and hands the model a one-line hint; the model still chooses the capability and filters.
const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const norm = (s) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const iso = (y, m, d) => `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
const monthRange = (y, m) => ({ from: iso(y, m, 1), to: iso(y, m, new Date(Date.UTC(y, m + 1, 0)).getUTCDate()) });

// Returns [{ label, from, to }] (inclusive local dates). A bare month name means its latest occurrence not in the future.
export function resolvePeriods(text, now = new Date()) {
  const t = norm(text), y = now.getFullYear(), m = now.getMonth(), out = [];
  if (/\b(este|en el) mes\b|\bdel mes\b/.test(t) && !/mes (anterior|pasado)/.test(t)) out.push({ label: 'este mes', ...monthRange(y, m) });
  if (/mes (anterior|pasado)/.test(t)) out.push({ label: 'mes anterior', ...(m === 0 ? monthRange(y - 1, 11) : monthRange(y, m - 1)) });
  if (/\bhoy\b/.test(t)) out.push({ label: 'hoy', from: iso(y, m, now.getDate()), to: iso(y, m, now.getDate()) });
  if (/\b(este|del) ano\b/.test(t)) out.push({ label: 'este año', from: iso(y, 0, 1), to: iso(y, 11, 31) });
  if (/ano (anterior|pasado)/.test(t)) out.push({ label: 'año anterior', from: iso(y - 1, 0, 1), to: iso(y - 1, 11, 31) });
  for (const [i, name] of MONTHS.entries()) {
    if (!new RegExp(`\\b${name}\\b`).test(t)) continue;
    const yr = /\b(20\d\d)\b/.exec(t)?.[1] ? Number(/\b(20\d\d)\b/.exec(t)[1]) : (i > m ? y - 1 : y);
    out.push({ label: `${name} ${yr}`, ...monthRange(yr, i) });
  }
  return out;
}

export const refersToMine = (text) => /\b(mis|mi lista|asignad[oa]s? a mi|que (yo )?(registre|cree|cargue))\b/.test(norm(text));
export const refersToPrevious = (text) => /\b(esos|esas|estos|estas|los demas|las demas|de ahi|esos resultados)\b/.test(norm(text));

export function semanticsHint(text, now = new Date()) {
  const parts = [];
  const periods = resolvePeriods(text, now);
  if (periods.length) parts.push(`periodos: ${periods.map((p) => `${p.label}=${p.from}..${p.to}`).join('; ')}`);
  if (refersToMine(text)) parts.push(`"mis"/"que registre" = el usuario autenticado (nunca pidas su id)${/tarea/.test(norm(text)) ? '; tareas: find_capabilities + run_capability projects_list_tasks con input {"assignee":"yo"}' : ''}`);
  if (refersToPrevious(text)) parts.push('"esos/los demas" = el ultimo resultado de la conversacion (usa su resultSetId; no repitas la consulta)');
  return parts.length ? `Lectura determinista de la pregunta (hoy ${iso(now.getFullYear(), now.getMonth(), now.getDate())}): ${parts.join(' | ')}. Si una modificacion depende de una interpretacion dudosa, pide aclaracion antes de proponerla.` : null;
}
