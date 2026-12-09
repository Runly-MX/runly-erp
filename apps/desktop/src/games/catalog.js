// Runly Games catalog. Each entry is metadata plus a reader of the person's local record (each game keeps its own
// storage); the host (components/MiraiGameHost.jsx) maps the id to its lazy component, so nothing of a game's engine or
// art loads until it is chosen. Adding a game: an entry here + a lazy import in the host (docs/games/RUNLY_GAMES.md).
import { createGameStore } from "./shared/gameStore.js";
import { readBest } from "../lib/miraiGame.js";

export const GAMES = Object.freeze([
  { id: "orbit", title: "MirAI Orbit", tagline: "Orbita planetas e impulsa a MirAI de mundo en mundo. Toca en el momento justo.", tag: "Nuevo", controls: "Toque, clic o Espacio", best: (scope) => createGameStore("orbit", scope).best() },
  { id: "saltos", title: "Saltos", tagline: "Salta de plataforma en plataforma con MirAI. Las naranjas se rompen.", controls: "Toque, clic o teclas 1-4", best: (scope) => readBest(scope.userId) },
  { id: "bump", title: "Runly Bump", tagline: "Último en pie: empuja a los demás fuera de la isla antes de que se desmorone.", tag: "Labs", lab: true, controls: "WASD o flechas, Espacio y E; joystick en táctil", bestLabel: "Partidas ganadas", best: (scope) => createGameStore("bump", scope).best() },
]);

// Labs (unfinished games) show only in development builds or with the local flag runly.games.labs = "1", so publishing
// main never exposes them to people.
const labsEnabled = () => {
  if (import.meta.env?.DEV) return true;
  try { return globalThis.localStorage?.getItem("runly.games.labs") === "1"; } catch { return false; }
};
// granted: { [id]: true } for Labs games the server opened to this person (Runly Bump Founder Preview).
export const visibleGames = (granted = {}) => GAMES.filter((g) => !g.lab || labsEnabled() || granted[g.id]);

// -> { bump: true } when the API grants Runly Bump to this person without the Labs flag. Never throws.
export async function serverAccessGames(token) {
  if (!token || labsEnabled()) return {};
  try {
    const { runly } = await import("../lib/runly");
    const a = await runly.games.access(token);
    return a?.shell || a?.online ? { bump: true } : {};
  } catch { return {}; }
}

export const gameById = (id) => GAMES.find((g) => g.id === id) ?? null;
