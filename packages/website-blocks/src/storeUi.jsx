// Shared look of the store blocks (theme tokens with safe fallbacks).
import { useSyncExternalStore } from 'react'

const noopSubscribe = () => () => {}
/** false on the server and during hydration, true after: browser-only state (cart, URL) renders only then, so SSR and the first client render match. */
export const useHydrated = () => useSyncExternalStore(noopSubscribe, () => true, () => false)
export const SERIF = "var(--runly-font-serif, 'Iowan Old Style', 'Palatino Linotype', Palatino, Georgia, serif)"
export const SANS = 'var(--runly-font-sans, Inter, system-ui, sans-serif)'
export const INK = 'var(--runly-color-fg, #1F1A17)'
export const MUTED = 'var(--runly-color-muted, #6B5F55)'
export const ACCENT = 'var(--runly-color-accent, #B4411F)'
export const PAPER = 'var(--runly-color-bg, #FAF7F2)'
export const LINE = 'var(--atlas-color-border, rgba(31,26,23,.14))'
// Radii follow the theme (radius.*): a sharp brand gets square cards and buttons, a soft one rounded (Atlas Next).
export const RADIUS_MD = 'var(--atlas-radius-md, 12px)'
export const RADIUS_LG = 'var(--atlas-radius-lg, 18px)'
export const RADIUS_PILL = 'var(--atlas-radius-pill, 999px)'
export const CARD_BG = 'var(--atlas-color-bg, #fff)'
export const SKELETON_BG = 'var(--atlas-color-surface, #EFE7DB)'

export const button = (primary = true) => ({
  boxSizing: 'border-box',maxWidth:'100%',whiteSpace:'normal',overflowWrap:'anywhere',
  display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '8px', minHeight: '44px', padding: '0 24px', borderRadius: RADIUS_PILL,
  border: `1.5px solid ${INK}`, background: primary ? INK : 'transparent', color: primary ? PAPER : INK,
  fontFamily: SANS, fontSize: '14px', fontWeight: 700, letterSpacing: '.02em', textDecoration: 'none', cursor: 'pointer',
})
export const FOCUS_CSS = `.rs-btn{transition:transform .18s ease,background .18s ease,color .18s ease}.rs-btn:hover{transform:translateY(-1px)}.rs-btn:focus-visible,.rs-field:focus-visible,.rs-chip:focus-visible,.rs-card a:focus-visible{outline:3px solid ${ACCENT};outline-offset:2px}@media (prefers-reduced-motion:reduce){.rs-btn,.rs-card,.rs-card *{transition:none!important;transform:none!important}}`
export const Styles = () => <style>{FOCUS_CSS}</style>
