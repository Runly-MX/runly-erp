// Image cache with explicit release for Runly games, keyed by a game-relative path and resolved through the game's own URL
// map (so each game's files stay inside its lazy chunk). A missing or broken file resolves to null and is simply not drawn.
// shortcut: Orbit keeps its own copy in orbit/assets.js (closed release); move it here when Orbit is next touched.
export function createImageCache(resolveUrl) {
  const images = new Map();
  function load(path) {
    if (images.has(path)) return images.get(path).promise;
    const url = resolveUrl(path);
    const img = new Image();
    img.decoding = "async";
    const entry = { img, ok: false, promise: null };
    entry.promise = url
      ? new Promise((resolve) => { img.onload = () => { entry.ok = true; resolve(img); }; img.onerror = () => resolve(null); img.src = url; })
      : Promise.resolve(null);
    images.set(path, entry);
    return entry.promise;
  }
  const releaseEntry = (e) => { if (e.img instanceof HTMLImageElement) { e.img.onload = null; e.img.onerror = null; e.img.src = ""; } };
  return {
    load,
    get(path) { const e = images.get(path); return e?.ok ? e.img : null; },
    has: (path) => images.has(path),
    // Drops every image whose path is not kept (quality switch, fewer characters).
    retain(keep) { for (const [p, e] of images) if (!keep.has(p)) { releaseEntry(e); images.delete(p); } },
    // Decoded RGBA estimate of the loaded images, in bytes.
    decodedBytes: () => [...images.values()].reduce((n, e) => n + (e.ok ? e.img.naturalWidth * e.img.naturalHeight * 4 : 0), 0),
    stats: () => ({ count: images.size, ready: [...images.values()].filter((e) => e.ok).length }),
    dispose() { for (const e of images.values()) releaseEntry(e); images.clear(); },
  };
}
