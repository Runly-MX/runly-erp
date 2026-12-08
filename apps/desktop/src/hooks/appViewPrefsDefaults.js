// Default values for the "app.view" user preference (launcher / home screen).
// Kept in its own module so it can be unit-tested without pulling in the
// react-query / auth wiring of useAppViewPrefs.js.
export const DEFAULTS = {
  sortMode: "az",
  viewMode: "cards",
  favoritesFirst: true,
  favorites: [],
  // Home 2.0 flag: "workspace" (new Home) or "classic" (previous Home, kept while it is validated).
  homeLayout: "workspace",
  // Last Home view: "inicio" | "space" | "apps".
  homeView: "inicio",
};

// A stored "app.view" value is never trusted: anything that is not a plain object, or a field of the
// wrong type, falls back to the default so a bad or missing preference can never break the Home.
export function normalizeAppViewPrefs(value) {
  const v = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  const pick = (key, ok) => (ok(v[key]) ? v[key] : DEFAULTS[key]);
  return {
    sortMode: pick("sortMode", (x) => typeof x === "string"),
    viewMode: pick("viewMode", (x) => typeof x === "string"),
    favoritesFirst: pick("favoritesFirst", (x) => typeof x === "boolean"),
    favorites: Array.isArray(v.favorites) ? v.favorites.filter((k) => typeof k === "string") : DEFAULTS.favorites,
    homeLayout: pick("homeLayout", (x) => x === "workspace" || x === "classic"),
    homeView: pick("homeView", (x) => typeof x === "string"),
  };
}
