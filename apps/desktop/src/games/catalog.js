// Runly Games catalog. Each entry is metadata only; the host (components/MiraiGameHost.jsx) maps the id to its lazy
// component, so nothing of a game loads until it is chosen. Adding a game: an entry here + a lazy import in the host
// (see docs/games/RUNLY_GAMES.md).
export const GAMES = Object.freeze([
  { id: "orbit", title: "MirAI Orbit", tagline: "Orbita planetas e impulsa a MirAI de mundo en mundo. Toca en el momento justo.", tag: "Nuevo", controls: "Toque, clic o Espacio" },
  { id: "saltos", title: "Saltos", tagline: "Salta de plataforma en plataforma con MirAI. Las naranjas se rompen.", controls: "Toque, clic o teclas 1-4" },
]);

export const gameById = (id) => GAMES.find((g) => g.id === id) ?? null;
