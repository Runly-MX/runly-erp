// Runly Bump file access. Imported only by the lazy Bump chunk: Home never sees these URLs. Atlases are hashed URLs
// fetched when first drawn (?no-inline keeps them out of the JS); each manifest is its own small chunk, fetched only for
// the characters on the field and the chosen quality.
import { ARENA_ART, characterAtlas, characterManifest } from "./catalog.js";

const images = import.meta.glob("../../assets/games/bump/**/*.webp", { eager: true, query: "?no-inline", import: "default" });
const manifests = import.meta.glob("../../assets/games/bump/**/manifest-*.json", { import: "default" });
const rel = (p) => p.replace(/^.*assets\/games\/bump\//, "");
const IMAGE_URLS = Object.fromEntries(Object.entries(images).map(([p, url]) => [rel(p), url]));
const MANIFEST_LOADERS = Object.fromEntries(Object.entries(manifests).map(([p, load]) => [rel(p), load]));

export const imageUrl = (path) => IMAGE_URLS[path] ?? null;

const manifestCache = new Map();
export function loadManifest(path) {
  if (!manifestCache.has(path)) {
    const load = MANIFEST_LOADERS[path];
    manifestCache.set(path, load ? load().catch(() => null) : Promise.resolve(null));
  }
  return manifestCache.get(path);
}

export const releaseManifests = () => manifestCache.clear();

// Paths needed for a set of characters at one quality (repeated characters share one entry).
export function artPaths(characterIds, quality, arenaId = "crystal-islands") {
  const a = ARENA_ART[arenaId];
  const ids = [...new Set(characterIds)];
  return {
    images: [a.atlas(quality), a.sky(quality), ...ids.map((id) => characterAtlas(id, quality))],
    manifests: [a.manifest(quality), ...ids.map((id) => characterManifest(id, quality))],
  };
}
