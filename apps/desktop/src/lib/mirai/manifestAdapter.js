// Turns a packaged manifest (schema "mirai-assets/1", see the sample in docs/MIRAI_ART_INTEGRATION_V1.md) into registry
// entries. Pure: file loading is injected, so the same code is tested in node and bundled by Vite.
//   loaders: (relativeFile) => { value } | { load }   (null when the file is not part of the bundle)
// Pieces register under their legacyId (the id the costume already stores: "party", "round", "wings"), which is what
// makes a real asset replace the legacy placeholder with no change to saved outfits.
const LAYER_ORDER = { "orbit-back": 10, orb: 20, shine: 30, "orbit-front": 40, visor: 50, spark: 90 };
const MOOD_ORDER = 60;
// Draw order of accessories (anchors.json layerOrder): hat, glasses, mustache, bow tie, headphones. Wings sit behind the body.
const EXTRA_ORDER = { wings: 5, mustache: 130, bowtie: 140, headphones: 150 };
const SLOT_ORDER = { hat: 100, glasses: 120 };
const TOPMOST = 110; // a hat flagged drawOrder:"topmost" (Santa) is drawn over the other hats' slot

export function entriesFromManifest(manifest, loaders) {
  const out = [];
  const add = (entry, file) => {
    const src = loaders(file);
    if (!src) return;
    out.push({ ...entry, file, ...src });
  };
  for (const l of manifest.character?.vectorLayers ?? []) add({ id: l.id, kind: "layer", order: LAYER_ORDER[l.id] ?? 50 }, l.file);
  if (manifest.character?.micro) add({ id: "micro", kind: "layer", order: 0, variant: "micro" }, manifest.character.micro);
  for (const m of manifest.character?.moods ?? []) add({ id: m.id, kind: "mood", order: MOOD_ORDER }, m.file);
  for (const p of manifest.character?.pieces ?? []) {
    const id = p.legacyId ?? p.id;
    const order = p.behindBody ? EXTRA_ORDER.wings : p.slot === "extra" ? EXTRA_ORDER[id] ?? 130 : p.drawOrder === "topmost" ? TOPMOST : SLOT_ORDER[p.slot] ?? 100;
    add({ id, kind: p.slot, anchor: p.anchor, order, assetId: p.id, behindBody: Boolean(p.behindBody), holiday: p.holiday ?? null }, p.file);
  }
  for (const a of manifest.play?.assets ?? []) add({ id: a.id, kind: "game", size: a.size, tintable: Boolean(a.tintable) }, a.file);
  return out;
}
