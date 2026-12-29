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
  if (refersToMine(text)) parts.push(`"mis"/"que registre" = el usuario autenticado (nunca pidas su id)${/tarea/.test(norm(text)) ? '; tareas: find_capabilities + run_capability projects_list_tasks con input {"assignee":"yo"} (agrega "pending":true si pide pendientes)' : ''}`);
  if (/tarea/.test(norm(text)) && /pendiente|por hacer|sin terminar/.test(norm(text))) parts.push('tareas pendientes = sin terminar: en show_query_result usa filters {"open":true}');
  if (refersToPrevious(text)) parts.push('"esos/los demas" = el ultimo resultado de la conversacion (usa su resultSetId; no repitas la consulta)');
  if (/\b(a todos|a todas|todos los|todas las)\b/.test(norm(text)) && /\b(asigna\w*|cambia\w*|pon|ponles|actualiza\w*|marca\w*|mueve\w*)\b/.test(norm(text))) parts.push('cambio masivo: 1) show_query_result con module, entity y terms (tipo de equipo, marca) para obtener el resultSetId; 2) propose_action inventory.items.bulk_update con ese resultSetId y set (status, location o customField). No uses inventory_search');
  if (/\b(grupo|campo)\b/.test(norm(text))) parts.push('"grupo"/"campo X" = campo personalizado: el nombre del campo es esa palabra y lo que sigue es el VALOR/opcion; busca el campo con use_module runly.inventory + inventory_catalogs {search:"grupo"} y, si el campo y la opcion existen, propon sin preguntar');
  if (/\b(excel|xlsx|csv|exporta\w*|descarga\w*|pasame el archivo)\b/.test(norm(text))) parts.push('Excel/exportar: no generas archivos; muestra (o conserva) la tarjeta del resultado con show_query_result (resultSetId si ya existe) y di que su boton Excel descarga TODOS los registros del resultado, no solo los visibles');
  if (/\b(valor|campo|sub ?ubicacion)\b|\bt\d+\b/.test(norm(text)) && /\b(otros|cuales|cuantos|muestra\w*|busca\w*|agrupa\w*)\b/.test(norm(text))) parts.push('equipos por valor de un campo personalizado (ej. T1): show_query_result module runly.inventory, entity item, op list/count/group y terms con ese valor (el valor se resuelve contra los campos reales); agrupar: groupBy model|brand|category|location; "solo las laptops": resultAction filter con terms ["laptops"]');
  return parts.length ? `Lectura determinista de la pregunta (hoy ${iso(now.getFullYear(), now.getMonth(), now.getDate())}): ${parts.join(' | ')}. Si una modificacion depende de una interpretacion dudosa, pide aclaracion antes de proponerla.` : null;
}

// The question is about the company's own records (not general knowledge): used to refuse an answer that no tool backed.
const RECORDS = /\b(tareas?|inventarios?|equipos?|switch(es)?|computadoras?|laptops?|vehiculos?|camionetas?|compras?|ordenes? de compra|facturas?|proveedores?|contactos?|ventas?|vendi(mos|do|eron)?|numeros? de serie|series?|archivos?|proyectos?|mantenimientos?)\b/;
const ASKS = /\b(cuant[oa]s?|cuales|que|muestra(me)?|lista(me)?|busca(me)?|hay|tengo|tenemos|existe[n]?|mis|dame|dime)\b/;
export const needsErpData = (text) => { const t = norm(text); return RECORDS.test(t) && ASKS.test(t); };
// Tools that read nothing from the company: calling only these leaves a data answer unsupported.
const NON_DATA = new Set(['use_module', 'find_capabilities', 'web_search']);
export const hasDataEvidence = (toolLog = []) => toolLog.some((x) => x?.name && x.ok !== false && !x.error && !NON_DATA.has(x.name) && x.name !== 'propose_action');
export const UNVERIFIED_TEXT = 'No pude verificar esto con los datos de Runly: en este turno no se consulto ninguna fuente, asi que no confirmo ni descarto nada. Vuelve a preguntarlo o revisalo en el modulo correspondiente.';

// "busca el numero de serie SWX-002": the serial itself, only when it is introduced as a serial (never guessed from any token).
export const serialInText = (text) => { const m = /\b(?:numero de serie|serie|serial|n\/s)\s*:?\s*([a-z0-9][a-z0-9._-]{3,60})\b/i.exec(norm(text)); return m && /\d/.test(m[1]) ? m[1].toUpperCase() : null; };
