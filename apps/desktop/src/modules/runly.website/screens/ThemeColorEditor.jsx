const COLOR_KEYS = [
  { key: 'primary',    label: 'Color principal' },
  { key: 'secondary',  label: 'Color secundario' },
  { key: 'accent',     label: 'Acento' },
  { key: 'background', label: 'Fondo' },
  { key: 'surface',    label: 'Superficie' },
  { key: 'text',       label: 'Texto' },
  { key: 'muted',      label: 'Atenuado' },
  { key: 'border',     label: 'Borde' },
  { key: 'success',    label: 'Exito' },
  { key: 'warning',    label: 'Advertencia' },
  { key: 'error',      label: 'Error' },
]

const DEFAULTS = {
  primary:    '#6366f1',
  secondary:  '#64748b',
  accent:     '#f59e0b',
  background: '#ffffff',
  surface:    '#f8fafc',
  text:       '#111827',
  muted:      '#6b7280',
  border:     '#e2e8f0',
  success:    '#22c55e',
  warning:    '#f59e0b',
  error:      '#ef4444',
}

// Builder themes (sites made with the editor and its templates) keep the palette under tokens.color, the keys the
// editor and the public runtime read. Older flat themes keep the flat keys above.
const BUILDER_KEYS = [
  { key: 'primary',   label: 'Color principal' },
  { key: 'primaryFg', label: 'Texto sobre el principal' },
  { key: 'accent',    label: 'Acento' },
  { key: 'bg',        label: 'Fondo' },
  { key: 'fg',        label: 'Texto' },
  { key: 'muted',     label: 'Atenuado' },
  { key: 'surface',   label: 'Superficie' },
  { key: 'border',    label: 'Bordes' },
  { key: 'danger',    label: 'Error' },
]
// <input type=color> only accepts #rrggbb; anything else (3-digit hex, names, rgb()) used to show black next to the
// real color. The picker and the swatch both use the normalized value, the text field keeps what was typed.
export function toHex6(value) {
  const v = String(value ?? '').trim()
  if (/^#[0-9a-f]{6}$/i.test(v)) return v.toLowerCase()
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(v)
  return short ? `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}`.toLowerCase() : null
}
export const isBuilderTheme = (tokens) => Boolean(tokens?.color && typeof tokens.color === 'object')

export default function ThemeColorEditor({ tokens = {}, onChange }) {
  const builder = isBuilderTheme(tokens)
  const keys = builder ? BUILDER_KEYS : COLOR_KEYS
  const merged = builder ? tokens.color : { ...DEFAULTS, ...tokens }

  function handleChange(key, value) {
    onChange(builder ? { ...tokens, color: { ...tokens.color, [key]: value } } : { ...merged, [key]: value })
  }

  return (
    <div className="space-y-3">
      <p className="text-xs text-[hsl(var(--muted-foreground))]">
        Define los colores del sitio publico.
      </p>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {keys.map(({ key, label }) => (
          <div key={key} className="flex items-center gap-3 p-3 rounded-lg border border-[hsl(var(--border))]">
            <input
              type="color"
              value={toHex6(merged[key]) ?? '#000000'}
              onChange={(e) => handleChange(key, e.target.value)}
              aria-label={`Elegir ${label}`}
              className="w-8 h-8 rounded cursor-pointer border border-[hsl(var(--border))] p-0.5 bg-transparent"
            />
            <div className="flex-1 min-w-0">
              <p className="text-xs font-medium text-[hsl(var(--foreground))]">{label}</p>
              <input
                type="text"
                aria-label={`Valor de ${label}`}
                spellCheck={false}
                value={merged[key] || ''}
                onChange={(e) => handleChange(key, e.target.value)}
                className="text-xs font-mono text-[hsl(var(--muted-foreground))] bg-transparent border-none outline-none w-full"
                placeholder="#000000"
              />
            </div>
            {merged[key] && !toHex6(merged[key]) && <span className="text-[10px] text-amber-700 dark:text-amber-300" role="status">Formato no editable con el selector</span>}
            <div
              className="w-6 h-6 rounded-full border border-[hsl(var(--border))] shrink-0"
              style={{ backgroundColor: toHex6(merged[key]) ?? merged[key] }}
            />
          </div>
        ))}
      </div>
    </div>
  )
}
