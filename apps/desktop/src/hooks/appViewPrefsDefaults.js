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
