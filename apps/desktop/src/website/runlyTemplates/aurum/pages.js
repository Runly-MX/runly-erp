// Aurum pages: compositions of the section library plus the official commerce, account and blog blocks.
import { C, SERIF, img, band, eyebrow, h2, h3, body, small, primary, textLink, page } from './kit.js'
import {
  COLLECTIONS, heroEditorial, heroSplit, pageHeader, collectionsFeatured, productCollection, productCard,
  launches, brandStory, craftProcess, imageText, editorialGallery, benefits, faq, newsletter, contactBlock, legalBody,
} from './sections.js'

const T = 'atlas-aurum'
// Global compositions (index.js AURUM_GLOBALS): every page references the site's announcement bar, header and footer,
// so one edit reaches all pages. A page template may leave one out or use another (the confirmation page below).
export const GLOBAL = { announcement: 'aurum-announcement', header: 'aurum-header', footer: 'aurum-footer', footerCompact: 'aurum-footer-compact' }
const use = (a, componentId, name) => a.named(name, a.node('ComponentRefBlock', { componentId }))
const shell = (a, ...content) => [use(a, GLOBAL.announcement, 'Barra de anuncios'), use(a, GLOBAL.header, 'Navegación principal'), ...content, use(a, GLOBAL.footer, 'Pie de página')]
// Order confirmation keeps the visitor on the order: no announcement bar and the compact footer.
const focusedShell = (a, ...content) => [use(a, GLOBAL.header, 'Navegación principal'), ...content, use(a, GLOBAL.footerCompact, 'Pie compacto')]

const FAQ = [
  ['¿De qué material son las piezas?', 'Texto de ejemplo: describe aquí los materiales con los que trabajas. El material de cada pieza puede indicarse en su ficha.'],
  ['¿Puedo cambiar la talla de un anillo?', 'Texto de ejemplo: indica aquí si ofreces ajustes o cambios de talla, en qué plazo y bajo qué condiciones.'],
  ['¿Cuánto tarda mi pedido?', 'Texto de ejemplo: indica aquí tus plazos de preparación y envío.'],
  ['¿Cómo cuido mis joyas?', 'Texto de ejemplo: agrega aquí tus recomendaciones de cuidado y limpieza.'],
]

// ---- Inicio ----------------------------------------------------------------------------------------------------------
const home = page(T, 'home', 'Inicio', '/', 'Joyería hecha a mano: anillos, collares, aretes y pulseras.', (a) => shell(a,
  heroEditorial(a),
  collectionsFeatured(a),
  productCollection(a, { kicker: 'Novedades', title: 'Recién salidas del taller', text: 'Las piezas más recientes del catálogo, con su precio y disponibilidad al día.', limit: 4 }),
  launches(a),
  brandStory(a),
  editorialGallery(a),
  benefits(a),
  newsletter(a),
))

// ---- Catálogo --------------------------------------------------------------------------------------------------------
const catalog = page(T, 'catalog', 'Catálogo', '/catalogo', 'Todas las piezas de la casa: busca, filtra por colección y ordena por precio.', (a) => shell(a,
  pageHeader(a, { kicker: 'Catálogo', title: 'Todas las piezas', text: 'Busca por nombre, filtra por colección o disponibilidad y ordena por precio.' }),
  productCollection(a, { title: '', filters: true, limit: 12, columns: 3, tabletColumns: 2, mobileColumns: 2, cta: false }),
  benefits(a),
))

// ---- Colecciones -----------------------------------------------------------------------------------------------------
const collections = page(T, 'collections', 'Colecciones', '/colecciones', 'Anillos, collares, aretes y pulseras: las cuatro colecciones de la casa.', (a) => shell(a,
  pageHeader(a, { kicker: 'Colecciones', title: 'Cuatro familias, un mismo oficio', text: 'Cada colección tiene su página con las piezas de la categoría del mismo nombre en tu catálogo.', align: 'center' }),
  ...COLLECTIONS.map((c, i) => imageText(a, { kicker: `Colección 0${i + 1}`, title: c.name, text: c.line, image: c.image, alt: `Colección ${c.name}`, cta: [`Ver ${c.name.toLowerCase()}`, `/${c.slug}`], flip: i % 2 === 1, background: i % 2 ? C.sand : C.ivory })),
))

// ---- Detalle de colección ------------------------------------------------------------------------------------------
// One page per collection: the collection block filters by the catalog category with the same slug (the public engine
// has no URL filter, so each collection is its own page). Edit the slug in the block to point at another category.
const collectionPages = COLLECTIONS.map((c, i) => ({
  id: `collection-${c.slug}`, label: `Colección: ${c.name}`, routePath: `/${c.slug}`,
  page: page(T, `col-${c.slug}`, c.name, `/${c.slug}`, `${c.name}: ${c.line}`, (a) => shell(a,
    heroSplit(a, { kicker: `Colección 0${i + 1}`, title: c.name, text: c.line, image: c.image, alt: `Colección ${c.name}`, cta: ['Todas las colecciones', '/colecciones'] }),
    productCollection(a, { kicker: c.name, title: 'Piezas de la colección', limit: 12, columns: 3, tabletColumns: 2, mobileColumns: 2, categorySlug: c.slug, cta: false }),
    benefits(a),
  )),
}))

// ---- Ficha dinámica de producto ---------------------------------------------------------------------------------------
const product = page(T, 'product', 'Pieza', '/producto', 'Ficha de la pieza: fotografías, precio, variantes, disponibilidad y compra.', (a) => shell(a,
  a.named('Ficha de producto', a.box({ ...band({ paddingTop: 48, paddingBottom: 120 }), gap: 0 },
    a.slots('ProductDetailTemplateBlock', { detailHref: '/producto', backHref: '/catalogo' }, {
      layout: [a.box({ gap: 120, mobileGap: 72 },
        a.box({ layout: 'row', tabletLayout: 'column', gap: 80, tabletGap: 40, align: 'start' },
          a.box({ widthMode: 'percent', widthPercent: 56, tabletWidthMode: 'fill', gap: 0 },
            a.node('ProductGalleryBlock', { aspectRatio: '0.75', thumbnails: 'below', radius: 0, zoom: true })),
          a.box({ widthMode: 'percent', widthPercent: 44, tabletWidthMode: 'fill', gap: 22, position: 'sticky', anchorY: 'top', offsetY: 120, tabletPosition: 'flow' },
            a.text('Colección', { fontSize: 12, letterSpacing: 3, textTransform: 'uppercase', textColor: C.champagne, _bind: { field: 'category' } }),
            a.text('Nombre de la pieza', { tag: 'h1', fontFamily: SERIF, fontWeight: '400', fontSize: 56, tabletFontSize: 46, mobileFontSize: 38, lineHeight: 1.02, _bind: { field: 'title' } }),
            a.box({ layout: 'row', mobileLayout: 'row', gap: 14, align: 'center', wrap: 'wrap' },
              a.text('$0.00', { widthMode: 'auto', fontSize: 22, fontWeight: '500', letterSpacing: 0.4, _bind: { field: 'price' } }),
              a.text('$0.00', { widthMode: 'auto', fontSize: 16, textColor: C.muted, textDecoration: 'line-through', _bind: { field: 'compareAtPrice' } }),
              a.text('-0 %', { widthMode: 'auto', fontSize: 11, fontWeight: '600', letterSpacing: 1.6, textColor: C.ivory, backgroundColor: C.black, paddingTop: 5, paddingBottom: 5, paddingLeft: 10, paddingRight: 10, _bind: { field: 'discount' }, _showIf: { flag: 'onSale' } })),
            a.text('Disponible', { fontSize: 13, letterSpacing: 1.4, textTransform: 'uppercase', textColor: '#4E6B4A', _bind: { field: 'availability' } }),
            a.divider({ color: C.line, thickness: 1 }),
            a.node('ProductVariantPickerBlock', { showLabel: true, radius: 0 }),
            a.box({ layout: 'row', mobileLayout: 'row', gap: 12, align: 'center' },
              a.node('ProductQuantityBlock', { radius: 0 }),
              a.button('Agregar al carrito', '#', { buttonVariant: 'solid', cornerRadius: 0, widthMode: 'fill', fontSize: 12, fontWeight: '600', letterSpacing: 2.4, textTransform: 'uppercase', paddingTop: 18, paddingBottom: 18, _bind: { field: 'addToCart' }, _hover: { scale: '', shadow: '', brightness: 100, duration: 300, easing: 'ease', backgroundColor: '#B8956A', textColor: '#1C1814', focus: true } })),
            a.box({ layout: 'row', mobileLayout: 'row', gap: 24, align: 'center', wrap: 'wrap' },
              a.node('FavoriteToggleBlock', { accountHref: '/cuenta' }),
              textLink(a, 'Ver carrito', '/carrito')),
            a.text('Descripción de la pieza.', { fontSize: 16, lineHeight: 1.75, textColor: C.muted, _bind: { field: 'description' } }),
            a.node('ProductInfoBlock', { title: 'Detalles de la pieza' }),
            a.box({ gap: 10, backgroundColor: C.sand, paddingTop: 20, paddingBottom: 20, paddingLeft: 22, paddingRight: 22 },
              small(a, 'Texto de ejemplo: resume aquí tus envíos, cambios y garantía.', { textColor: C.ink }),
              textLink(a, 'Envíos y devoluciones', '/envios', { fontSize: 11 })))),
        a.box({ gap: 40 },
          a.box({ gap: 14 }, a.text('También te puede gustar', { fontSize: 12, letterSpacing: 3, textTransform: 'uppercase', textColor: C.champagne }), h2(a, 'Piezas que la acompañan', { fontSize: 48 })),
          a.slots('RelatedProductsBlock', { limit: 4, columns: 4, tabletColumns: 2, mobileColumns: 2, gap: 28, pagination: false, detailHref: '/producto' }, { card: [productCard(a)], empty: [small(a, 'Aún no hay piezas relacionadas.')] })))],
      missing: [a.box({ gap: 18, align: 'center', paddingTop: 80, paddingBottom: 80 }, h2(a, 'No encontramos esta pieza', { textAlign: 'center' }), body(a, 'Puede que ya no esté disponible o que el enlace haya cambiado.', { textAlign: 'center' }), primary(a, 'Ver el catálogo', '/catalogo'))],
    }))),
))

// ---- Nosotros --------------------------------------------------------------------------------------------------------
const about = page(T, 'about', 'Nosotros', '/nosotros', 'La historia de la marca, su taller y su manera de trabajar.', (a) => shell(a,
  heroSplit(a, { kicker: 'Nosotros', title: 'Un taller, una familia, un oficio.', text: 'Texto de ejemplo: presenta aquí tu taller y tu manera de trabajar.', image: 'historia', alt: 'Brazalete de oro sobre pedestal de piedra con luz de arco', cta: ['Ver el catálogo', '/catalogo'] }),
  brandStory(a, { cta: false }),
  craftProcess(a),
  imageText(a, { kicker: 'Materiales', title: 'Materiales y origen', text: 'Texto de ejemplo: cuenta de qué están hechas tus piezas y de dónde vienen los materiales y las piedras.', image: 'detail-oro', alt: 'Eslabones de oro en primer plano', cta: ['Escríbenos', '/contacto'] }),
  newsletter(a),
))

// ---- Diario (blog) ---------------------------------------------------------------------------------------------------
const postCard = (a) => a.box({ gap: 14 },
  a.box({ gap: 0, overflow: 'hidden', backgroundColor: C.sand, _showIf: { field: 'image' } }, a.image('', 'Imagen del artículo', { aspectRatio: '1.333333', _bind: { source: 'post', field: 'image' } })),
  a.box({ layout: 'row', mobileLayout: 'row', gap: 12, wrap: 'wrap' },
    a.text('Categoría', { widthMode: 'auto', fontSize: 11, letterSpacing: 2.2, textTransform: 'uppercase', textColor: C.champagne, _bind: { source: 'post', field: 'category' } }),
    a.text('Fecha', { widthMode: 'auto', fontSize: 11, letterSpacing: 1.2, textColor: C.muted, _bind: { source: 'post', field: 'date', format: 'date-long' } })),
  h3(a, 'Título del artículo', { _bind: { source: 'post', field: 'title' } }),
  small(a, 'Resumen del artículo.', { fontSize: 15, _bind: { source: 'post', field: 'excerpt' } }),
  textLink(a, 'Leer', '#', { _bind: { source: 'post', field: 'detailLink' } }))

const blog = page(T, 'blog', 'Diario', '/blog', 'Notas del taller: oficio, materiales, cuidado de las joyas y lanzamientos.', (a) => shell(a,
  pageHeader(a, { kicker: 'Diario', title: 'Notas desde el taller', text: 'Oficio, materiales, cuidado de las piezas y lanzamientos.' }),
  a.named('Índice del diario', a.box({ ...band({ paddingTop: 16 }), gap: 0 },
    a.slots('PostCollectionBlock', { limit: 9, columns: 3, tabletColumns: 2, mobileColumns: 1, gap: 40, pagination: true, showCategoryFilter: true, category: '', detailHref: '/articulo' },
      { card: [postCard(a)], empty: [a.box({ gap: 14, align: 'center', paddingTop: 48, paddingBottom: 48 }, h3(a, 'Aún no hay artículos'), small(a, 'Publica tu primer artículo desde Blog para verlo aquí.', { textAlign: 'center' }))] }))),
  imageText(a, { kicker: 'Guía', title: 'Cómo cuidar tus joyas', text: 'Una guía breve para que las piezas conserven su brillo: limpieza, guardado y qué evitar.', image: 'diario-perlas', alt: 'Hilo de perlas sobre lino', cta: ['Preguntas frecuentes', '/envios'], background: C.sand }),
))

const article = page(T, 'article', 'Artículo', '/articulo', 'Artículo del diario.', (a) => shell(a,
  a.named('Plantilla de artículo', a.box({ ...band({ paddingTop: 72 }), gap: 0, containerPreset: 'custom', contentMaxWidth: 860 },
    a.slots('PostDetailTemplateBlock', { backHref: '/blog' }, {
      layout: [a.box({ gap: 28 },
        textLink(a, 'Volver al diario', '/blog', { fontSize: 11 }),
        a.box({ layout: 'row', mobileLayout: 'row', gap: 14, wrap: 'wrap' },
          a.text('Categoría', { widthMode: 'auto', fontSize: 12, letterSpacing: 2.4, textTransform: 'uppercase', textColor: C.champagne, _bind: { source: 'post', field: 'category' } }),
          a.text('Fecha', { widthMode: 'auto', fontSize: 12, textColor: C.muted, _bind: { source: 'post', field: 'date', format: 'date-long' } })),
        a.text('Título del artículo', { tag: 'h1', fontFamily: SERIF, fontWeight: '400', fontSize: 68, tabletFontSize: 54, mobileFontSize: 40, lineHeight: 1.02, _bind: { source: 'post', field: 'title' } }),
        body(a, 'Resumen del artículo.', { fontSize: 20, _bind: { source: 'post', field: 'excerpt' } }),
        a.box({ gap: 0, overflow: 'hidden', _showIf: { field: 'image' } }, a.image('', 'Imagen del artículo', { aspectRatio: '1.777778', _bind: { source: 'post', field: 'image' } })),
        a.node('PostBodyBlock', {}),
        a.divider({ color: C.line, thickness: 1 }),
        textLink(a, 'Más notas del diario', '/blog'))],
    }))),
  newsletter(a),
))

// ---- Contacto --------------------------------------------------------------------------------------------------------
const contact = page(T, 'contact', 'Contacto', '/contacto', 'Visítanos, agenda una cita o escríbenos.', (a) => shell(a,
  pageHeader(a, { kicker: 'Contacto', title: 'Hablemos de tu pieza', text: 'Para una cita en el estudio, una pieza a medida o cualquier duda sobre un pedido.' }),
  contactBlock(a),
  faq(a, { items: FAQ }),
))

// ---- Compra y cuenta -------------------------------------------------------------------------------------------------
const cart = page(T, 'cart', 'Carrito', '/carrito', 'Tu selección, cupones, entrega y pago seguro.', (a) => shell(a,
  pageHeader(a, { kicker: 'Carrito', title: 'Tu selección' }),
  a.named('Carrito y pago', a.box({ ...band({ paddingTop: 8 }), layout: 'row', tabletLayout: 'column', gap: 64, tabletGap: 40, align: 'start' },
    a.box({ widthMode: 'percent', widthPercent: 60, tabletWidthMode: 'fill', gap: 32 },
      a.node('CartLinesBlock', { shopHref: '/catalogo', emptyTitle: 'Tu carrito está vacío' }),
      a.node('CheckoutDetailsBlock', { title: 'Tus datos' })),
    // No panel behind the store blocks: they paint their own cards on the theme background.
    a.box({ widthMode: 'percent', widthPercent: 40, tabletWidthMode: 'fill', gap: 8, position: 'sticky', anchorY: 'top', offsetY: 120, tabletPosition: 'flow' },
      a.node('CartCouponBlock', { title: 'Cupón', placeholder: 'Código de descuento' }),
      a.node('CartShippingBlock', { title: 'Entrega' }),
      a.node('CartSummaryBlock', { checkoutLabel: 'Pagar con tarjeta', note: 'Al pagar aceptas los términos y condiciones y el aviso de privacidad.' })))),
  benefits(a),
))

const thanks = page(T, 'thanks', 'Confirmación de compra', '/gracias', 'Estado de tu pedido.', (a) => focusedShell(a,
  // The receipt block reads the real order (paid, pending, failed or not found) and writes its own heading: the page claims nothing.
  a.named('Estado del pedido', a.box({ ...band({ paddingTop: 96 }), gap: 32, containerPreset: 'custom', contentMaxWidth: 860, align: 'center' },
    a.node('OrderReceiptBlock', { shopHref: '/catalogo', accountHref: '/cuenta' }),
    small(a, '¿Dudas sobre tu pedido? Escríbenos desde Contacto.', { textAlign: 'center' }))),
))

const account = page(T, 'account', 'Mi cuenta', '/cuenta', 'Tu cuenta: acceso, direcciones y piezas favoritas.', (a) => shell(a,
  pageHeader(a, { kicker: 'Mi cuenta', title: 'Bienvenida a la casa', titleTag: 'h2' }),
  a.named('Cuenta del cliente', a.box({ ...band({ paddingTop: 8 }), gap: 48 },
    a.node('AccountPortalBlock', {}),
    a.box({ layout: 'row', tabletLayout: 'column', gap: 48, align: 'start' },
      a.box({ widthMode: 'percent', widthPercent: 50, tabletWidthMode: 'fill', gap: 16 }, a.node('CustomerAddressesBlock', { accountHref: '/cuenta', title: 'Mis direcciones' })),
      a.box({ widthMode: 'percent', widthPercent: 50, tabletWidthMode: 'fill', gap: 16 }, a.node('CustomerFavoritesBlock', { accountHref: '/cuenta', title: 'Mis favoritos', detailHref: '/producto' }))),
    textLink(a, 'Ver mis pedidos', '/pedidos'))),
))

const orders = page(T, 'orders', 'Mis pedidos', '/pedidos', 'Historial y estado de tus pedidos.', (a) => shell(a,
  pageHeader(a, { kicker: 'Mi cuenta', title: 'Mis pedidos' }),
  a.named('Pedidos', a.box({ ...band({ paddingTop: 8 }), gap: 24 }, a.node('CustomerOrdersBlock', { title: 'Historial', accountHref: '/cuenta' }), textLink(a, 'Volver a mi cuenta', '/cuenta'))),
))

// ---- Políticas -------------------------------------------------------------------------------------------------------
const shipping = page(T, 'shipping', 'Envíos y devoluciones', '/envios', 'Plazos de envío, cambios, devoluciones y garantía.', (a) => shell(a,
  pageHeader(a, { kicker: 'Ayuda', title: 'Envíos y devoluciones' }),
  legalBody(a, { sections: [
    ['Envíos', 'Indica aquí tus zonas de entrega, paqueterías, costos y plazos. Ejemplo: las piezas disponibles se envían en uno o dos días hábiles con seguro y guía de rastreo.'],
    ['Cambios y devoluciones', 'Describe el plazo (por ejemplo, 30 días naturales), el estado en que debe devolverse la pieza, quién paga el envío de regreso y cómo se reembolsa.'],
    ['Piezas personalizadas', 'Aclara si las piezas grabadas o hechas a medida admiten cambios y en qué condiciones.'],
    ['Garantía', 'Explica qué cubre la garantía, su duración y cómo solicitarla.'],
  ] }),
  faq(a, { title: 'Dudas frecuentes', items: FAQ }),
))

const privacy = page(T, 'privacy', 'Aviso de privacidad', '/privacidad', 'Cómo tratamos tus datos personales.', (a) => shell(a,
  pageHeader(a, { kicker: 'Legal', title: 'Aviso de privacidad' }),
  legalBody(a, { sections: [
    ['Responsable', 'Nombre o razón social, domicilio y medio de contacto del responsable del tratamiento de los datos.'],
    ['Datos que recabamos', 'Por ejemplo: nombre, correo, teléfono, dirección de entrega y datos de facturación. Los pagos con tarjeta los procesa el proveedor de pagos; la tienda no almacena los datos de la tarjeta.'],
    ['Finalidades', 'Procesar pedidos, entregar productos, atender solicitudes y, si lo autorizas, enviarte noticias. Separa finalidades primarias y secundarias.'],
    ['Derechos ARCO', 'Explica cómo ejercer los derechos de acceso, rectificación, cancelación y oposición, y cómo revocar el consentimiento.'],
    ['Cambios al aviso', 'Indica cómo se comunicarán las modificaciones a este aviso.'],
  ] }),
))

const terms = page(T, 'terms', 'Términos y condiciones', '/terminos', 'Condiciones de venta y de uso del sitio.', (a) => shell(a,
  pageHeader(a, { kicker: 'Legal', title: 'Términos y condiciones' }),
  legalBody(a, { sections: [
    ['Precios y pagos', 'Precios en la moneda indicada, impuestos, medios de pago aceptados y momento en que se confirma un pedido.'],
    ['Disponibilidad', 'Qué ocurre si una pieza se agota después de la compra y cómo se reembolsa.'],
    ['Entregas', 'Responsabilidad durante el envío y procedimiento ante paquetes dañados o extraviados.'],
    ['Uso del sitio', 'Propiedad intelectual de imágenes y textos, uso permitido y limitaciones.'],
    ['Contacto y jurisdicción', 'Medio de contacto para aclaraciones y legislación aplicable.'],
  ] }),
))

export const AURUM_PAGES = [
  { id: 'home', label: 'Inicio', routePath: '/', required: true, page: home },
  { id: 'catalog', label: 'Catálogo', routePath: '/catalogo', page: catalog },
  { id: 'collections', label: 'Colecciones', routePath: '/colecciones', page: collections },
  ...collectionPages,
  { id: 'product', label: 'Ficha de producto', routePath: '/producto', page: product },
  { id: 'about', label: 'Nosotros', routePath: '/nosotros', page: about },
  { id: 'blog', label: 'Diario (blog)', routePath: '/blog', page: blog },
  { id: 'article', label: 'Plantilla de artículo', routePath: '/articulo', page: article },
  { id: 'contact', label: 'Contacto', routePath: '/contacto', page: contact },
  { id: 'cart', label: 'Carrito', routePath: '/carrito', page: cart },
  { id: 'account', label: 'Mi cuenta', routePath: '/cuenta', page: account },
  { id: 'orders', label: 'Mis pedidos', routePath: '/pedidos', page: orders },
  { id: 'thanks', label: 'Confirmación de compra', routePath: '/gracias', page: thanks },
  { id: 'shipping', label: 'Envíos y devoluciones', routePath: '/envios', page: shipping },
  { id: 'privacy', label: 'Aviso de privacidad', routePath: '/privacidad', page: privacy },
  { id: 'terms', label: 'Términos y condiciones', routePath: '/terminos', page: terms },
]
