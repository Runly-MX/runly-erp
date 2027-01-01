// Absolute link to a record, without the list's query string or hash.
export function recordShareUrl(href, origin) {
  if (!href) return null;
  const url = new URL(href, origin);
  url.search = "";
  url.hash = "";
  return url.toString();
}

export function qrFileName(title) {
  const slug = String(title ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, 60)
    .replace(/^-+|-+$/g, "");
  return `qr-${slug || "registro"}.png`;
}
