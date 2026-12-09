// Runly Games catalog. Each entry is metadata plus a reader of the person's local record (each game keeps its own
// storage); the host (components/MiraiGameHost.jsx) maps the id to its lazy component, so nothing of a game's engine or
// art loads until it is chosen. Adding a game: an entry here + a lazy import in the host (docs/games/RUNLY_GAMES.md).
import { createGameStore } from "./shared/gameStore.js";
import { readBest } from "../lib/miraiGame.js";

export const GAMES = Object.freeze([
  { id: "orbit", title: "MirAI Orbit", tagline: "Orbita planetas e impulsa a MirAI de mundo en mundo. Toca en el momento justo.", tag: "Nuevo", controls: "Toque, clic o Espacio", best: (scope) => createGameStore("orbit", scope).best() },
  { id: "saltos", title: "Saltos", tagline: "Salta de plataforma en plataforma con MirAI. Las naranjas se rompen.", controls: "Toque, clic o teclas 1-4", best: (scope) => readBest(scope.userId) },
  { id: "bump", title: "Runly Bump", tagline: "Laboratorio del motor: empuja, protégete y no caigas de la isla.", tag: "Laboratorio", lab: true, controls: "WASD o flechas, Espacio y E; joystick en táctil", best: () => 0 },
]);

// Labs (unfinished games) show only in development builds or with the local flag runly.games.labs = "1", so publishing
// main never exposes them to people.
const labsEnabled = () => {
  if (import.meta.env?.DEV) return true;
  try { return globalThis.localStorage?.getItem("runly.games.labs") === "1"; } catch { return false; }
};
export const visibleGames = () => GAMES.filter((g) => !g.lab || labsEnabled());

export const gameById = (id) => GAMES.find((g) => g.id === id) ?? null;
