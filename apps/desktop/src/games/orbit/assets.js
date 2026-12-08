// Orbit art and sound URLs. This module is only imported by the lazy Orbit chunk, so Home never sees these URLs; the files
// are fetched when an image or sound is first requested. Vite hashes every file (long cache, no stale art after an update).
const files = import.meta.glob("../../assets/games/orbit/**/*.{webp,svg,ogg,mp3}", { eager: true, query: "?no-inline", import: "default" });
const URLS = Object.fromEntries(Object.entries(files).map(([p, url]) => [p.replace(/^.*assets\/games\/orbit\//, ""), url]));

export const assetUrl = (path) => URLS[path] ?? null;

// Images grouped by when they are needed. The region art loads per region; the rest when a run starts.
export const REGION_ART = (region) => [`environments/${region}.webp`, `environments/${region}-stars-0.webp`, `environments/${region}-stars-1.webp`, `environments/${region}-ribbon.webp`];
export const CORE_ART = [
  ...["crystal", "garden", "gas", "ice", "moon", "ocean", "ringed", "station", "volcanic"].map((k) => `planets/${k}.webp`),
  ...["star", "crystal", "shield-glass", "magnet", "time-warp"].map((k) => `collectibles/${k}.webp`),
  ...["asteroid", "comet", "black-hole", "solar-flare"].map((k) => `hazards/${k}.webp`),
  "character/flight.webp", "character/celebrate.webp", "character/surprised.webp", "character/head.webp",
  ...["neutral", "happy", "blink", "surprised", "focused", "sad", "dizzy", "celebrate"].map((e) => `character/expressions/${e}.webp`),
  ...["gravity-ripple", "capture", "capture-perfect", "impact-ring", "shield-pulse", "spark"].map((k) => `effects/${k}.svg`),
];
export const SUIT_ART = (suit) => ["torso", "left-arm", "right-arm"].map((p) => `character/${suit}-${p}.webp`);
export const ACCESSORY_ART = (id) => (id && id !== "none" ? [`wardrobe/${id}.svg`] : []);

// A small image cache with explicit release. A missing or broken file resolves to null and is simply not drawn.
export function createImageCache() {
  const images = new Map();
  function load(path) {
    if (images.has(path)) return images.get(path).promise;
    const url = assetUrl(path);
    const img = new Image();
    img.decoding = "async";
    const entry = { img, ok: false, promise: null };
    entry.promise = url
      ? new Promise((resolve) => { img.onload = () => { entry.ok = true; resolve(img); }; img.onerror = () => resolve(null); img.src = url; })
      : Promise.resolve(null);
    images.set(path, entry);
    return entry.promise;
  }
  return {
    load,
    loadAll: (paths) => Promise.all(paths.map(load)),
    // Synchronous read for the renderer: null until loaded.
    get(path) { const e = images.get(path); return e?.ok ? e.img : null; },
    set(path, canvasOrImage) { images.set(path, { img: canvasOrImage, ok: true, promise: Promise.resolve(canvasOrImage) }); },
    stats: () => ({ count: images.size, ready: [...images.values()].filter((e) => e.ok).length }),
    dispose() {
      for (const e of images.values()) {
        if (e.img instanceof HTMLImageElement) { e.img.onload = null; e.img.onerror = null; e.img.src = ""; }
        else if (e.img && "width" in e.img) { e.img.width = 0; e.img.height = 0; }
      }
      images.clear();
    },
  };
}
