// Settings sub-pages that the module navigation does not list, so Ctrl+K and the Home
// composer can find them ("ocr" -> Archivos y OCR). `needs` gates by what the person
// may open: the module must be available and, for admin screens, core.manage.
export const SETTINGS_PAGES = [
  { id: "general", moduleKey: "runly.core", path: "/settings", label: "Configuración general", description: "Runly Core · Configuración", icon: "Settings", needs: "manage",
    keywords: ["configuracion", "ajustes", "instancia", "settings", "empresa"] },
  { id: "smtp", moduleKey: "runly.core", path: "/settings/smtp", label: "Correo de esta empresa", description: "Runly Core · Configuración", icon: "Mail", needs: "manage",
    keywords: ["smtp", "correo", "email", "mail", "remitente", "envio"] },
  { id: "webpush", moduleKey: "runly.core", path: "/settings/webpush", label: "Web Push", description: "Runly Core · Configuración", icon: "BellRing", needs: "manage",
    keywords: ["push", "notificaciones", "avisos", "navegador", "vapid"] },
  { id: "ocr", moduleKey: "runly.core", path: "/settings/ocr", label: "Archivos y OCR", description: "Runly Core · Configuración", icon: "ScanText", needs: "manage",
    keywords: ["ocr", "reconocimiento", "texto", "escaneo", "escaneados", "documentos", "imagenes", "archivos", "content intelligence", "indexar"] },
];

export function visibleSettingsPages(availableModules, { canManage = false } = {}) {
  return SETTINGS_PAGES
    .filter((p) => availableModules.some((m) => m.key === p.moduleKey) && (p.needs !== "manage" || canManage))
    .map((p) => ({
      key: `settings:${p.moduleKey}:${p.id}`,
      kind: "action",
      title: p.label,
      subtitle: p.description,
      keywords: p.keywords,
      icon: p.icon,
      color: availableModules.find((m) => m.key === p.moduleKey)?.color,
      target: `/app/m/${p.moduleKey}${p.path}`,
      blocked: false,
    }));
}
