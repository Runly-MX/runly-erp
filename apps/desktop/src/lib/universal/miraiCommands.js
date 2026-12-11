// "/" commands that dress or play with MirAI. Platform-level (no module needed), shown only when MirAI is
// available. Names work in Spanish and English. Pure: node --test. The engine runs `costume` items.
import { normalizeText } from "../commandPalette.js";

export const MIRAI_COMMANDS = [
  { id: "hat", title: "Ponerle un sombrero a MirAI", names: ["sombrero", "hat", "gorro", "fiesta", "party"], costume: { hat: "party" }, icon: "PartyPopper" },
  { id: "navidad", title: "Vestir a MirAI de Navidad", names: ["navidad", "christmas", "xmas", "santa"], costume: { hat: "santa" }, icon: "TreePine" },
  { id: "crown", title: "Ponerle una corona a MirAI", names: ["corona", "crown", "rey", "reina"], costume: { hat: "crown" }, icon: "Crown" },
  { id: "tophat", title: "Ponerle una chistera a MirAI", names: ["chistera", "tophat", "galera", "elegante"], costume: { hat: "tophat" }, icon: "GraduationCap" },
  { id: "cowboy", title: "Ponerle un sombrero vaquero a MirAI", names: ["vaquero", "cowboy", "texano", "oeste"], costume: { hat: "cowboy" }, icon: "Star" },
  { id: "glasses", title: "Ponerle lentes a MirAI", names: ["lentes", "glasses", "gafas"], costume: { glasses: "round" }, icon: "Glasses" },
  { id: "shades", title: "Ponerle lentes de sol a MirAI", names: ["sol", "shades", "sunglasses", "cool"], costume: { glasses: "shades" }, icon: "Sunglasses" },
  { id: "charro", title: "Ponerle un sombrero de charro a MirAI", names: ["charro", "mariachi", "mexico"], costume: { hat: "charro" }, icon: "Music" },
  { id: "grad", title: "Ponerle un birrete a MirAI", names: ["birrete", "graduacion", "grad", "graduation"], costume: { hat: "grad" }, icon: "GraduationCap" },
  { id: "catrina", title: "Ponerle flores de Día de Muertos a MirAI", names: ["catrina", "muertos", "flores", "flowers"], costume: { hat: "catrina" }, icon: "Flower2" },
  { id: "cupid", title: "Vestir a MirAI de cupido", names: ["cupido", "cupid", "amor", "valentin", "love"], costume: { hat: "cupid", extra: "wings" }, icon: "Heart" },
  { id: "newyear", title: "Vestir a MirAI de Año Nuevo", names: ["ano", "nuevo", "newyear", "fiesta2"], costume: { hat: "newyear", glasses: "stars" }, icon: "Sparkles" },
  { id: "stars", title: "Ponerle lentes de estrellas a MirAI", names: ["estrellas", "stars"], costume: { glasses: "stars" }, icon: "Star" },
  { id: "mask", title: "Ponerle un antifaz a MirAI", names: ["antifaz", "mask", "carnaval", "mascara"], costume: { glasses: "mask" }, icon: "VenetianMask" },
  { id: "mustache", title: "Ponerle bigote a MirAI", names: ["bigote", "mustache", "moustache"], costume: { extra: "mustache" }, icon: "Smile" },
  { id: "bowtie", title: "Ponerle moño a MirAI", names: ["mono", "moño", "bowtie", "corbata"], costume: { extra: "bowtie" }, icon: "Ribbon" },
  { id: "headphones", title: "Ponerle audífonos a MirAI", names: ["audifonos", "headphones", "musica", "music"], costume: { extra: "headphones" }, icon: "Headphones" },
  { id: "wings", title: "Ponerle alas a MirAI", names: ["alas", "wings", "angel"], costume: { extra: "wings" }, icon: "Feather" },
  { id: "reset", title: "Quitarle todo a MirAI", names: ["quitar", "reset", "limpiar", "normal", "nada"], costume: { hat: null, glasses: null, extra: null, color: null }, icon: "Eraser" },
  { id: "random", title: "Look sorpresa para MirAI", names: ["random", "sorpresa", "aleatorio", "azar", "dado"], random: true, icon: "Dices" },
  { id: "color", title: "Vestidor y color de MirAI", names: ["color", "colour", "pintar", "tono", "vestidor", "armario", "wardrobe", "atuendo", "outfit"], color: true, icon: "Palette" },
  { id: "play", title: "Runly Games: Orbit, Saltos y Bump", names: ["jugar", "play", "game", "juego", "juegos", "orbit"], play: true, icon: "Gamepad2" },
];

// "len" -> every command whose name starts with it; "" -> all (the "/" list).
export function resolveMiraiCommands(text) {
  const word = normalizeText(String(text ?? "").trim().split(/\s+/)[0] ?? "");
  return MIRAI_COMMANDS.filter((c) => !word || c.names.some((n) => n.startsWith(word)));
}
