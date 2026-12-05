// "/" commands that dress or play with MirAI. Platform-level (no module needed), shown only when MirAI is
// available. Names work in Spanish and English. Pure: node --test. The engine runs `costume` items.
import { normalizeText } from "../commandPalette.js";

export const MIRAI_COMMANDS = [
  { id: "hat", title: "Ponerle un sombrero a MirAI", names: ["sombrero", "hat", "gorro", "fiesta", "party"], costume: { hat: "party" }, icon: "PartyPopper" },
  { id: "navidad", title: "Vestir a MirAI de Navidad", names: ["navidad", "christmas", "xmas", "santa"], costume: { hat: "santa" }, icon: "TreePine" },
  { id: "crown", title: "Ponerle una corona a MirAI", names: ["corona", "crown", "rey", "reina"], costume: { hat: "crown" }, icon: "Crown" },
  { id: "tophat", title: "Ponerle una chistera a MirAI", names: ["chistera", "tophat", "galera", "elegante"], costume: { hat: "tophat" }, icon: "GraduationCap" },
  { id: "glasses", title: "Ponerle lentes a MirAI", names: ["lentes", "glasses", "gafas"], costume: { glasses: "round" }, icon: "Glasses" },
  { id: "shades", title: "Ponerle lentes de sol a MirAI", names: ["sol", "shades", "sunglasses", "cool"], costume: { glasses: "shades" }, icon: "Sunglasses" },
  { id: "reset", title: "Quitarle todo a MirAI", names: ["quitar", "reset", "limpiar", "normal", "nada"], costume: { hat: null, glasses: null }, icon: "Eraser" },
  { id: "play", title: "Jugar con MirAI: Chispas", names: ["jugar", "play", "game", "juego"], play: true, icon: "Gamepad2" },
];

// "len" -> every command whose name starts with it; "" -> all (the "/" list).
export function resolveMiraiCommands(text) {
  const word = normalizeText(String(text ?? "").trim().split(/\s+/)[0] ?? "");
  return MIRAI_COMMANDS.filter((c) => !word || c.names.some((n) => n.startsWith(word)));
}
