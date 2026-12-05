// Sub-pages that modules declare in manifest.homeSearch.pages (settings, reports...), so
// Ctrl+K and the Home composer find them ("ocr" -> Archivos y OCR). Only for modules the
// person has; a page with a `permission` also needs it (admins always pass).
import { moduleContributions } from "./universal/moduleContributions.js";

export function visibleSettingsPages(availableModules, profile = null) {
  const can = (key) => !key || Boolean(profile?.isAdmin || profile?.permissions?.includes(key));
  return moduleContributions(availableModules).pages
    .filter((p) => can(p.permission))
    .map((p) => {
      const module = availableModules.find((m) => m.key === p.moduleKey);
      return {
        key: `page-shortcut:${p.id}`,
        kind: "action",
        title: p.title,
        subtitle: [module?.name, p.subtitle].filter(Boolean).join(" · "),
        keywords: p.terms,
        icon: p.icon ?? module?.icon,
        color: module?.color,
        target: `/app/m/${p.moduleKey}${p.path}`,
        blocked: false,
      };
    });
}
