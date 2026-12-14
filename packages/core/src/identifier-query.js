// Deterministic reading of informal identifier searches ("hay una laptop que termina en 52NT", "algún equipo que
// empiece por ABC", "no recuerdo la serie completa, pero contiene 1234"). Shared by the Home composer and the API so
// both decide the same way, with no model. -> { q, match: 'suffix'|'prefix'|'contains', entity } or null.
// q keeps the identifier exactly as typed (serials are never rewritten); match only ranks and labels results.

const MODES = [
  ["suffix", /\b(?:termin[ae]n?|acab[ae]n?)\s+(?:en|con)\s+|\bterminaci[oó]n\s+(?:en\s+)?/i],
  ["prefix", /\b(?:empie[zc][ae]n?|comien[zc][ae]n?|inici[ae]n?)\s+(?:por|con|en)\s+/i],
  ["contains", /\b(?:contienen?|contenga|incluyen?|incluya|tienen?|tenga)\s+(?:(?:el|la|los|las)\s+)?(?:(?:texto|serie|n[uú]mero|c[oó]digo)\s+)?/i],
];
const ID_HINT = /\b(?:serie|n[uú]mero\s+de\s+(?:serie|activo)|activo|s\/n|sn|folio|c[oó]digo)\b/i;
const ENTITIES = [
  ["laptop", /\b(?:laptops?|lap|port[aá]til(?:es)?|notebooks?)\b/i],
  ["computadora", /\b(?:computadoras?|pcs?|cpus?|equipos?\s+de\s+c[oó]mputo)\b/i],
  ["switch", /\bswitch(?:es)?\b/i],
  ["router", /\b(?:routers?|ruteadores?)\b/i],
  ["impresora", /\bimpresoras?\b/i],
  ["monitor", /\bmonitor(?:es)?\b/i],
  ["telefono", /\b(?:tel[eé]fonos?|celulares?|smartphones?)\b/i],
  ["tablet", /\b(?:tablets?|tabletas?|ipads?)\b/i],
  ["servidor", /\bservidor(?:es)?\b/i],
  ["equipo", /\b(?:equipos?|dispositivos?|aparatos?|activos?)\b/i],
];
// Ordinary words that can follow a keyword ("tiene una falla"): never an identifier without a digit.
const WORD = /^[a-záéíóúñü]+$/i;
const TOKEN = /[A-Za-z0-9][A-Za-z0-9._/-]*[A-Za-z0-9]|[A-Za-z0-9]/g;

const hasDigit = (t) => /\d/.test(t);
const mixed = (t) => /\d/.test(t) && /[a-z]/i.test(t);

function cleanToken(raw) {
  return String(raw ?? "").replace(/^[«"“']+|[»"”'.,;:!?)]+$/g, "");
}

// A token right after the keyword is an identifier when it has a digit, or is an uppercase code ("ABC", "XK-") the
// person typed on purpose (two or more capitals); a plain lowercase word is not.
function identifierAfter(rest) {
  const quoted = rest.match(/^["«“']([^"»”']{2,64})["»”']/);
  if (quoted) return quoted[1].trim();
  const first = cleanToken(rest.trim().split(/\s+/)[0]);
  if (!first || first.length > 64) return null;
  if (hasDigit(first)) return first;
  if (/^[A-Z][A-Z0-9._/-]+$/.test(first) && first.length >= 2) return first;
  return null;
}

export function parseIdentifierQuery(text) {
  const s = String(text ?? "").replace(/^\s*@mirai\b[\s,:]*/i, "").trim();
  if (!s || s.length > 200) return null;
  const entity = ENTITIES.find(([, re]) => re.test(s))?.[0] ?? null;
  for (const [match, re] of MODES) {
    const m = s.match(re);
    if (!m) continue;
    const q = identifierAfter(s.slice(m.index + m[0].length));
    // "tiene 52NT al final" / "al principio" says where, even with a generic verb.
    const where = match !== "contains" ? match : /\bal\s+final\b/i.test(s) ? "suffix" : /\bal\s+(?:inicio|principio)\b/i.test(s) ? "prefix" : match;
    if (q) return { q, match: where, entity };
  }
  // No keyword: one mixed letters+digits code of 5+ characters next to an equipment word or a serial hint
  // ("¿tenemos el equipo 5CD1234XYZ?"). Years, quantities and plain numbers never qualify.
  if (!entity && !ID_HINT.test(s)) return null;
  // A longer sentence that merely mentions the equipment and a code is a statement or an instruction ("mi equipo X esta ahora en el area T7"), not a lookup.
  if (s.split(/\s+/).length > 8) return null;
  const codes = (s.match(TOKEN) ?? []).map(cleanToken).filter((t) => t.length >= 5 && mixed(t) && !WORD.test(t));
  return codes.length === 1 ? { q: codes[0], match: "contains", entity } : null;
}

// Where an identifier sits in a value: 'exact', 'prefix', 'suffix', 'contains' or null. Case and separators ignored;
// the stored value is never changed.
export function identifierMatch(value, q) {
  const fold = (v) => String(v ?? "").toLowerCase().replace(/[\s._/-]+/g, "");
  const v = fold(value);
  const t = fold(q);
  if (!v || !t) return null;
  if (v === t) return "exact";
  if (v.startsWith(t)) return "prefix";
  if (v.endsWith(t)) return "suffix";
  return v.includes(t) ? "contains" : null;
}
