// MirAI's wardrobe and the game launcher, kept per device. The Home commands (/hat, /lentes,
// /navidad, /jugar...) write here and the mark everywhere reads it. Pure + a tiny external store.
import { useSyncExternalStore } from "react";

const KEY = "runly.mirai.costume";
export const HATS = ["party", "santa", "crown", "tophat", "cowboy", "charro", "grad", "catrina", "cupid", "newyear"];
export const COLORS = ["#7c3aed", "#2563eb", "#0891b2", "#059669", "#d97706", "#e11d48", "#db2777", "#475569"];
export const GLASSES = ["round", "shades", "stars", "mask"];
export const EXTRAS = ["mustache", "bowtie", "headphones", "wings"];
const EMPTY = Object.freeze({ hat: null, glasses: null, extra: null, color: null });

export function sanitizeCostume(value) {
  return { hat: HATS.includes(value?.hat) ? value.hat : null, glasses: GLASSES.includes(value?.glasses) ? value.glasses : null, extra: EXTRAS.includes(value?.extra) ? value.extra : null, color: /^#[0-9a-f]{6}$/i.test(value?.color ?? "") ? value.color : null };
}

let current = EMPTY;
try { current = sanitizeCostume(JSON.parse(globalThis.localStorage?.getItem(KEY) ?? "null")); } catch { current = EMPTY; }
const listeners = new Set();
const emit = () => listeners.forEach((l) => l());

export function setCostume(patch) {
  current = sanitizeCostume({ ...current, ...patch });
  try { globalThis.localStorage?.setItem(KEY, JSON.stringify(current)); } catch { /* storage unavailable: the outfit lasts this session */ }
  emit();
}
const pick = (list) => list[Math.floor(Math.random() * list.length)];
// A surprise outfit: a random hat (or none), glasses (or none) and tint.
export const randomCostume = () => ({ hat: pick([...HATS, null]), glasses: pick([...GLASSES, null]), extra: pick([...EXTRAS, null]), color: pick(COLORS) });
export const getCostume = () => current;
export function useMiraiCostume() {
  return useSyncExternalStore((cb) => { listeners.add(cb); return () => listeners.delete(cb); }, getCostume, () => EMPTY);
}

// The games open from anywhere (the /jugar command, five taps on MirAI): true opens the Runly Games catalog, a game id
// ("saltos", "orbit") opens that game, false closes.
let playing = false;
const playListeners = new Set();
export function setPlaying(value) { playing = value === true ? "catalog" : value || false; playListeners.forEach((l) => l()); }
export const getPlaying = () => playing;
// The color picker dialog, opened by /color.
let coloring = false;
const colorListeners = new Set();
export function setColoring(value) { coloring = Boolean(value); colorListeners.forEach((l) => l()); }
export function useColoring() {
  return useSyncExternalStore((cb) => { colorListeners.add(cb); return () => colorListeners.delete(cb); }, () => coloring, () => false);
}
export function usePlaying() {
  return useSyncExternalStore((cb) => { playListeners.add(cb); return () => playListeners.delete(cb); }, () => playing, () => false);
}
