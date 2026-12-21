// Mercado Next pages: compositions of the section library, the card family and the official commerce and account blocks.
import { C, HEAD, R, band, h2, small, body, primary, arrowLink, page } from './kit.js'
import { compactCard, featuredCard, promoCard, editorialCard } from './cards.js'
import {
  CATEGORIES, OFFERS, heroBento, categoryTiles, productCollection, promoBanner, duoPromo, editorial, newsletter,
  pageHeader, categoryHero, categoryIndex, storyBlock, faq, contactBlock, legalBody,
} from './sections.js'

const T = 'atlas-mercado-next'
// Global compositions (index.js MERCADO_GLOBALS): every page references them, so one edit reaches all pages.
export const GLOBAL = { announcement: 'mercado-announcement', header: 'mercado-header', shopBar: 'mercado-shop-bar', services: 'mercado-services', footer: 'mercado-footer', footerCompact: 'mercado-footer-compact' }
const use = (a, id, name) => a.named(name, a.node('ComponentRefBlock', { componentId: id }))
const top = (a) => [use(a, GLOBAL.announcement, 'Barra promocional'), use(a, GLOBAL.header, 'Navegación principal'), use(a, GLOBAL.shopBar, 'Búsqueda y categorías')]
const shell = (a, ...content) => [...top(a), ...content, use(a, GLOBAL.services, 'Promesas de servicio'), use(a, GLOBAL.footer, 'Pie de página')]
const plainShell = (a, ...content) => [...top(a), ...content, use(a, GLOBAL.footer, 'Pie de página')]
// Order confirmation keeps the visitor on the order: header and compact footer only.
const focusedShell = (a, ...content) => [use(a, GLOBAL.header, 'Navegación principal'), ...content, use(a, GLOBAL.footerCompact, 'Pie compacto')]

const FAQ = [
  ['¿Cuánto tarda mi pedido?', 'Texto de ejemplo: indica aquí tus plazos de preparación y entrega por zona.'],
  ['¿Cuánto cuesta el envío?', 'El costo de envío se calcula en el carrito según la opción de entrega que elijas.'],
  ['¿Puedo cambiar o devolver un producto?', 'Texto de ejemplo: describe aquí el plazo, las condiciones y cómo solicitar un cambio.'],
  ['¿Qué formas de pago aceptan?', 'Pago con tarjeta procesado por el proveedor de pagos. La tienda no almacena los datos de tu tarjeta.'],
  ['¿Cómo sé si un producto está disponible?', 'Cada producto muestra su disponibilidad al día. Si está agotado, no podrás agregarlo al carrito.'],
  ['¿Necesito una cuenta para comprar?', 'Texto de ejemplo: indica si se puede comprar como invitado. Con una cuenta consultas tus pedidos, direcciones y favoritos.'],
]

// ---- Inicio ----------------------------------------------------------------------------------------------------------
const home = page(T, 'home', 'Inicio', '/', 'Tienda en línea con tecnología, hogar, cocina, moda, belleza, deportes, mascotas y niños.', (a) => shell(a,
  heroBento(a),
  categoryTiles(a),
  productCollection(a, { kick: 'Novedades', title: 'Recién llegados', link: ['Ver todo', '/catalogo'], limit: 10, columns: 5, name: 'Novedades' }),
  promoBanner(a),
  duoPromo(a),
  productCollection(a, { kick: 'Hogar', title: 'Para tu espacio', link: ['Ver hogar', '/hogar'], card: featuredCard, categorySlug: 'hogar', limit: 4, columns: 4, tabletColumns: 2, background: C.surface, name: 'Colección destacada' }),
  editorial(a),
  productCollection(a, { kick: 'Tecnología', title: 'Lo más nuevo en tecnología', link: ['Ver tecnología', '/tecnologia'], card: editorialCard, categorySlug: 'tecnologia', limit: 4, columns: 2, tabletColumns: 2, mobileColumns: 1, name: 'Colección editorial' }),
  newsletter(a),
))

// ---- Catálogo, búsqueda, ofertas -------------------------------------------------------------------------------------
const catalog = page(T, 'catalog', 'Catálogo', '/catalogo', 'Todos los productos: busca, filtra por categoría, marca o disponibilidad y ordena por precio.', (a) => shell(a,
  pageHeader(a, { kick: 'Catálogo', title: 'Todos los productos', text: 'Busca, filtra por categoría, marca o disponibilidad y ordena por precio.' }),
  productCollection(a, { filters: true, limit: 20, columns: 4, tabletColumns: 3, paddingTop: 20, name: 'Catálogo completo' }),
))

const search = page(T, 'search', 'Buscar', '/buscar', 'Busca productos por nombre en todo el catálogo.', (a) => plainShell(a,
  pageHeader(a, { kick: 'Buscar', title: '¿Qué estás buscando?', text: 'Escribe el nombre de un producto. Puedes filtrar los resultados por categoría, marca y disponibilidad.' }),
  productCollection(a, { filters: true, limit: 20, columns: 4, tabletColumns: 3, paddingTop: 20, emptyTitle: 'Sin resultados para tu búsqueda', name: 'Resultados de búsqueda' }),
  categoryTiles(a, { title: 'O explora por categoría' }),
))

// The collection reads ?oferta=1 (every link here carries it): only products whose catalog compare price is above the
// selling price. Without discounts in the catalog the empty state says so; nothing is invented.
const offers = page(T, 'offers', 'Ofertas', '/ofertas', 'Productos con descuento vigente en el catálogo.', (a) => shell(a,
  pageHeader(a, { kick: 'Ofertas', title: 'Ofertas y promociones', text: 'Productos con un precio rebajado vigente. Los descuentos y la disponibilidad vienen del catálogo, al día.', background: C.bg }),
  productCollection(a, { filters: true, categoryFilter: true, card: promoCard, limit: 20, columns: 4, tabletColumns: 3, paddingTop: 20, emptyTitle: 'No hay ofertas vigentes por ahora', name: 'Productos en oferta' }),
  promoBanner(a, { kick: 'Explora', title: 'Descubre todo el catálogo', text: 'Cientos de productos en todas las categorías.', href: '/catalogo', label: 'Ver el catálogo', image: 'editorial-gift' }),
))

// ---- Categorías ------------------------------------------------------------------------------------------------------
const categories = page(T, 'categories', 'Categorías', '/categorias', 'Todas las categorías de la tienda.', (a) => shell(a,
  pageHeader(a, { kick: 'Categorías', title: 'Explora por categoría', text: 'Cada categoría reúne los productos del catálogo con la categoría del mismo nombre.' }),
  categoryIndex(a),
  duoPromo(a),
))

// One page per category: the collection filters by the catalog category with the same slug (edit it in the block).
const categoryPages = CATEGORIES.map((c) => ({
  id: `category-${c.slug}`, label: `Categoría: ${c.name}`, routePath: `/${c.slug}`,
  page: page(T, `cat-${c.slug}`, c.name, `/${c.slug}`, `${c.name}: ${c.line}`, (a) => shell(a,
    categoryHero(a, c),
    productCollection(a, { filters: true, categoryFilter: false, categorySlug: c.slug, limit: 20, columns: 4, tabletColumns: 3, paddingTop: 20, name: `Productos de ${c.name.toLowerCase()}` }),
    promoBanner(a, { kick: 'Ofertas', title: 'Descuentos en todas las categorías', text: 'Mira los productos con precio rebajado vigente.', href: OFFERS, label: 'Ver ofertas', image: 'promo-wide' }),
  )),
}))

// ---- Ficha dinámica de producto ---------------------------------------------------------------------------------------
const product = page(T, 'product', 'Producto', '/producto', 'Ficha del producto: fotos, precio, variantes, disponibilidad y compra.', (a) => shell(a,
  a.named('Ficha de producto', a.box({ ...band({ paddingTop: 24, paddingBottom: 72, mobilePaddingTop: 12 }), gap: 0 },
    a.slots('ProductDetailTemplateBlock', { detailHref: '/producto', backHref: '/catalogo' }, {
      layout: [a.box({ gap: 64, mobileGap: 40 },
        a.box({ layout: 'row', tabletLayout: 'column', gap: 48, tabletGap: 24, align: 'start' },
          a.box({ widthMode: 'percent', widthPercent: 55, tabletWidthMode: 'fill', gap: 0, backgroundColor: C.card, cornerRadius: R.lg, overflow: 'hidden' },
            a.node('ProductGalleryBlock', { aspectRatio: '1', thumbnails: 'below', radius: R.md, zoom: true })),
          a.box({ widthMode: 'fill', gap: 16, position: 'sticky', anchorY: 'top', offsetY: 96, tabletPosition: 'flow' },
            a.box({ layout: 'row', mobileLayout: 'row', gap: 8, wrap: 'wrap', align: 'center' },
              a.text('Marca', { widthMode: 'auto', fontSize: 13, fontWeight: '600', textColor: C.fg, _bind: { field: 'brand' }, _showIf: { field: 'brand' } }),
              a.text('Categoría', { widthMode: 'auto', fontSize: 13, textColor: C.muted, _bind: { field: 'category' } })),
            a.text('Nombre del producto', { tag: 'h1', fontFamily: HEAD, fontWeight: '700', fontSize: 36, tabletFontSize: 30, mobileFontSize: 24, lineHeight: 1.12, letterSpacing: -0.5, _bind: { field: 'title' } }),
            a.box({ layout: 'row', mobileLayout: 'row', gap: 10, align: 'center', wrap: 'wrap' },
              a.text('$0.00', { widthMode: 'auto', fontSize: 28, mobileFontSize: 24, fontWeight: '700', textColor: C.fg, _bind: { field: 'price' } }),
              a.text('$0.00', { widthMode: 'auto', fontSize: 16, textColor: C.muted, textDecoration: 'line-through', _bind: { field: 'compareAtPrice' } }),
              a.text('-0 %', { widthMode: 'auto', fontSize: 13, fontWeight: '700', textColor: '#FFFFFF', backgroundColor: C.coral, cornerRadius: R.sm, paddingTop: 4, paddingBottom: 4, paddingLeft: 8, paddingRight: 8, _bind: { field: 'discount' }, _showIf: { flag: 'onSale' } })),
            a.text('Disponible', { widthMode: 'auto', fontSize: 14, fontWeight: '600', textColor: '#2F6B3F', _bind: { field: 'availability' }, _showIf: { flag: 'inStock' } }),
            a.text('Agotado', { widthMode: 'auto', fontSize: 14, fontWeight: '600', textColor: '#9A2E17', _bind: { field: 'availability' }, _showIf: { flag: 'outOfStock' } }),
            a.divider({ color: C.line, thickness: 1 }),
            a.node('ProductVariantPickerBlock', { showLabel: true, radius: R.md }),
            a.box({ layout: 'row', mobileLayout: 'row', gap: 10, align: 'center' },
              a.node('ProductQuantityBlock', { radius: R.md }),
              a.button('Agregar al carrito', '#', { buttonVariant: 'solid', cornerRadius: R.md, widthMode: 'fill', fontSize: 15, fontWeight: '600', minHeight: 48, paddingTop: 14, paddingBottom: 14, _bind: { field: 'addToCart' }, _pressed: { scale: 0.97, brightness: 100 }, _hover: { scale: '', shadow: '', brightness: 112, duration: 200, easing: 'ease', focus: true } })),
            a.box({ layout: 'row', mobileLayout: 'row', gap: 20, align: 'center', wrap: 'wrap' }, a.node('FavoriteToggleBlock', { accountHref: '/cuenta' }), arrowLink(a, 'Ver carrito', '/carrito')),
            a.text('Descripción del producto.', { fontSize: 15, lineHeight: 1.7, textColor: C.muted, _bind: { field: 'description' } }),
            a.node('ProductInfoBlock', { title: 'Características' }),
            a.box({ layout: 'row', mobileLayout: 'row', gap: 12, align: 'start', backgroundColor: C.surface, cornerRadius: R.md, paddingTop: 14, paddingBottom: 14, paddingLeft: 16, paddingRight: 16 },
              a.icon('truck', { size: 20, strokeWidth: 1.75, textColor: C.green, widthMode: 'auto' }),
              a.box({ gap: 4 }, small(a, 'El costo de envío se calcula en el carrito. Texto de ejemplo: resume aquí tus plazos y cambios.', { textColor: C.fg }), arrowLink(a, 'Envíos y devoluciones', '/envios', { fontSize: 13 }))))),
        a.box({ gap: 20 },
          a.box({ layout: 'row', mobileLayout: 'row', wrap: 'wrap', align: 'end', justify: 'space-between', gap: 12 }, h2(a, 'También te puede interesar'), arrowLink(a, 'Ver el catálogo', '/catalogo')),
          a.slots('RelatedProductsBlock', { limit: 5, columns: 5, tabletColumns: 3, mobileColumns: 2, gap: 18, pagination: false, detailHref: '/producto' }, { card: [compactCard(a)], empty: [small(a, 'Aún no hay productos relacionados.')] })))],
      missing: [a.box({ gap: 16, align: 'center', paddingTop: 72, paddingBottom: 72 }, h2(a, 'No encontramos este producto', { textAlign: 'center' }), body(a, 'Puede que ya no esté disponible o que el enlace haya cambiado.', { textAlign: 'center' }), primary(a, 'Ver el catálogo', '/catalogo'))],
    }))),
))

// ---- Compra y cuenta -------------------------------------------------------------------------------------------------
const cart = page(T, 'cart', 'Carrito', '/carrito', 'Tu carrito, cupones, entrega y pago seguro.', (a) => plainShell(a,
  pageHeader(a, { kick: 'Carrito', title: 'Tu carrito' }),
  a.named('Carrito y pago', a.box({ ...band({ paddingTop: 12 }), layout: 'row', tabletLayout: 'column', gap: 40, tabletGap: 24, align: 'start' },
    a.box({ widthMode: 'percent', widthPercent: 60, tabletWidthMode: 'fill', gap: 24 },
      a.node('CartLinesBlock', { shopHref: '/catalogo', emptyTitle: 'Tu carrito está vacío' }),
      a.node('CheckoutDetailsBlock', { title: 'Tus datos' })),
    a.box({ widthMode: 'fill', gap: 8, position: 'sticky', anchorY: 'top', offsetY: 96, tabletPosition: 'flow' },
      a.node('CartCouponBlock', { title: 'Cupón', placeholder: 'Código de descuento' }),
      a.node('CartShippingBlock', { title: 'Entrega' }),
      a.node('CartSummaryBlock', { checkoutLabel: 'Pagar con tarjeta', note: 'Al pagar aceptas los términos y condiciones y el aviso de privacidad.' })))),
))

const thanks = page(T, 'thanks', 'Confirmación de compra', '/gracias', 'Estado de tu pedido.', (a) => focusedShell(a,
  // The receipt block reads the real order (paid, pending, failed or not found) and writes its own heading.
  a.named('Estado del pedido', a.box({ ...band({ paddingTop: 56 }), gap: 24, containerPreset: 'custom', contentMaxWidth: 820, align: 'center' },
    a.node('OrderReceiptBlock', { shopHref: '/catalogo', accountHref: '/cuenta' }),
    small(a, '¿Dudas sobre tu pedido? Escríbenos desde Contacto.', { textAlign: 'center' }))),
))

const account = page(T, 'account', 'Mi cuenta', '/cuenta', 'Tu cuenta: acceso, direcciones y favoritos.', (a) => plainShell(a,
  pageHeader(a, { kick: 'Mi cuenta', title: 'Tu cuenta', titleTag: 'h2' }),
  a.named('Cuenta del cliente', a.box({ ...band({ paddingTop: 12 }), gap: 32 },
    a.node('AccountPortalBlock', {}),
    a.box({ layout: 'row', tabletLayout: 'column', gap: 32, align: 'start' },
      a.box({ widthMode: 'percent', widthPercent: 50, tabletWidthMode: 'fill', gap: 12 }, a.node('CustomerAddressesBlock', { accountHref: '/cuenta', title: 'Mis direcciones' })),
      a.box({ widthMode: 'percent', widthPercent: 50, tabletWidthMode: 'fill', gap: 12 }, a.node('CustomerFavoritesBlock', { accountHref: '/cuenta', title: 'Mis favoritos', detailHref: '/producto' }))),
    arrowLink(a, 'Ver mis pedidos', '/pedidos'))),
))

const orders = page(T, 'orders', 'Mis pedidos', '/pedidos', 'Historial y estado de tus pedidos.', (a) => plainShell(a,
  pageHeader(a, { kick: 'Mi cuenta', title: 'Mis pedidos' }),
  a.named('Pedidos', a.box({ ...band({ paddingTop: 12 }), gap: 20 }, a.node('CustomerOrdersBlock', { title: 'Historial', accountHref: '/cuenta' }), arrowLink(a, 'Volver a mi cuenta', '/cuenta'))),
))

// ---- Empresa y ayuda -------------------------------------------------------------------------------------------------
const about = page(T, 'about', 'Nosotros', '/nosotros', 'Quiénes somos y cómo trabajamos.', (a) => shell(a,
  pageHeader(a, { kick: 'Nosotros', title: 'Todo lo de cada día, bien elegido', text: 'Texto de ejemplo: presenta aquí tu negocio en una o dos frases.' }),
  storyBlock(a),
  editorial(a, { kick: 'Cómo elegimos', title: 'Productos que usarías tú', text: 'Texto de ejemplo: explica tus criterios de selección, tus proveedores y tu compromiso con la calidad.', image: 'promo-wide', alt: 'Hervidor, taza y tabla de madera', cta: ['Ver el catálogo', '/catalogo'], flip: true }),
  newsletter(a),
))

const contact = page(T, 'contact', 'Contacto', '/contacto', 'Escríbenos o visítanos.', (a) => shell(a,
  pageHeader(a, { kick: 'Contacto', title: 'Estamos para ayudarte', text: 'Dudas sobre productos, pedidos, envíos o ventas a empresas.' }),
  contactBlock(a),
))

const help = page(T, 'help', 'Preguntas frecuentes', '/ayuda', 'Respuestas sobre pedidos, envíos, pagos y cambios.', (a) => shell(a,
  pageHeader(a, { kick: 'Ayuda', title: 'Preguntas frecuentes', titleTag: 'h1' }),
  faq(a, { title: 'Pedidos, envíos y pagos', items: FAQ }),
))

const legal = (id, title, path, description, sections, kick = 'Legal') => page(T, id, title, path, description, (a) => plainShell(a,
  pageHeader(a, { kick, title }), legalBody(a, { sections })))
const shipping = legal('shipping', 'Envíos y devoluciones', '/envios', 'Plazos de envío, cambios y devoluciones.', [
  ['Envíos', 'Indica aquí tus zonas de entrega, paqueterías, costos y plazos. El costo se calcula en el carrito según la opción de entrega.'],
  ['Cambios y devoluciones', 'Describe el plazo, el estado en que debe devolverse el producto, quién paga el envío de regreso y cómo se reembolsa.'],
  ['Productos con garantía del fabricante', 'Aclara cómo se tramitan las garantías de electrónica y electrodomésticos.'],
  ['Productos que no admiten cambios', 'Por ejemplo, artículos de higiene personal abiertos. Indícalo aquí.'],
], 'Ayuda')
const privacy = legal('privacy', 'Aviso de privacidad', '/privacidad', 'Cómo tratamos tus datos personales.', [
  ['Responsable', 'Nombre o razón social, domicilio y medio de contacto del responsable del tratamiento de los datos.'],
  ['Datos que recabamos', 'Por ejemplo: nombre, correo, teléfono, dirección de entrega y datos de facturación. Los pagos con tarjeta los procesa el proveedor de pagos; la tienda no almacena los datos de la tarjeta.'],
  ['Finalidades', 'Procesar pedidos, entregar productos, atender solicitudes y, si lo autorizas, enviarte noticias.'],
  ['Derechos ARCO', 'Explica cómo ejercer los derechos de acceso, rectificación, cancelación y oposición, y cómo revocar el consentimiento.'],
])
const terms = legal('terms', 'Términos y condiciones', '/terminos', 'Condiciones de venta y de uso del sitio.', [
  ['Precios y pagos', 'Precios en la moneda indicada, impuestos, medios de pago aceptados y momento en que se confirma un pedido.'],
  ['Disponibilidad', 'Qué ocurre si un producto se agota después de la compra y cómo se reembolsa.'],
  ['Promociones', 'Vigencia y condiciones de los descuentos y cupones.'],
  ['Uso del sitio', 'Propiedad intelectual de imágenes y textos, uso permitido y limitaciones.'],
])

export const MERCADO_PAGES = [
  { id: 'home', label: 'Inicio', routePath: '/', required: true, page: home },
  { id: 'catalog', label: 'Catálogo', routePath: '/catalogo', page: catalog },
  { id: 'categories', label: 'Categorías', routePath: '/categorias', page: categories },
  ...categoryPages,
  { id: 'search', label: 'Resultados de búsqueda', routePath: '/buscar', page: search },
  { id: 'offers', label: 'Ofertas y promociones', routePath: '/ofertas', page: offers },
  { id: 'product', label: 'Ficha de producto', routePath: '/producto', page: product },
  { id: 'cart', label: 'Carrito', routePath: '/carrito', page: cart },
  { id: 'account', label: 'Mi cuenta', routePath: '/cuenta', page: account },
  { id: 'orders', label: 'Mis pedidos', routePath: '/pedidos', page: orders },
  { id: 'thanks', label: 'Confirmación de compra', routePath: '/gracias', page: thanks },
  { id: 'about', label: 'Nosotros', routePath: '/nosotros', page: about },
  { id: 'contact', label: 'Contacto', routePath: '/contacto', page: contact },
  { id: 'help', label: 'Preguntas frecuentes', routePath: '/ayuda', page: help },
  { id: 'shipping', label: 'Envíos y devoluciones', routePath: '/envios', page: shipping },
  { id: 'privacy', label: 'Aviso de privacidad', routePath: '/privacidad', page: privacy },
  { id: 'terms', label: 'Términos y condiciones', routePath: '/terminos', page: terms },
]
