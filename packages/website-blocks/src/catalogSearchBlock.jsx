// Catalog search field for headers and bars: a native GET form (works before hydration and without JavaScript) that
// navigates to the results page with ?q=<query>. Collections on that page already read q from the address.
import { useEffect, useRef } from 'react'
import * as atlas from '@raulbellosom/atlas-web-builder'
import { searchAction } from './urlFilters.js'

const { defineBlock } = atlas
const DEFAULTS = { action: '/buscar', placeholder: 'Buscar productos, marcas y más', buttonLabel: 'Buscar', showButton: true, height: 44, cornerRadius: 12, backgroundColor: '', borderColor: '', textColor: '', buttonColor: '', buttonTextColor: '' }


function CatalogSearch({ ctx, ...props }) {
  const p = { ...DEFAULTS, ...props }
  const edit = ctx?.mode === 'edit'
  const action = searchAction(p.action)
  const input = useRef(null)
  // On the results page the field shows the query being viewed.
  useEffect(() => {
    if (edit || !input.current || typeof window === 'undefined' || window.location.pathname !== action) return
    input.current.value = new URLSearchParams(window.location.search).get('q') ?? ''
  }, [edit, action])
  const height = Math.min(64, Math.max(36, Number(p.height) || 44))
  const radius = `${Math.min(200, Math.max(0, Number(p.cornerRadius) || 0))}px`
  const field = { flex: '1 1 auto', minWidth: 0, height, padding: '0 14px 0 40px', border: `1px solid ${p.borderColor || 'var(--atlas-color-border, #D9DDD3)'}`, borderRadius: radius, background: p.backgroundColor || 'var(--atlas-color-bg, #fff)', color: p.textColor || 'var(--atlas-color-fg, #15241C)', font: 'inherit', fontSize: 15 }
  const button = { flex: '0 0 auto', height, padding: '0 16px', border: 0, borderRadius: radius, background: p.buttonColor || 'var(--atlas-color-primary, #14432F)', color: p.buttonTextColor || '#fff', font: 'inherit', fontSize: 14, fontWeight: 600, cursor: edit ? 'default' : 'pointer' }
  return (
    <form role="search" action={action} method="get" onSubmit={edit ? (e) => e.preventDefault() : undefined} style={{ display: 'flex', gap: 8, alignItems: 'center', width: '100%', position: 'relative' }}>
      <style>{'.rcs-input:focus-visible,.rcs-btn:focus-visible{outline:3px solid var(--atlas-color-accent,#C93F22);outline-offset:2px}.rcs-input::placeholder{color:var(--atlas-color-muted,#56635B);opacity:1}'}</style>
      <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" style={{ position: 'absolute', left: 14, top: '50%', transform: 'translateY(-50%)', color: 'var(--atlas-color-muted, #56635B)', pointerEvents: 'none' }}><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
      <input ref={input} className="rcs-input" type="search" name="q" aria-label={p.buttonLabel || 'Buscar'} placeholder={p.placeholder} maxLength={100} enterKeyHint="search" autoComplete="off" readOnly={edit} style={field} />
      {p.showButton !== false && <button className="rcs-btn" type="submit" style={button}>{p.buttonLabel || 'Buscar'}</button>}
    </form>
  )
}

export const CatalogSearchBlock = defineBlock({
  type: 'CatalogSearchBlock',
  label: 'Búsqueda del catálogo',
  category: 'atlas-ecommerce',
  defaultProps: DEFAULTS,
  fields: {
    action: { type: 'link', label: 'Página de resultados' },
    placeholder: { type: 'text', label: 'Texto de ayuda' },
    buttonLabel: { type: 'text', label: 'Texto del botón' },
    showButton: { type: 'toggle', label: 'Mostrar botón' },
    height: { type: 'number', label: 'Altura (px)', min: 36, max: 64 },
    cornerRadius: { type: 'number', label: 'Radio de las esquinas', min: 0, max: 200 },
    backgroundColor: { type: 'color', label: 'Fondo del campo' },
    borderColor: { type: 'color', label: 'Borde del campo' },
    textColor: { type: 'color', label: 'Color del texto' },
    buttonColor: { type: 'color', label: 'Fondo del botón' },
    buttonTextColor: { type: 'color', label: 'Texto del botón' },
  },
  groups: [
    { label: 'Contenido', fields: ['action', 'placeholder', 'buttonLabel', 'showButton'] },
    { label: 'Estilo', fields: ['height', 'cornerRadius', 'backgroundColor', 'borderColor', 'textColor', 'buttonColor', 'buttonTextColor'] },
  ],
  render: (props) => <CatalogSearch {...props} />,
})
