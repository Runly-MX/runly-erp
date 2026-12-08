import { NavLink } from "react-router-dom";
import { BellRing, Building2, Mail, ScanText, Server, Settings, Sparkles } from "lucide-react";

const BASE = "px-4 py-2 text-sm font-medium rounded-lg transition-colors whitespace-nowrap";
const ACTIVE = `${BASE} bg-[hsl(var(--accent))] text-[hsl(var(--accent-foreground))]`;
const INACTIVE = `${BASE} text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))] hover:bg-[hsl(var(--accent))]/50`;

const SCOPES = [
  { value: "instance", icon: Server, label: "Instancia" },
  { value: "company", icon: Building2, label: "Esta empresa" },
];

// Which configuration a settings screen edits (instance or the active company), with the look of the tab strip
// above it so it reads as the screen's context, not as one more option bar.
export function CoreScopeTabs({ value, onChange }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <span className="text-sm text-[hsl(var(--muted-foreground))]">Configurar para</span>
      <div role="group" aria-label="Ámbito de la configuración" className="flex gap-1 overflow-x-auto">
        {SCOPES.map(({ value: scope, icon: Icon, label }) => (
          <button key={scope} type="button" aria-pressed={value === scope} onClick={() => onChange(scope)}
            className={`${value === scope ? ACTIVE : INACTIVE} focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--ring))]`}>
            <Icon className="h-4 w-4 inline mr-1.5 -mt-0.5" aria-hidden="true" />
            {label}
          </button>
        ))}
      </div>
    </div>
  );
}

const TABS = [
  { to: "/app/m/runly.core/settings", end: true, icon: Settings, label: "General" },
  { to: "/app/m/runly.core/settings/smtp", icon: Mail, label: "Correo de esta empresa" },
  { to: "/app/m/runly.core/settings/webpush", icon: BellRing, label: "Web Push" },
  { to: "/app/m/runly.core/settings/ocr", icon: ScanText, label: "Archivos y OCR" },
  { to: "/app/m/runly.core/settings/ai", icon: Sparkles, label: "MirAI e IA" },
];

// Shared tab strip for the runly.core settings screens.
export function CoreSettingsTabs() {
  return (
    <div className="flex gap-1 overflow-x-auto border-b border-[hsl(var(--border))] pb-3">
      {TABS.map(({ to, end, icon: Icon, label }) => (
        <NavLink key={to} to={to} end={end} className={({ isActive }) => (isActive ? ACTIVE : INACTIVE)}>
          <Icon className="h-4 w-4 inline mr-1.5 -mt-0.5" />
          {label}
        </NavLink>
      ))}
    </div>
  );
}
