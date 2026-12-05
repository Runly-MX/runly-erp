// MirAI's wardrobe and the game launcher, kept per device. The Home commands (/hat, /lentes,
// /navidad, /jugar...) write here and the mark everywhere reads it. Pure + a tiny external store.
import { useSyncExternalStore } from "react";

const KEY = "runly.mirai.costume";
export const HATS = ["party", "santa", "crown", "tophat"];
export const GLASSES = ["round", "shades"];
const EMPTY = Object.freeze({ hat: null, glasses: null });

export function sanitizeCostume(value) {
  return { hat: HATS.includes(value?.hat) ? value.hat : null, glasses: GLASSES.includes(value?.glasses) ? value.glasses : null };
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
export const getCostume = () => current;
export function useMiraiCostume() {
  return useSyncExternalStore((cb) => { listeners.add(cb); return () => listeners.delete(cb); }, getCostume, () => EMPTY);
}

// The mini game opens from anywhere (the /jugar command, five taps on MirAI).
let playing = false;
const playListeners = new Set();
export function setPlaying(value) { playing = Boolean(value); playListeners.forEach((l) => l()); }
export function usePlaying() {
  return useSyncExternalStore((cb) => { playListeners.add(cb); return () => playListeners.delete(cb); }, () => playing, () => false);
}
