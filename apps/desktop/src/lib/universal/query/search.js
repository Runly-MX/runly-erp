// Block E: deterministic search phrasing in the Home composer ("busca ...", "documentos que mencionen ...",
// "fotografías donde aparezca ..."). Pure: returns the recipe stored with the turn ({ q, scope, fileKind }) or null
// when the text is not phrased as a search. No model is involved.

import { parseIdentifierQuery } from "@runly/core/browser";

const VERB = /^(?:busca(?:r|me)?|b[uú]scame|encuentra(?:me)?|encu[eé]ntrame)\s+/i;
const DOCS = /^(?:los\s+|las\s+)?(documentos|archivos|pdfs?|hojas(?:\s+de\s+c[aá]lculo)?|excel)\s+(?:que\s+(?:mencionen|digan|contengan|hablen\s+de)|donde\s+(?:aparezca|diga|se\s+mencione)|con|sobre)\s+/i;
const IMAGES = /^(?:las\s+|los\s+)?(?:fotograf[ií]as|fotos|im[aá]genes)\s+(?:donde\s+(?:aparezca|salga|se\s+vea)|que\s+(?:muestren|tengan)|con|de)\s+/i;
const SCOPE_SUFFIX = [
  [/\s+en\s+(?:el\s+)?contenido(?:\s+de\s+(?:los\s+)?(?:archivos|documentos))?$/i, "content"],
  [/\s+dentro\s+de\s+(?:los\s+)?(?:archivos|documentos)$/i, "content"],
  [/\s+en\s+(?:los\s+|mis\s+)?(?:archivos|documentos)$/i, "files"],
  [/\s+en\s+(?:el\s+)?inventario$/i, "inventory"],
  [/\s+en\s+(?:los\s+|mis\s+)?(?:m[oó]dulos|registros)$/i, "modules"],
];
const DOC_KIND = { pdf: "pdf", pdfs: "pdf", excel: "sheet", hojas: "sheet" };

function unquote(text) {
  const m = text.match(/["«“]([^"»”]{1,200})["»”]/);
  return (m ? m[1] : text).trim().replace(/[.?!]+$/, "");
}

export function parseSearch(text) {
  // "Hay una laptop que termina en 52NT": the identifier alone is searched (every word of the sentence would never match).
  const ident = parseIdentifierQuery(text);
  if (ident) return { q: ident.q, scope: "all", fileKind: null, match: ident.match };
  let rest = String(text ?? "").trim();
  let scope = "all";
  let fileKind = null;
  let matched = false;
  if (VERB.test(rest)) {
    rest = rest.replace(VERB, "");
    matched = true;
  }
  const docs = rest.match(DOCS);
  const images = !docs && rest.match(IMAGES);
  if (docs) {
    rest = rest.slice(docs[0].length);
    scope = "content";
    fileKind = DOC_KIND[docs[1].toLowerCase().split(/\s+/)[0]] ?? null;
    matched = true;
  } else if (images) {
    rest = rest.slice(images[0].length);
    scope = "content";
    fileKind = "image";
    matched = true;
  }
  for (const [re, s] of SCOPE_SUFFIX) {
    if (re.test(rest)) {
      rest = rest.replace(re, "");
      if (scope === "all") scope = s;
      matched = true;
      break;
    }
  }
  const q = unquote(rest);
  if (!matched || !q) return null;
  return { q: q.slice(0, 200), scope, fileKind };
}

// A continuation over the previous search ("solo las imágenes", "solo PDF", "solo en archivos"): the change only.
const ONLY = /^(?:y\s+)?solo\s+(?:las\s+|los\s+|en\s+(?:el\s+|los\s+)?)?(.+?)[.?!]*$/i;
const REFINE = [
  [/^(?:im[aá]genes|fotos|fotograf[ií]as)$/i, { fileKind: "image" }],
  [/^pdfs?$/i, { fileKind: "pdf" }],
  [/^(?:excel|hojas(?:\s+de\s+c[aá]lculo)?)$/i, { fileKind: "sheet" }],
  [/^(?:word|documentos\s+de\s+texto)$/i, { fileKind: "doc" }],
  [/^(?:archivos|documentos)$/i, { scope: "files", fileKind: null }],
  [/^contenido$/i, { scope: "content" }],
  [/^inventario$/i, { scope: "inventory", fileKind: null }],
  [/^(?:m[oó]dulos|registros)$/i, { scope: "modules", fileKind: null }],
];

export function parseSearchRefinement(text) {
  const m = String(text ?? "").trim().match(ONLY);
  if (!m) return null;
  for (const [re, change] of REFINE) if (re.test(m[1].trim())) return change;
  return null;
}

// Splits a snippet into plain and matched pieces for <mark> (text only, never HTML). Matching ignores case and accents;
// each character is folded on its own so positions in the folded text are positions in the original.
const fold = (c) => c.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().charAt(0) || c;
export function highlightParts(text, terms = []) {
  const chars = Array.from(String(text ?? ""));
  const folded = chars.map(fold).join("");
  const words = [...new Set(terms.map((t) => Array.from(String(t)).map(fold).join("")).filter((t) => t.length >= 2))];
  const hit = new Array(chars.length).fill(false);
  for (const w of words) for (let at = folded.indexOf(w); at >= 0; at = folded.indexOf(w, at + 1)) hit.fill(true, at, at + w.length);
  const parts = [];
  chars.forEach((c, i) => {
    const last = parts.at(-1);
    if (last && last.hit === hit[i]) last.text += c;
    else parts.push({ text: c, hit: hit[i] });
  });
  return parts;
}

// A file-kind filter only makes sense over files; the inventory and module scopes drop it.
export function refineSearch(prev, change) {
  const next = { ...prev, ...change };
  if (change.fileKind && (next.scope === "modules" || next.scope === "inventory")) next.scope = "files";
  return next;
}
