// Aurum, Luxury Commerce: the first multipage premium template on Atlas primitives and the official store blocks.
import { ASSET_ROOT, img, page } from './kit.js'
import { AURUM_PAGES, GLOBAL } from './pages.js'
import * as S from './sections.js'

// Cormorant Garamond and DM Sans ship as same-origin WOFF2 (apps/api/public/website-fonts); while they load, or where
// a renderer has no web fonts, each stack degrades to a refined system face (Bodoni/Didot on Apple, Palatino on Windows).
const sans = "'DM Sans', 'Avenir Next', Avenir, 'Segoe UI', system-ui, sans-serif"
const serif = "'Cormorant Garamond', 'Bodoni 72', Didot, 'Iowan Old Style', 'Palatino Linotype', Palatino, 'Book Antiqua', Georgia, serif"
export const AURUM_THEME = {
  color: { primary: '#1C1814', primaryFg: '#F6F1E8', bg: '#F6F1E8', fg: '#1C1814', muted: '#6E645A', accent: '#B8956A', surface: '#ECE3D5', border: '#D9CCB8' },
  // heading: the runtime sets every page heading to --atlas-font-heading (falls back to sans when the theme has none).
  font: { sans, serif, heading: serif },
  radius: { sm: '0px', md: '2px', lg: '4px' },
  button: { style: 'solid', radius: 'sm' },
  card: { radius: 'sm', shadow: 'none', padding: '6' },
}

// The section library, installed as the site's saved designs ("Mis diseños") so each one can be inserted again.
const LIBRARY = [
  ['Hero editorial', S.heroEditorial],
  ['Hero dividido', (a) => S.heroSplit(a, { kicker: 'Colección', title: 'Un título para tu colección', text: 'Describe la colección en una o dos frases.', image: 'hero-necklace', alt: 'Collar con dije champaña sobre piedra', cta: ['Ver la colección', '/catalogo'] })],
  ['Colecciones destacadas', S.collectionsFeatured], ['Galería editorial', S.editorialGallery], ['Colección dinámica de productos', S.productCollection],
  ['Lanzamientos', S.launches], ['Historia de marca', S.brandStory], ['Proceso artesanal', S.craftProcess],
  ['Imagen y texto', (a) => S.imageText(a, { kicker: 'Detalle', title: 'Un título breve', text: 'Un párrafo que acompañe la imagen.', image: 'seda', alt: 'Aretes de botón sobre seda', cta: ['Saber más', '/nosotros'] })],
  ['Beneficios comerciales', S.benefits], ['Preguntas frecuentes', (a) => S.faq(a, { items: [['Escribe una pregunta', 'Escribe la respuesta.']] })],
  ['Newsletter', S.newsletter], ['Contacto', S.contactBlock],
]
export const AURUM_COMPOSITIONS = LIBRARY.map(([name, build], i) => {
  const doc = page('atlas-aurum', `lib${i + 1}`, name, '/', '', (a) => [build(a)])
  return { name: `Aurum · ${name}`, kind: 'section', fragment: { rootIds: doc.regions.main.children, blocks: doc.blocks } }
})

// Global compositions, installed once per site (Atlas Next contract `components`) and edited in Atlas > Componentes.
export const AURUM_GLOBALS = Object.fromEntries([
  [GLOBAL.announcement, 'Barra de anuncios', S.announcement], [GLOBAL.header, 'Navegación principal', S.header],
  [GLOBAL.footer, 'Pie de página', S.footer], [GLOBAL.footerCompact, 'Pie compacto', S.footerCompact],
].map(([id, name, build]) => [id, { name, page: page('atlas-aurum', id, name, '/', '', (a) => [build(a)]) }]))

export const aurumTemplate = {
  id: 'atlas-aurum',
  // Atlas Next template contract (packages/studio-interchange/src/website-template-contract.js). Atlas 0.14.0 suffices:
  // its theme color references fall back to their hex there; 0.15.0 makes them follow the theme.
  version: '1.0.0',
  siteModes: ['ecommerce'],
  builder: { min: '0.14.0' },
  category: 'tienda',
  label: 'Aurum · Luxury Commerce',
  description: 'Alta joyería editorial: tienda completa con catálogo, ficha, carrito, cuenta y diario, sobre el catálogo real.',
  color: '#B8956A',
  cover: img('hero-solitaire'),
  premium: true,
  themeTokens: AURUM_THEME,
  assetRoot: ASSET_ROOT,
  compositions: AURUM_COMPOSITIONS,
  components: AURUM_GLOBALS,
  pages: AURUM_PAGES,
}
