// Mercado Next, General Commerce: the renewed Mercado on the Atlas Next standard. Brote's identity (deep green, warm
// off-white, coral) on Atlas primitives, the official store blocks and synced global regions. The historic
// `atlas-mercado` stays registered for the sites that applied it.
import { ASSET_ROOT, img, page } from './kit.js'
import { MERCADO_PAGES, GLOBAL } from './pages.js'
import { CARDS } from './cards.js'
import * as S from './sections.js'

// Poppins and Inter ship as same-origin WOFF2 (apps/api/public/website-fonts); each stack degrades to system faces.
const sans = "'Inter', 'Segoe UI', system-ui, -apple-system, sans-serif"
const heading = "'Poppins', 'Segoe UI', system-ui, -apple-system, sans-serif"
export const MERCADO_THEME = {
  color: { primary: '#14432F', primaryFg: '#FFFFFF', bg: '#F6F5F0', fg: '#15241C', muted: '#56635B', accent: '#C93F22', surface: '#ECEBE3', border: '#D9DDD3' },
  font: { sans, heading },
  radius: { sm: '6px', md: '12px', lg: '20px' },
  button: { style: 'solid', radius: 'md' },
  card: { radius: 'lg', shadow: 'none', padding: '4' },
}

const collection = (card, kick, title) => (a) => S.productCollection(a, { card: CARDS[card], kick, title, name: `Colección (${kick.toLowerCase()})`, limit: 8, columns: 4 })
// The section library, installed as the site's saved designs ("Mis diseños") so each one can be inserted again.
const LIBRARY = [
  ['Portada bento', S.heroBento], ['Categorías visuales', S.categoryTiles],
  ['Colección con tarjeta compacta', collection('compact', 'Selección', 'Productos destacados')],
  ['Colección con tarjeta destacada', collection('featured', 'Destacados', 'Lo que más nos gusta')],
  ['Colección con tarjeta promocional', collection('promo', 'Ofertas', 'Precios rebajados')],
  ['Colección con tarjeta editorial', (a) => S.productCollection(a, { card: CARDS.editorial, kick: 'Selección', title: 'Una selección para ti', limit: 4, columns: 2, tabletColumns: 2, mobileColumns: 1, name: 'Colección (editorial)' })],
  ['Banner asimétrico', S.promoBanner], ['Promociones dobles', S.duoPromo], ['Imagen y texto', S.editorial],
  ['Historia de la tienda', S.storyBlock], ['Preguntas frecuentes', (a) => S.faq(a, { items: [['Escribe una pregunta', 'Escribe la respuesta.']] })],
  ['Newsletter', S.newsletter], ['Contacto', S.contactBlock],
  ['Encabezado de página', (a) => S.pageHeader(a, { kick: 'Sección', title: 'Un título para la página', text: 'Una frase que la presente.', titleTag: 'h2' })],
  ['Encabezado de categoría', (a) => S.categoryHero(a, S.CATEGORIES[0])],
]
export const MERCADO_COMPOSITIONS = LIBRARY.map(([name, build], i) => {
  const doc = page('atlas-mercado-next', `lib${i + 1}`, name, '/', '', (a) => [build(a)])
  return { name: `Mercado · ${name}`, kind: 'section', fragment: { rootIds: doc.regions.main.children, blocks: doc.blocks } }
})

// Global compositions, installed once per site (Atlas Next contract `components`) and edited in Atlas > Componentes.
export const MERCADO_GLOBALS = Object.fromEntries([
  [GLOBAL.announcement, 'Barra promocional', S.announcement], [GLOBAL.header, 'Navegación principal', S.header],
  [GLOBAL.shopBar, 'Búsqueda y categorías', S.shopBar], [GLOBAL.services, 'Promesas de servicio', S.services],
  [GLOBAL.footer, 'Pie de página', S.footer], [GLOBAL.footerCompact, 'Pie compacto', S.footerCompact],
].map(([id, name, build]) => [id, { name, page: page('atlas-mercado-next', id, name, '/', '', (a) => [build(a)]) }]))

export const mercadoNextTemplate = {
  id: 'atlas-mercado-next',
  // Atlas Next template contract (packages/studio-interchange/src/website-template-contract.js).
  version: '1.0.0',
  siteModes: ['ecommerce'],
  builder: { min: '0.15.0' },
  category: 'tienda',
  label: 'Mercado · General Commerce',
  description: 'Tienda generalista multicategoría: portada bento, categorías visuales, búsqueda, ofertas reales, ficha, carrito, cuenta y pedidos sobre el catálogo real.',
  color: '#14432F',
  cover: img('cover'), // a real 800x500 capture of the published home (16:10 like the wizard card)
  premium: true,
  themeTokens: MERCADO_THEME,
  assetRoot: ASSET_ROOT,
  compositions: MERCADO_COMPOSITIONS,
  components: MERCADO_GLOBALS,
  pages: MERCADO_PAGES,
}
