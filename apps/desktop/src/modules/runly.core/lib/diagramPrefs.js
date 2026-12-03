// Presentation preferences of the Data Designer (node positions, diagram or list), kept per
// browser and per module key. They are not part of the module definition: opening or moving
// things never changes what the module means.
const key = (moduleKey) => `runly.builder.diagram.${moduleKey || "draft"}`;

export function loadPositions(moduleKey) {
  try {
    const raw = JSON.parse(localStorage.getItem(key(moduleKey)) ?? "null");
    return raw && typeof raw === "object" ? raw : {};
  } catch { return {}; }
}

export function savePositions(moduleKey, positions) {
  try { localStorage.setItem(key(moduleKey), JSON.stringify(positions)); } catch { /* private mode: layout just is not remembered */ }
}

export function clearPositions(moduleKey) {
  try { localStorage.removeItem(key(moduleKey)); } catch { /* nothing to clear */ }
}
