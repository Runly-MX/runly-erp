// Pure helpers of the Home (classic and Home 2.0). No JSX / Vite imports, unit-tested.

export const HOME_VIEWS = ["inicio", "space", "apps"];

// The URL (?view=) wins so links and back/forward work; then the last view the person used.
export function resolveHomeView(param, saved) {
  if (HOME_VIEWS.includes(param)) return param;
  if (HOME_VIEWS.includes(saved)) return saved;
  return "inicio";
}

const HOME_PATHS = new Set(["/app", "/app/", "/app/home", "/app/home/"]);

// True where the Home 2.0 composer is the page's search (Inicio of the new Home),
// so the top bar must not show a second one. Derived from the route and the
// "app.view" preference, never from whether the composer has mounted yet.
// While the preference loads the Home renders nothing and the default layout is
// the new Home, so the redundant search stays hidden instead of flashing.
export function isHomeComposerRoute({ pathname, search = "", homeLayout, homeView, prefsLoading = false }) {
  if (!HOME_PATHS.has(pathname)) return false;
  if (!prefsLoading && homeLayout === "classic") return false;
  const param = new URLSearchParams(search).get("view");
  if (HOME_VIEWS.includes(param)) return param === "inicio";
  return prefsLoading || resolveHomeView(null, homeView) === "inicio";
}

export function isTypingTarget(el) {
  if (!el) return false;
  const tag = el.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || Boolean(el.isContentEditable);
}

export function getGreeting(hour = new Date().getHours()) {
  if (hour < 5) return "Buenas noches";
  if (hour < 12) return "Buenos días";
  if (hour < 19) return "Buenas tardes";
  return "Buenas noches";
}

export function getSpanishDate(date = new Date(), options = { weekday: "long", year: "numeric", month: "long", day: "numeric" }) {
  try {
    const str = date.toLocaleDateString("es-MX", options);
    return str.charAt(0).toUpperCase() + str.slice(1);
  } catch {
    return date.toLocaleDateString();
  }
}

// Home shortcuts: real quick actions and destinations, only for modules the person has.
const SHORTCUTS = [
  { id: "messages", moduleKey: "runly.chat", label: "Mis mensajes", icon: "MessageSquare", color: "#8b5cf6", target: "/app/m/runly.chat/chat/inbox" },
  { id: "quick-note", moduleKey: "runly.notes", label: "Nota rápida", color: "#f59e0b", quickAction: "quick-note" },
  { id: "meeting-schedule", moduleKey: "runly.chat", label: "Programar reunión", quickAction: "meeting-schedule" },
  { id: "work", moduleKey: null, label: "Mi trabajo", icon: "Briefcase", color: "#0ea5e9", target: "/app/work" },
];

export function buildHomeShortcuts(moduleKeys, quickActions = []) {
  const has = new Set(moduleKeys);
  return SHORTCUTS.flatMap((s) => {
    if (s.moduleKey && !has.has(s.moduleKey)) return [];
    if (!s.quickAction) return [{ id: s.id, label: s.label, icon: s.icon, color: s.color, target: s.target }];
    const qa = quickActions.find((a) => a.moduleKey === s.moduleKey && a.id === s.quickAction);
    return qa ? [{ id: s.id, label: s.label, icon: qa.icon, color: qa.color ?? s.color ?? null, run: qa.run }] : [];
  });
}
