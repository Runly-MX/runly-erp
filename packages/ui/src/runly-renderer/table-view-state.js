// Remembers a list's page / search / filters / sort for the browser session, so
// coming back from a record (or switching module and returning) lands on the
// same page with the same filters instead of resetting to page 1.
const PREFIX = "runly.tableview.";

function storageKeyFor(scope) {
  return scope ? `${PREFIX}${scope}` : null;
}

export function loadTableViewState(scope) {
  const key = storageKeyFor(scope);
  if (!key) return null;
  try {
    const raw = window.sessionStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

export function saveTableViewState(scope, state) {
  const key = storageKeyFor(scope);
  if (!key) return;
  try {
    window.sessionStorage.setItem(key, JSON.stringify(state));
  } catch {
    // Storage unavailable (private mode / quota): the list just won't be remembered.
  }
}

// Filters and search in the URL (?status=maintenance&q=abc) for the declared
// filters (FilterMenu specs). Other query params are never touched.
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function urlKeys(spec) {
  return spec.type === "daterange" ? [spec.fromKey, spec.toKey] : [spec.key];
}

// null when the URL carries no filter or search.
export function readUrlView(queryString, specs) {
  const params = new URLSearchParams(queryString);
  const filters = {};
  for (const spec of specs) {
    for (const key of urlKeys(spec)) {
      const raw = params.get(key);
      if (!raw) continue;
      if (spec.type === "daterange") {
        if (DATE_RE.test(raw)) filters[key] = raw;
        continue;
      }
      const allowed = new Set((spec.options ?? []).map((o) => String(o.value)));
      if (spec.type === "multiselect") {
        const values = raw.split(",").filter((v) => allowed.has(v));
        if (values.length) filters[key] = values;
      } else if (allowed.has(raw)) {
        filters[key] = raw;
      }
    }
  }
  const search = params.get("q") ?? "";
  return search || Object.keys(filters).length ? { filters, search } : null;
}

// The query string ("" or "?...") that describes the current filters and search.
export function writeUrlView(queryString, specs, filters, search) {
  const params = new URLSearchParams(queryString);
  for (const key of [...specs.flatMap(urlKeys), "q"]) params.delete(key);
  for (const key of specs.flatMap(urlKeys)) {
    const value = String(filters?.[key] ?? "");
    if (value) params.set(key, value);
  }
  if (String(search ?? "").trim()) params.set("q", String(search).trim());
  const query = params.toString();
  return query ? `?${query}` : "";
}

// What the list opens with. A URL that describes the saved view (Back) restores
// all of it; a different one wins for this visit on a clean page and selection.
export function resolveInitialView(saved, urlView, specs) {
  if (!urlView) return { view: saved, fromUrl: false };
  const describe = (v) => writeUrlView("", specs, v?.filters, v?.search);
  if (saved && describe(saved) === describe(urlView)) return { view: saved, fromUrl: false };
  return {
    view: { ...urlView, page: 1, sortBy: saved?.sortBy ?? "", sortDir: saved?.sortDir ?? "asc", selectedIds: [] },
    fromUrl: true,
  };
}
