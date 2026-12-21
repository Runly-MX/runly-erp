// Page document builder shared by the Atlas Next templates (Aurum, Mercado Next). `create(api)` composes ordinary Atlas
// elements and returns the root ids in order; `prefix` keeps block ids readable per template. Pure JS: the API imports it.
export function createPageBuilder(prefix) {
  return function page(templateId, id, title, path, description, create) {
    const blocks = {}
    let n = 0
    const node = (type, props = {}, children) => {
      const key = `${prefix}-${id}-${++n}`
      blocks[key] = { id: key, type, props, children: children ? (Array.isArray(children) ? { children: children.flat().filter(Boolean) } : children) : {} }
      return key
    }
    const named = (name, key) => { blocks[key].name = name; return key } // readable in Capas
    const box = (props, ...children) => node('BoxBlock', { widthMode: 'fill', layout: 'column', mobileLayout: 'column', gap: 16, ...props }, children)
    const text = (value, props = {}) => node('TextElementBlock', { text: value, tag: 'p', widthMode: 'fill', ...props })
    const button = (label, href, props = {}) => node('ButtonElementBlock', { label, href, ...props })
    const link = (label, href, props = {}) => node('LinkElementBlock', { label, href, ...props })
    const image = (src, alt, props = {}) => node('ImageElementBlock', { src, alt, widthMode: 'fill', fit: 'cover', ...props })
    const icon = (name, props = {}) => node('IconElementBlock', { icon: name, decorative: true, ...props })
    const shape = (props = {}) => node('ShapeElementBlock', { decorative: true, ...props })
    const divider = (props = {}) => node('DividerElementBlock', props)
    const slots = (type, props, map) => node(type, props, Object.fromEntries(Object.entries(map).map(([slot, list]) => [slot, list.flat().filter(Boolean)])))
    const api = { node, named, box, text, button, link, image, icon, shape, divider, slots }
    const roots = create(api).flat().filter(Boolean)
    return {
      schemaVersion: 1,
      id: `page_${templateId}_${id}`,
      slug: path,
      title,
      visibility: 'public',
      regions: { main: { id: `region_${templateId}_${id}`, children: roots } },
      blocks,
      seo: { title: `${title} · {{brand}}`, description, canonical: null, ogImageAssetId: null },
    }
  }
}
