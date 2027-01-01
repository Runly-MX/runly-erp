// Calendar surface styles chosen in "Apariencia" (persisted in useCalendarStore).
export const SURFACES = [
  { value: 'plain', label: 'Plano' },
  { value: 'relief', label: 'Relieve' },
  { value: 'tinted', label: 'Tinte' },
]

export const TINTS = ['#7C3AED', '#2563EB', '#0D9488', '#16A34A', '#D97706', '#E11D48', '#475569']

const mix = (color, pct, base) => (pct ? `color-mix(in srgb, ${color} ${pct}%, ${base})` : base)

// Backdrop behind the month grid. "Relieve" leaves it clear: its cells are glass over the
// module's own light.
export function gridBackdrop({ surface, tint }) {
  if (surface === 'relief') return undefined
  if (surface === 'tinted') return mix(tint, 4, 'hsl(var(--card) / 0.7)')
  return 'hsl(var(--card) / 0.7)'
}

export function dayCellBg({ surface, tint, shadeWeekends }, { weekend, current }) {
  // Days of the neighbour months are thinner glass, so the month's own days stand out.
  const base = surface === 'relief' ? `hsl(var(--card) / ${current ? 0.78 : 0.34})` : 'transparent'
  const color = surface === 'plain' ? 'hsl(var(--muted-foreground))' : tint
  let pct = surface === 'tinted' ? 6 : 0
  if (weekend && shadeWeekends) pct += surface === 'plain' ? 4 : 5
  if (!current && surface !== 'relief') pct += surface === 'plain' ? 3 : 4
  return mix(color, pct, base)
}
