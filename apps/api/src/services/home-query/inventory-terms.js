// Maps leftover words of a Home query ("cisco", "bodega", "switches") to real
// inventory catalog entries of the active company. Exact matches (ignoring
// accents, case and plurals) resolve; several exact matches, or only a close
// spelling, become a question; nothing is ever guessed silently.
import { AREA_NONE } from '../inventory-query.js';
import { canViewArea } from '../inventory-scope.js';

export const TERM_DIMENSIONS = {
  brandId: 'Marca',
  categoryId: 'Tipo',
  modelId: 'Modelo',
  locationId: 'Ubicación',
  areaId: 'Área',
  conditionId: 'Condición',
  customField: 'Campo personalizado',
};
const MAX_PHRASE = 4;
const CATALOG_LIMIT = 2000;

export function normalizeWords(text) {
  return String(text ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9ñ]+/g, ' ').trim().split(' ').filter(Boolean);
}

// Same light Spanish plural stemmer as the browser (apps/desktop/src/lib/universal/textMatch.js).
export function stem(word) {
  let w = word;
  if (w.length <= 3) return w;
  if (w.endsWith('s') && !w.endsWith('ss')) w = w.slice(0, -1);
  if (w.length > 4 && w.endsWith('e') && !/[aeiou]e$/.test(w)) w = w.slice(0, -1);
  return w;
}

const keyOf = (words) => words.map(stem).join(' ');

function distance(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i += 1) {
    const cur = [i];
    for (let j = 1; j <= b.length; j += 1) cur.push(Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)));
    prev = cur;
  }
  return prev[b.length];
}

// entries: [{ filterKey, id, label }] -> { filters: { key: { id, label } }, ambiguities, unmatched }
export function matchTerms(terms, entries) {
  const words = normalizeWords((terms ?? []).join(' '));
  const index = new Map();
  for (const entry of entries) {
    const key = keyOf(normalizeWords(entry.label));
    if (!key) continue;
    index.set(key, [...(index.get(key) ?? []), entry]);
  }
  const filters = {};
  const ambiguities = [];
  const unmatched = [];
  const option = (e) => ({ filterKey: e.filterKey, id: e.id, label: e.label, dimension: e.dimension ?? TERM_DIMENSIONS[e.filterKey] });
  let i = 0;
  while (i < words.length) {
    let hit = null;
    for (let n = Math.min(MAX_PHRASE, words.length - i); n >= 1 && !hit; n -= 1) {
      const found = index.get(keyOf(words.slice(i, i + n)));
      if (found) hit = { n, found, term: words.slice(i, i + n).join(' ') };
    }
    if (hit) {
      i += hit.n;
      const distinct = [...new Map(hit.found.map((e) => [`${e.filterKey}:${e.id}`, e])).values()];
      if (distinct.length === 1 && !filters[distinct[0].filterKey]) filters[distinct[0].filterKey] = { id: distinct[0].id, label: distinct[0].label };
      else if (distinct.length === 1) ambiguities.push({ term: hit.term, reason: 'one-per-filter', options: [option(distinct[0])] });
      else ambiguities.push({ term: hit.term, reason: 'several', options: distinct.slice(0, 8).map(option) });
      continue;
    }
    const word = words[i];
    i += 1;
    const s = stem(word);
    const close = [];
    if (s.length >= 3) {
      for (const [key, list] of index) {
        if ((s.length >= 4 && key.startsWith(s)) || (s.length >= 5 && distance(s, key, 1) <= 1)) close.push(...list);
        if (close.length >= 8) break;
      }
    }
    if (close.length) ambiguities.push({ term: word, reason: 'similar', options: close.slice(0, 8).map(option) });
    else unmatched.push(word);
  }
  return { filters, ambiguities, unmatched };
}

// Catalog entries the caller may filter by. Areas are limited to the caller's area scope.
export async function loadCatalogEntries(prisma, companyId, scope) {
  const where = { companyId, enabled: true };
  const pick = { id: true, name: true };
  const [brands, categories, locations, areas, models, conditions, customValues] = await Promise.all([
    prisma.invBrand.findMany({ where, select: pick, take: CATALOG_LIMIT }),
    prisma.invCategory.findMany({ where, select: pick, take: CATALOG_LIMIT }),
    prisma.invLocation.findMany({ where, select: pick, take: CATALOG_LIMIT }),
    prisma.invArea.findMany({ where, select: pick, take: CATALOG_LIMIT }),
    prisma.invModel.findMany({ where, select: pick, take: CATALOG_LIMIT }),
    prisma.invCondition.findMany({ where, select: pick, take: CATALOG_LIMIT }),
    // CIA03: values people typed in text/select custom fields ("T1") are filterable words, as fieldId::value.
    prisma.invCustomFieldValue?.findMany({ where: { value: { not: null }, field: { companyId, enabled: true, fieldType: { in: ['text', 'select'] } } }, distinct: ['fieldId', 'value'], select: { fieldId: true, value: true }, take: CATALOG_LIMIT }) ?? [],
  ]);
  const visibleArea = (a) => !scope || scope.all || canViewArea(scope, a.id);
  return [
    ...brands.map((r) => ({ filterKey: 'brandId', id: r.id, label: r.name })),
    ...categories.map((r) => ({ filterKey: 'categoryId', id: r.id, label: r.name })),
    ...locations.map((r) => ({ filterKey: 'locationId', id: r.id, label: r.name })),
    ...areas.filter(visibleArea).map((r) => ({ filterKey: 'areaId', id: r.id, label: r.name })),
    ...models.map((r) => ({ filterKey: 'modelId', id: r.id, label: r.name })),
    ...conditions.map((r) => ({ filterKey: 'conditionId', id: r.id, label: r.name })),
    ...(customValues ?? []).filter((r) => r.value.trim()).map((r) => ({ filterKey: 'customField', id: `${r.fieldId}::${r.value}`, label: r.value })),
  ];
}

// Labels of the id filters already in a plan (a continuation or a removed chip sends ids only).
export async function labelIdFilters(prisma, companyId, filters, scope) {
  const tables = { brandId: 'invBrand', categoryId: 'invCategory', locationId: 'invLocation', areaId: 'invArea', modelId: 'invModel', conditionId: 'invCondition' };
  const out = {};
  if (filters.customField) {
    const at = String(filters.customField).indexOf('::');
    const field = at > 0 ? await prisma.invCustomField.findFirst({ where: { id: String(filters.customField).slice(0, at), companyId }, select: { label: true } }) : null;
    out.customField = field ? `${field.label} = ${String(filters.customField).slice(at + 2)}` : null;
  }
  await Promise.all(Object.entries(tables).map(async ([key, table]) => {
    const id = filters[key];
    if (!id) return;
    if (key === 'areaId' && id === AREA_NONE) { out[key] = 'General'; return; }
    const row = await prisma[table].findFirst({ where: { id, companyId }, select: { id: true, name: true } });
    // An area outside the caller's scope reads exactly like one that does not exist.
    out[key] = row && (key !== 'areaId' || !scope || scope.all || canViewArea(scope, row.id)) ? row.name : null;
  }));
  return out;
}
