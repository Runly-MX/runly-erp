// The list's query, shared by the page fetch, the status counters and the export.
export function buildListParams({ search, filters, sortBy, sortDir }) {
  const params = new URLSearchParams();
  const term = String(search ?? "").trim();
  if (term) params.set("search", term);
  for (const [key, value] of Object.entries(filters ?? {})) {
    const text = String(value ?? "").trim();
    if (text) params.set(key, text);
  }
  if (sortBy) {
    params.set("sortBy", sortBy);
    params.set("sortDir", sortDir === "desc" ? "desc" : "asc");
  }
  return params;
}

// Appends params to a path that may already carry some (?type=repair).
export function withParams(url, params) {
  const query = String(params);
  if (!query) return url;
  return `${url}${url.includes("?") ? "&" : "?"}${query}`;
}

// A selection goes in a POST body: 1000 ids do not fit in a URL.
export function buildExportRequest({ url, format, query, ids = null }) {
  const params = new URLSearchParams(query);
  params.set("format", format);
  return {
    url: withParams(url, params),
    method: ids ? "POST" : "GET",
    body: ids ? JSON.stringify({ ids }) : undefined,
  };
}

export function fileNameFrom(disposition, fallback) {
  return /filename="?([^";]+)"?/.exec(disposition ?? "")?.[1] ?? fallback;
}
