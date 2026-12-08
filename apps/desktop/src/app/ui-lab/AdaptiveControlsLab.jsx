// Dev-only gallery of SegmentedControl in real-world option sets and containers (docs/RUNLY_UI_ADAPTIVE_CONTROLS.md).
// Route: /app/ui-lab, registered only when import.meta.env.DEV. Also mounted standalone by
// scripts/test-ui-adaptive-controls.mjs, which reads the data-* attributes below. Nothing here ships to production.
import { useState } from "react";
import { BarChart3, LineChart, PieChart, Table2 } from "lucide-react";
import { Button, SegmentedControl, SliderRow } from "@runly/ui";
import { CoreScopeTabs } from "../../modules/runly.core/components/CoreSettingsTabs.jsx";

const o = (...labels) => labels.map((label) => ({ value: label, label }));
const icon = (Icon, text) => ({ value: text, label: <span className="inline-flex items-center justify-center gap-1.5"><Icon className="h-4 w-4 shrink-0" aria-hidden="true" />{text}</span> });

// Real MirAI e IA options (AiSimpleSettings.jsx).
const PERFIL = [
  { value: "Económico", label: "Económico", description: "Groq u Ollama primero; el Gateway solo cuando ellos no pueden hacer la tarea." },
  { value: "Equilibrado", label: "Equilibrado", description: "Proveedor base para el día a día; el Gateway para análisis largos (transcripciones, importaciones, borradores)." },
  { value: "Avanzado", label: "Avanzado", description: "El Gateway primero para las tareas pesadas, con modelos de mejor calidad dentro del presupuesto." },
  { value: "Personalizado", label: "Personalizado", description: "Eliges proveedor y modelo por funcionalidad en la sección Avanzado." },
];
const EMPRESAS = [
  { value: "inherit", label: "Heredar configuración", description: "Las empresas heredan la configuración compartida de la instancia." },
  { value: "disabled", label: "Requerir autorización", description: "Las empresas no usan IA hasta que las autorices." },
];

export const SCENARIOS = [
  { id: "dos-cortas", title: "Dos opciones cortas", options: o("Sí", "No") },
  { id: "tres", title: "Tres opciones", options: o("Día", "Semana", "Mes") },
  { id: "perfil", title: "MirAI: perfil (ejemplo A)", options: PERFIL },
  { id: "empresas", title: "MirAI: empresas de la instancia (ejemplo B)", variant: "subtle", options: EMPRESAS },
  { id: "largas", title: "Etiquetas largas (ejemplo B original)", variant: "subtle", options: o("Empresas heredan la configuración compartida", "Empresas sin IA hasta autorizarlas") },
  { id: "modo", title: "MirAI: modo de empresa (ejemplo C)", variant: "subtle", options: o("Heredar", "Propia", "Desactivada") },
  { id: "consumo", title: "Cuatro medianas", variant: "subtle", options: o("Este mes", "Mes anterior", "7 días", "30 días") },
  { id: "seis", title: "Seis opciones", options: o("Líneas", "Barras", "Tabla", "Gráfica", "Circular", "Área") },
  { id: "ingles", title: "English labels", options: o("Inherit shared settings", "Own configuration", "Disabled until authorized") },
  { id: "iconos", title: "Con iconos", options: [icon(LineChart, "Líneas"), icon(BarChart3, "Barras"), icon(PieChart, "Circular"), icon(Table2, "Tabla")] },
  { id: "desactivada", title: "Opción desactivada", options: [...o("Mostrador", "Mesas"), { value: "Delivery", label: "Delivery", disabled: true }] },
  { id: "denso", title: "Panel denso (Studio, text-xs)", variant: "subtle", className: "[&_button]:min-w-0 [&_button]:px-1.5 [&_button]:text-xs", options: o("Rellenar", "Ajustar", "Estirar", "Mosaico") },
  { id: "pos", title: "POS táctil (size lg)", size: "lg", options: o("Todas", "Libres · 3", "Ocupadas · 12", "Por cobrar · 2") },
  { id: "navegacion", title: "Navegación (layout scroll)", layout: "scroll", options: o("Módulos", "Plantillas Studio", "Automatizaciones", "Website", "Solutions") },
  { id: "menu-desactivada", title: "Menú con opción desactivada (layout dropdown)", layout: "dropdown", options: [...o("Mostrador", "Mesas"), { value: "Delivery", label: "Delivery", description: "No disponible en esta sucursal.", disabled: true }] },
];

export const PRESENTATIONS = ["auto", "row", "scroll", "stack", "dropdown"];

// Frames the same control is rendered in: the full column, a modal body (max-w-md) and a sidebar (w-64).
export const FRAMES = [
  { id: "full", label: "Columna completa", className: "w-full" },
  { id: "modal", label: "Modal (max-w-md)", className: "w-full max-w-md" },
  { id: "sidebar", label: "Sidebar (16rem)", className: "w-full max-w-64" },
];

function Case({ scenario, frame, layout = scenario.layout }) {
  const [value, setValue] = useState(scenario.options[0].value);
  const [changes, setChanges] = useState(0);
  return (
    <div className={frame.className} data-case={scenario.id} data-frame={frame.id} data-value={value} data-changes={changes}>
      <SegmentedControl
        ariaLabel={`${scenario.title} (${frame.label})`}
        options={scenario.options}
        value={value}
        onChange={(v) => { setValue(v); setChanges((n) => n + 1); }}
        variant={scenario.variant}
        size={scenario.size}
        layout={layout}
        className={scenario.className}
      />
    </div>
  );
}

// Toolbars where the control is sized by its content (w-auto), like the inventory dashboard panels: a view switch
// (scroll) and a setting (auto).
function ToolbarCase({ id, layout }) {
  const [value, setValue] = useState("Tipo");
  const [changes, setChanges] = useState(0);
  return (
    <div className="flex flex-wrap items-center justify-between gap-2" data-case={id} data-frame="toolbar" data-value={value} data-changes={changes}>
      <h3 className="text-sm font-semibold">Distribución</h3>
      <SegmentedControl ariaLabel={`Agrupar por (${layout})`} className="w-auto" layout={layout} value={value} onChange={(v) => { setValue(v); setChanges((n) => n + 1); }} options={o("Tipo", "Marca", "Modelo", "Ubicación", "Condición")} />
    </div>
  );
}

// The header of the MirAI e IA screen (AiSettingsScreen): scope pills, then the sections bar across the full width.
function MiraiHeader() {
  const [scope, setScope] = useState("instance");
  const [section, setSection] = useState("simple");
  return (
    <>
      <CoreScopeTabs value={scope} onChange={setScope} />
      <div data-case="secciones" data-frame="full" data-value={section} data-changes="0">
        <SegmentedControl layout="scroll" ariaLabel="Sección" value={section} onChange={setSection} variant="subtle"
          options={[{ value: "simple", label: "Básico" }, { value: "advanced", label: "Avanzado" }, { value: "usage", label: "Consumo" }]} />
      </div>
    </>
  );
}

// Inside a form: choosing an option, in either presentation, must never submit it.
function FormCase() {
  const [value, setValue] = useState("Económico");
  const [submits, setSubmits] = useState(0);
  return (
    <form data-case="formulario" data-frame="form" data-value={value} data-changes="0" data-submits={submits} onSubmit={(e) => { e.preventDefault(); setSubmits((n) => n + 1); }}>
      <SegmentedControl ariaLabel="Perfil en formulario" options={PERFIL} value={value} onChange={setValue} />
    </form>
  );
}

export default function AdaptiveControlsLab() {
  const [dark, setDark] = useState(() => document.documentElement.classList.contains("dark"));
  const [width, setWidth] = useState(100);
  const toggleDark = () => { document.documentElement.classList.toggle("dark", !dark); setDark(!dark); };
  return (
    <div className="min-h-screen bg-[hsl(var(--background))] p-4 text-[hsl(var(--foreground))]">
      <header className="mb-4 flex flex-wrap items-center gap-3">
        <h1 className="text-lg font-semibold">Controles adaptativos</h1>
        <Button type="button" variant="outline" size="sm" onClick={toggleDark}>{dark ? "Tema claro" : "Tema oscuro"}</Button>
        <div className="w-64"><SliderRow label="Ancho del contenedor" value={width} min={20} max={100} zero={100} format={(v) => `${v}%`} onChange={setWidth} /></div>
      </header>
      <main className="space-y-4" style={{ width: `${width}%` }}>
        <section className="space-y-4 rounded-md border border-[hsl(var(--border))] p-3">
          <h2 className="text-sm font-medium">MirAI e IA: encabezado (ámbito y secciones)</h2>
          <MiraiHeader />
        </section>
        <section className="space-y-2 rounded-md border border-[hsl(var(--border))] p-3">
          <h2 className="text-sm font-medium">Presentaciones del perfil de MirAI</h2>
          {PRESENTATIONS.map((layout) => (
            <div key={layout} className="space-y-1">
              <p className="text-xs text-[hsl(var(--muted-foreground))]">layout=&quot;{layout}&quot;</p>
              <Case scenario={{ ...SCENARIOS[2], id: `perfil-${layout}` }} frame={{ id: "presentation", label: layout, className: "w-full" }} layout={layout} />
            </div>
          ))}
        </section>
        <section className="space-y-2 rounded-md border border-[hsl(var(--border))] p-3">
          <h2 className="text-sm font-medium">Barras con ancho por contenido (w-auto)</h2>
          <ToolbarCase id="toolbar" layout="scroll" />
          <ToolbarCase id="toolbar-auto" layout="auto" />
        </section>
        <section className="space-y-2 rounded-md border border-[hsl(var(--border))] p-3">
          <h2 className="text-sm font-medium">Dentro de un formulario</h2>
          <FormCase />
        </section>
        {SCENARIOS.map((scenario) => (
          <section key={scenario.id} className="space-y-2 rounded-md border border-[hsl(var(--border))] p-3">
            <h2 className="text-sm font-medium">{scenario.title}</h2>
            {FRAMES.map((frame) => (
              <div key={frame.id} className="space-y-1">
                <p className="text-xs text-[hsl(var(--muted-foreground))]">{frame.label}</p>
                <Case scenario={scenario} frame={frame} />
              </div>
            ))}
          </section>
        ))}
      </main>
    </div>
  );
}
