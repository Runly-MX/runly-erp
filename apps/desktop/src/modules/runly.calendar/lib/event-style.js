// How an event is coloured everywhere in Calendar (unit tested).
const FALLBACK = '#6B46C1'

// An event may carry its own colour; its calendar's colour then shows as a dot.
export function eventColors(event) {
  const calendarColor = event.calendar?.color || FALLBACK
  const own = event.color && event.color.toLowerCase() !== calendarColor.toLowerCase() ? event.color : null
  return { color: own || calendarColor, calendarColor: own ? calendarColor : null }
}

// Dark or white text over a solid event colour, whichever contrasts more (WCAG luminance).
export function inkOn(hex) {
  const n = /^#[0-9a-f]{6}$/i.test(hex ?? '') ? parseInt(hex.slice(1), 16) : 0
  const [r, g, b] = [n >> 16, (n >> 8) & 255, n & 255].map((v) => {
    const c = v / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.28 ? '#0f172a' : '#ffffff'
}

export const solidStyle = (color) => ({ backgroundColor: color, color: inkOn(color) })

// Soft wash of the colour with readable text in the same hue, for light and dark.
export const softStyle = (color, strength = 18) => ({
  backgroundColor: `color-mix(in srgb, ${color} ${strength}%, hsl(var(--card)))`,
  color: `color-mix(in srgb, ${color} 52%, hsl(var(--foreground)))`,
})

export const timeOf = (value) => new Date(value).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit', hour12: false })
