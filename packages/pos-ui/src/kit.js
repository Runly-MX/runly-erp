// @runly/pos-ui DOM kit. Framework-free so the Windows/Android runtime (plain scripts) and later React bindings share it.
// The build fills the ICONS map with local icon nodes (lucide-static, ISC): nothing is fetched at run time.
;(() => {
  const ICONS = __ICONS__
  const NS = 'http://www.w3.org/2000/svg'
  /** An inline SVG icon; unknown names render an empty square so a typo never breaks a screen. */
  function icon(name, size = 20) {
    const svg = document.createElementNS(NS, 'svg')
    for (const [k, v] of Object.entries({ width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' })) svg.setAttribute(k, v)
    for (const [tag, attrs] of ICONS[name] ?? []) { const n = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v); svg.append(n) }
    return svg
  }
  /** h('button.btn.btn-pay', { onclick, type: 'button' }, 'Cobrar'): classes after dots, props are DOM properties, `attrs` sets attributes. */
  function h(spec, props = {}, ...kids) {
    const [tag, ...cls] = spec.split('.')
    const e = document.createElement(tag || 'div')
    if (cls.length) e.className = cls.join(' ')
    const { attrs, dataset, ...rest } = props ?? {}
    Object.assign(e, rest)
    for (const [k, v] of Object.entries(attrs ?? {})) if (v != null && v !== false) e.setAttribute(k, v === true ? '' : v)
    Object.assign(e.dataset, dataset ?? {})
    e.append(...kids.flat().filter((k) => k != null && k !== false))
    return e
  }
  /** Button with the AirFlow look: kind soft|primary|pay|ghost|danger, optional icon and key hint. */
  function btn(text, onclick, { kind = 'soft', icon: ic, kbd, size, id, disabled } = {}) {
    return h(`button.btn.btn-${kind}${size ? `.btn-${size}` : ''}`, { type: 'button', onclick, ...(id ? { id } : {}), disabled: !!disabled }, ic ? icon(ic) : null, text != null ? h('span', {}, text) : null, kbd ? h('kbd', {}, kbd) : null)
  }
  const iconBtn = (ic, label, onclick, cls = '') => h(`button.iconbtn${cls ? `.${cls}` : ''}`, { type: 'button', onclick, title: label, attrs: { 'aria-label': label } }, icon(ic))
  const state = (kind, text) => h(`span.state.state-${kind}`, {}, icon({ ok: 'circle-check', bad: 'circle-alert', warn: 'hourglass', off: 'minus' }[kind] ?? 'minus', 16), text)
  const empty = (ic, title, text, action) => h('div.empty', {}, h('span.empty-ic', {}, icon(ic, 30)), h('h3', {}, title), h('p', {}, text ?? ''), action ?? null)
  /** Keypad: onKey('1'..'9' | '0' | '.' | 'back'). */
  function keypad(onKey, dot = true) {
    return h('div.keypad', {}, ['1', '2', '3', '4', '5', '6', '7', '8', '9', dot ? '.' : '', '0', 'back'].map((k) => (k === ''
      ? h('span')
      : h('button', { type: 'button', tabIndex: -1, onclick: () => onKey(k), attrs: { 'aria-label': k === 'back' ? 'Borrar' : k === '.' ? 'Punto decimal' : k } }, k === 'back' ? icon('delete', 24) : k))))
  }
  /** Same rule as the prototype: two decimals at most, nine characters. Display editing only, never an amount of record. */
  function applyKey(s, k) {
    if (k === 'back') return s.slice(0, -1)
    if (k === '.') return s.includes('.') ? s : `${s || '0'}.`
    return /\.\d\d$/.test(s) || s.length > 8 ? s : s === '0' ? k : s + k
  }
  /** Monogram for a product without a picture: initials over a hue taken from its category (stable, no randomness). */
  function monogram(name, category) {
    const hue = [...(category || name || '')].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 360, 7)
    const ini = String(name || '?').split(/\s+/).filter((w) => /\p{L}|\d/u.test(w[0] ?? '')).slice(0, 2).map((w) => w[0].toUpperCase()).join('') || '?'
    return h('span.pic.pic-mono', { attrs: { 'aria-hidden': 'true' }, style: `--h:${hue}` }, h('b', {}, ini))
  }
  /** Display only: "12345.60" -> "12,345.60". Never read an amount of record back from the screen. */
  const money = (v) => String(v ?? '').replace(/\B(?<!\.\d*)(?=(\d{3})+(?!\d))/g, ',')
  const when = (t) => new Date(t).toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short' })
  const day = (t) => new Date(t).toLocaleDateString('es-MX', { dateStyle: 'medium' })
  window.RunlyPosUI = { money, when, day, icon, h, btn, iconBtn, state, empty, keypad, applyKey, monogram, ICONS }
})()
