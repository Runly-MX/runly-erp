// Browser wiring of the sound service. The WAV urls come from a lazy glob: importing this file costs nothing, a file is
// fetched the first time that sound plays.
import { useSyncExternalStore } from "react";
import { createMiraiSounds } from "./sounds.js";

const urls = Object.fromEntries(Object.entries(import.meta.glob("../../assets/mirai/core/audio/*.wav", { query: "?url", import: "default" })).map(([p, load]) => [p.split("/").pop().replace(".wav", ""), load]));

export const miraiSounds = createMiraiSounds({
  createContext: () => { const AC = globalThis.AudioContext ?? globalThis.webkitAudioContext; return AC ? new AC() : null; },
  fetchSound: async (id) => { const url = await urls[id]?.(); if (!url) throw new Error(`no sound ${id}`); return (await fetch(url)).arrayBuffer(); },
});

// A hidden tab goes quiet; a login, logout or user switch frees the audio (the preference stays, it belongs to the device).
if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => { if (document.hidden) miraiSounds.suspend(); });
  window.addEventListener("runly:identity-change", () => miraiSounds.dispose());
}

export function useMiraiSoundPrefs() {
  return useSyncExternalStore(miraiSounds.subscribe, miraiSounds.getPrefs, miraiSounds.getPrefs);
}
