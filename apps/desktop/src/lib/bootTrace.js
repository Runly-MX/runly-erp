// Lightweight boot timeline (Performance API only, no network, no identifiers). Read it from the console with
// window.__runlyBoot() to see which stage kept a loading screen up.
const marks = []

export function bootMark(name) {
  try {
    performance.mark(`runly:${name}`)
    marks.push({ name, at: Math.round(performance.now()) })
  } catch { /* Performance API unavailable */ }
}

export function bootReport() {
  const nav = performance.getEntriesByType?.('navigation')?.[0]
  return {
    navigation: nav ? {
      ttfb: Math.round(nav.responseStart),
      htmlReceived: Math.round(nav.responseEnd),
      domInteractive: Math.round(nav.domInteractive),
    } : null,
    firstContentfulPaint: Math.round(performance.getEntriesByName?.('first-contentful-paint')?.[0]?.startTime ?? -1),
    marks: [...marks],
  }
}

if (typeof window !== 'undefined') {
  window.__runlyBoot = bootReport
  // Once per page: the first user input after boot.
  const onFirstInput = () => {
    bootMark('first-interaction')
    for (const type of ['pointerdown', 'keydown']) window.removeEventListener(type, onFirstInput, true)
  }
  for (const type of ['pointerdown', 'keydown']) window.addEventListener(type, onFirstInput, { capture: true, passive: true })
}
