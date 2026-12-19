// Ordinary Atlas subtrees. Each insert creates independent, editable nodes.
// Keep all styles in the portable catalog so preview and publication use the same renderer.
function section(id, label, description, create) {
  return {
    id, label, description, category: 'Secciones editables',
    build() {
      const blocks = {}
      const node = (type, props, children = []) => {
        const key = 'part_' + Object.keys(blocks).length
        blocks[key] = { id: key, type, props, children: children.length ? { children } : {} }
        return key
      }
      const box = (props, ...children) => node('BoxBlock', {
        stylePreset: 'none', widthMode: 'fill', layout: 'column', mobileLayout: 'column',
        columns: 2, mobileColumns: 1, gap: 14, ...props,
      }, children)
      const text = (value, props = {}) => node('TextElementBlock', {
        stylePreset: 'none', widthMode: 'fill', tag: 'p', text: value, ...props,
      })
      const button = (label, href, props) => node('ButtonElementBlock', {
        label, href, stylePreset: 'pill', widthMode: 'auto',
        _hover: { scale: '1.02', shadow: 'sm', duration: 180, easing: 'ease-out' }, ...props,
      })
      const root = create({ box, text, button })
      return { rootIds: [root], blocks }
    },
  }
}

const inset = (size, mobile) => ({
  paddingTop: size, paddingBottom: size, paddingLeft: size, paddingRight: size,
  mobilePaddingTop: mobile, mobilePaddingBottom: mobile, mobilePaddingLeft: mobile, mobilePaddingRight: mobile,
})
const eyebrow = { fontSize: 12, fontWeight: '600', letterSpacing: 2 }
const heading = { tag: 'h2', fontFamily: 'serif', fontWeight: '400', fontSize: 58, mobileFontSize: 36, lineHeight: 1.1 }
const copy = { fontSize: 17, mobileFontSize: 16, lineHeight: 1.5, maxWidth: 520 }
const panel = { cornerRadius: 28, mobileCornerRadius: 18, ...inset(46, 24) }

export function editableSections(type, paths = []) {
  const shop = type === 'ecommerce'
  const target = shop && paths.includes('/productos') ? '/productos' : paths.includes('/contacto') ? '/contacto' : null
  const hero = section('runly-open-hero', 'Portada editorial', 'Ajusta cada texto, el fondo y los espacios por separado.',
    ({ box, text, button }) => box(
      { ...panel, backgroundColor: '#102F30', textColor: '#FFFCF4', align: 'start', gap: 22, minHeight: 360, justify: 'center' },
      text(shop ? 'COLECCIÓN DE TEMPORADA' : 'NUESTRO ESTUDIO', { ...eyebrow, textColor: '#BEE8D9' }),
      text(shop ? 'Piezas para toda la vida' : 'Cada detalle tiene una historia', { ...heading, tag: 'h1', maxWidth: 760 }),
      text(shop ? 'Explora la colección y elige la pieza que va contigo.' : 'Conoce a las personas y los procesos detrás de nuestro trabajo.', copy),
      ...(target ? [button(target === '/productos' ? 'Ver colección' : 'Contacto', target,
        { backgroundColor: '#E3F5ED', textColor: '#103335', fontWeight: '600' })] : []),
    ))
  const stories = section('runly-open-stories', 'Dos tarjetas adaptables', 'En móvil se apilan. Cada tarjeta se edita por separado.',
    ({ box, text }) => {
      const card = (number, title, body, backgroundColor) => box(
        { ...panel, backgroundColor, textColor: '#162F39', boxShadow: '0 4px 16px #0000001a' },
        text(number, { ...eyebrow, textColor: '#315C69' }),
        text(title, { ...heading, fontSize: 38, mobileFontSize: 30 }),
        text(body, copy),
      )
      return box({ layout: 'grid', gap: 22, mobileGap: 14, _stagger: 100 },
        card('01', 'El origen', 'Todo empieza con una idea y una conversación.', '#E6F2EF'),
        card('02', 'El proceso', 'Elegimos los materiales y cuidamos cada acabado.', '#EAF0FA'),
      )
    })
  return [hero, stories]
}
