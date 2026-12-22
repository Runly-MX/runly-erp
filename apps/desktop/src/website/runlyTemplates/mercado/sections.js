// Mercado Next section library. Each function composes Atlas primitives (and the official catalog/forms blocks where the
// flow needs real data) and returns the root id of one selectable, renameable section. The same functions build the pages
// and the "Mercado · ..." saved designs, so the library and the pages never drift.
import { C, HEAD, R, img, band, pad, reveal, zoom, lift, kicker, display, h2, h3, body, small, primary, outline, light, arrowLink, cover, linkedImage, headRow } from './kit.js'
import { compactCard } from './cards.js'

export const CATEGORIES = [
  { slug: 'tecnologia', name: 'Tecnología', line: 'Audio, relojes y accesorios para cada día.' },
  { slug: 'hogar', name: 'Hogar', line: 'Iluminación, decoración y aromas para tu espacio.' },
  { slug: 'cocina', name: 'Cocina', line: 'Tazas, hervidores y utensilios que se usan a diario.' },
  { slug: 'moda', name: 'Moda', line: 'Accesorios y básicos para todos los días.' },
  { slug: 'belleza', name: 'Belleza', line: 'Cuidado de la piel y fragancias.' },
  { slug: 'deportes', name: 'Deportes', line: 'Equipo para entrenar en casa o al aire libre.' },
  { slug: 'mascotas', name: 'Mascotas', line: 'Comederos, camas y juguetes.' },
  { slug: 'ninos', name: 'Niños', line: 'Juguetes de madera y juegos para aprender.' },
]
// Categories open the catalog filtered by the real catalog category: a business with other categories edits the slugs
// here (one synced shop bar plus the home tiles) and never has to keep a page per category.
export const catHref = (slug) => `/catalogo?category=${slug}`
export const OFFERS = '/ofertas' // its collection is set to offers only: real discounts from the catalog, even opened directly

// ---- Global regions ---------------------------------------------------------------------------------------------------
export const announcement = (a) => a.named('Barra promocional', a.box(
  { fullBleed: true, containerPreset: 'full', backgroundColor: C.deep, layout: 'row', mobileLayout: 'row', wrap: 'wrap', justify: 'center', align: 'center', gap: 10, mobileGap: 6, paddingTop: 9, paddingBottom: 9, paddingLeft: 16, paddingRight: 16 },
  a.text('Texto de ejemplo: anuncia aquí tu envío, promoción o temporada.', { widthMode: 'auto', fontSize: 13, mobileFontSize: 12, textAlign: 'center', textColor: C.onDark }),
  a.link('Ver ofertas', OFFERS, { widthMode: 'auto', fontSize: 13, mobileFontSize: 12, fontWeight: '600', textColor: C.butter, textDecoration: 'underline' })))

// Native navbar: <nav> landmark, brand and logo from the wizard, collapsing menu; the cart stays visible as the CTA.
export const header = (a) => a.named('Navegación principal', a.node('NavbarBlock', {
  variant: 'light', brand: 'Brote', showBrandName: true, brandHref: '/', logoSrc: '', logoAlt: '', logoHeight: '32', tagline: '', brandDirection: 'row', brandGap: 10,
  links: [['Catálogo', '/catalogo'], ['Categorías', '/categorias'], ['Ofertas', OFFERS], ['Buscar', '/buscar'], ['Ayuda', '/ayuda'], ['Mi cuenta', '/cuenta']].map(([l, h]) => `${l} | ${h}`).join('\n'),
  ctaLabel: 'Carrito', ctaHref: '/carrito', ctaVariant: 'solid', height: '64', maxWidth: '1440px', paddingX: '24px', sticky: true,
  submenuTrigger: 'hover', submenuAlignment: 'start', menuAnimation: 'fade', mobileBreakpoint: '1024px', mobileCollapse: 'responsive', mobileMenuStyle: 'dropdown',
}))

// Search and categories one tap away on every page: a search field that opens the results page and a category rail
// (scrolls sideways on phones). The field is the Website catalog search block, a real form.
// A chip's label width (14 px text, 14 px side padding) as a floor: flex items in the scrolling rail must not shrink.
const chipWidth = (label) => Math.ceil(label.length * 8.6 + 30)

export const shopBar = (a) => a.named('Búsqueda y categorías', a.box(
  { fullBleed: true, containerPreset: '2xl', backgroundColor: C.card, borderColor: C.line, layout: 'row', tabletLayout: 'column', gap: 20, tabletGap: 10, align: 'center', tabletAlign: 'stretch', paddingTop: 12, paddingBottom: 12, paddingLeft: 32, paddingRight: 32, tabletPaddingLeft: 28, tabletPaddingRight: 28, mobilePaddingLeft: 16, mobilePaddingRight: 16, mobilePaddingTop: 10, mobilePaddingBottom: 10 },
  a.box({ widthMode: 'percent', widthPercent: 34, tabletWidthMode: 'fill', layout: 'row', tabletLayout: 'row', mobileLayout: 'row', gap: 8, align: 'center' },
    // Real search: the catalog search block submits ?q= to /buscar (Enter or the keyboard's search key).
    a.box({ widthMode: 'fill', minWidth: 0, gap: 0 }, a.named('Buscar en el catálogo', a.node('CatalogSearchBlock', { action: '/buscar', placeholder: 'Buscar productos, marcas y más', buttonLabel: 'Buscar', showButton: false, height: 44, cornerRadius: R.md }))),
    // The header folds its Carrito button into the menu below 1024 px: tablets and phones keep the cart one tap away here.
    a.link('Carrito', '/carrito', { widthMode: 'auto', minWidth: chipWidth('Carrito'), whiteSpace: 'nowrap', fontSize: 14, fontWeight: '600', textColor: C.onDark, textDecoration: 'none', backgroundColor: C.green, cornerRadius: R.md, paddingTop: 12, paddingBottom: 12, paddingLeft: 14, paddingRight: 14, minHeight: 44, visibility: 'collapsed', tabletVisibility: 'visible', mobileVisibility: 'visible' })),
  a.box({ widthMode: 'fill', layout: 'row', mobileLayout: 'row', tabletLayout: 'row', wrap: 'nowrap', gap: 8, overflow: 'auto', align: 'center' },
    ...CATEGORIES.map((c) => a.link(c.name, catHref(c.slug), { widthMode: 'auto', minWidth: chipWidth(c.name), whiteSpace: 'nowrap', fontSize: 14, fontWeight: '500', textColor: C.fg, textDecoration: 'none', backgroundColor: C.bg, cornerRadius: 200, paddingTop: 9, paddingBottom: 9, paddingLeft: 14, paddingRight: 14, minHeight: 40, _hover: { scale: '', shadow: '', brightness: 100, duration: 150, easing: 'ease', backgroundColor: '#DDE6D5', focus: true } })),
    a.link('Ofertas', OFFERS, { widthMode: 'auto', minWidth: chipWidth('Ofertas'), whiteSpace: 'nowrap', fontSize: 14, fontWeight: '600', textColor: C.coral, textDecoration: 'none', backgroundColor: C.coralWash, cornerRadius: 200, paddingTop: 9, paddingBottom: 9, paddingLeft: 14, paddingRight: 14, minHeight: 40 }))))

export const services = (a) => a.named('Promesas de servicio', a.box(
  { ...band({ paddingTop: 40, paddingBottom: 40 }), backgroundColor: C.surface },
  a.box({ layout: 'grid', columns: 4, tabletLayout: 'grid', tabletColumns: 2, mobileLayout: 'grid', mobileColumns: 2, gap: 20, mobileGap: 14 },
    ...[['truck', 'Envíos', 'Texto de ejemplo: zonas y plazos de entrega.'], ['package', 'Cambios', 'Texto de ejemplo: tu política de cambios.'], ['lock', 'Pago seguro', 'Texto de ejemplo: los medios de pago que aceptas.'], ['message', 'Atención', 'Texto de ejemplo: horario y canales de ayuda.']]
      .map(([icon, title, text], i) => a.box({ layout: 'row', mobileLayout: 'column', gap: 12, mobileGap: 8, align: 'start', ...reveal(i * 80, 'fade-in') },
        a.icon(icon, { size: 22, strokeWidth: 1.75, textColor: C.green, widthMode: 'auto', backgroundColor: C.card, cornerRadius: R.md, paddingTop: 10, paddingBottom: 10, paddingLeft: 10, paddingRight: 10 }),
        a.box({ gap: 2 }, a.text(title, { fontSize: 15, fontWeight: '600', textColor: C.fg }), small(a, text)))))))

export const footer = (a) => a.named('Pie de página', a.box(
  { fullBleed: true, containerPreset: '2xl', backgroundColor: C.deep, gap: 40, mobileGap: 28, ...pad(64, 40, { mobile: 40 }) },
  a.box({ layout: 'row', tabletLayout: 'grid', tabletColumns: 2, mobileLayout: 'grid', mobileColumns: 2, gap: 40, mobileGap: 28, justify: 'space-between', align: 'start' },
    a.box({ gap: 14, widthMode: 'percent', widthPercent: 30, tabletWidthMode: 'fill', tabletGridColumnSpan: 2, mobileGridColumnSpan: 2 },
      a.node('LogoElementBlock', { brand: 'Brote', showBrandName: true, brandHref: '/', fontFamily: HEAD, fontSize: 26, fontWeight: '700', textColor: C.onDark, widthMode: 'auto' }),
      small(a, 'Tu tienda para todo lo de cada día. Describe aquí tu negocio en una o dos frases.', { textColor: C.onDarkMuted, maxWidth: 320 })),
    ...[['Tienda', [['Catálogo', '/catalogo'], ['Categorías', '/categorias'], ['Ofertas', OFFERS], ['Buscar', '/buscar']]], ['Ayuda', [['Preguntas frecuentes', '/ayuda'], ['Envíos y devoluciones', '/envios'], ['Contacto', '/contacto']]], ['Tu cuenta', [['Mi cuenta', '/cuenta'], ['Mis pedidos', '/pedidos'], ['Carrito', '/carrito']]], ['Empresa', [['Nosotros', '/nosotros'], ['Privacidad', '/privacidad'], ['Términos', '/terminos']]]]
      .map(([title, links]) => a.box({ gap: 10, widthMode: 'auto', tabletWidthMode: 'fill' },
        a.text(title, { fontSize: 13, fontWeight: '600', letterSpacing: 0.8, textTransform: 'uppercase', textColor: C.butter }),
        ...links.map(([label, href]) => a.link(label, href, { fontSize: 14, textColor: C.onDark, textDecoration: 'none', widthMode: 'auto', minHeight: 28, _hover: { scale: '', shadow: '', brightness: 100, duration: 150, easing: 'ease', textColor: '#F3E3B5', focus: true } }))))),
  a.divider({ color: C.lineDark, thickness: 1 }),
  a.box({ layout: 'row', mobileLayout: 'column', gap: 8, justify: 'space-between' },
    small(a, '© {{brand}}. Todos los derechos reservados.', { textColor: C.onDarkMuted, widthMode: 'auto', fontSize: 12 }),
    small(a, 'Texto de ejemplo: indica aquí moneda, impuestos y medios de pago.', { textColor: C.onDarkMuted, widthMode: 'auto', fontSize: 12 }))))

export const footerCompact = (a) => a.named('Pie compacto', a.box(
  { fullBleed: true, containerPreset: '2xl', backgroundColor: C.deep, layout: 'row', mobileLayout: 'column', gap: 12, justify: 'space-between', align: 'center', mobileAlign: 'start', ...pad(24, 40, { mobile: 24 }) },
  small(a, '© {{brand}}. Todos los derechos reservados.', { textColor: C.onDarkMuted, widthMode: 'auto', fontSize: 12 }),
  a.box({ layout: 'row', mobileLayout: 'row', wrap: 'wrap', gap: 20, widthMode: 'auto' },
    ...[['Ayuda', '/ayuda'], ['Envíos y devoluciones', '/envios'], ['Privacidad', '/privacidad']].map(([l, h]) => a.link(l, h, { fontSize: 13, textColor: C.onDark, textDecoration: 'none', widthMode: 'auto', minHeight: 28 })))))

// ---- Home ---------------------------------------------------------------------------------------------------------------
const tile = (a, { title, text, href, label, image, alt, bg, dark = false, span = {} }) => a.box(
  { position: 'relative', overflow: 'hidden', backgroundColor: bg, cornerRadius: R.lg, gap: 0, justify: 'space-between', ...span, ...lift },
  a.box({ gap: 6, ...pad(24, 24, { tablet: 20, mobile: 14, tabletX: 20, mobileX: 14 }), paddingBottom: 0, mobilePaddingBottom: 0, tabletPaddingBottom: 0, layer: 1 },
    h3(a, title, { fontSize: 22, mobileFontSize: 16, textColor: dark ? '#FFFFFF' : C.fg }),
    text && small(a, text, { textColor: dark ? '#FBE9E3' : C.muted, mobileVisibility: 'collapsed' }),
    arrowLink(a, label, href, { textColor: dark ? '#FFFFFF' : C.green, fontSize: 13 })),
  image && linkedImage(a, img(image), alt, '1.333333', href, `${title}: ${label}`, { image: zoom }))

export const heroBento = (a) => a.named('Portada bento', a.box(
  { ...band({ paddingTop: 28, paddingBottom: 40, mobilePaddingTop: 14, mobilePaddingBottom: 24 }) },
  a.box({ layout: 'grid', columns: 4, tabletLayout: 'grid', tabletColumns: 2, mobileLayout: 'grid', mobileColumns: 2, gap: 16, mobileGap: 10 },
    a.box({ gridColumnSpan: 2, gridRowSpan: 2, tabletGridColumnSpan: 2, mobileGridColumnSpan: 2, backgroundColor: C.sage, cornerRadius: R.lg, overflow: 'hidden', layout: 'row', tabletLayout: 'row', mobileLayout: 'column', gap: 0, align: 'stretch' },
      a.box({ widthMode: 'percent', widthPercent: 52, mobileWidthMode: 'fill', gap: 18, mobileGap: 12, justify: 'center', ...pad(44, 40, { tablet: 32, mobile: 22, tabletX: 28, mobileX: 18 }), ...reveal(80) },
        kicker(a, 'Tienda en línea', { textColor: C.green }),
        display(a, 'Todo lo de cada día, en un solo lugar.', { fontSize: 50, tabletFontSize: 40, mobileFontSize: 30 }),
        body(a, 'Tecnología, hogar, cocina, moda y más, con precios y disponibilidad al día.', { textColor: C.fg, maxWidth: 380 }),
        a.box({ layout: 'row', mobileLayout: 'row', wrap: 'wrap', gap: 10 }, primary(a, 'Comprar ahora', '/catalogo'), outline(a, 'Ver ofertas', OFFERS))),
      a.box({ widthMode: 'fill', gap: 0, overflow: 'hidden' }, a.image(img('hero-main'), 'Bocina inteligente, taza de cerámica y florero con ramas sobre pedestales', { aspectRatio: '0.75', mobileAspectRatio: '1.333333', _animation: { preset: 'fade-in', duration: 900, delay: 0, easing: 'ease-out', once: true } }))),
    tile(a, { title: 'Tecnología', text: 'Audífonos, relojes y bocinas.', href: catHref('tecnologia'), label: 'Explorar', image: 'hero-tech', alt: 'Estuche de audífonos inalámbricos y reloj inteligente', bg: C.butter }),
    tile(a, { title: 'Hogar', text: 'Luz cálida y aromas.', href: catHref('hogar'), label: 'Explorar', image: 'hero-home', alt: 'Lámpara de cerámica y vela aromática', bg: C.surface }),
    a.box({ gridColumnSpan: 2, tabletGridColumnSpan: 2, mobileGridColumnSpan: 2, position: 'relative', backgroundColor: C.coral, cornerRadius: R.lg, layout: 'row', mobileLayout: 'row', align: 'center', justify: 'space-between', gap: 16, ...pad(26, 28, { tablet: 22, mobile: 18, tabletX: 22, mobileX: 18 }), ...lift },
      a.box({ gap: 6, widthMode: 'fill' },
        a.text('Ofertas', { tag: 'h2', fontFamily: HEAD, fontSize: 28, mobileFontSize: 20, fontWeight: '700', textColor: '#FFFFFF' }),
        a.text('Los descuentos vigentes de tu catálogo, en una sola página.', { fontSize: 14, mobileFontSize: 13, textColor: '#FBE9E3' })),
      light(a, 'Ver ofertas', OFFERS, { textColor: '#C93F22' })))))

export const categoryTiles = (a, { title = 'Compra por categoría', items = CATEGORIES } = {}) => a.named('Categorías visuales', a.box(
  { ...band({ paddingTop: 40, paddingBottom: 56 }) },
  headRow(a, title, ['Todas las categorías', '/categorias']),
  // Phones: a sideways rail of tiles instead of a tall grid.
  a.box({ layout: 'grid', columns: 8, tabletLayout: 'grid', tabletColumns: 4, mobileLayout: 'row', mobileWrap: 'nowrap', mobileOverflow: 'auto', gap: 16, mobileGap: 10, align: 'start' },
    ...items.map((c, i) => a.box({ gap: 10, position: 'relative', mobileWidthMode: 'fixed', mobileWidth: 116, minWidth: 0, ...reveal(i * 50, 'fade-in') },
      a.box({ gap: 0, overflow: 'hidden', cornerRadius: R.lg, backgroundColor: C.surface }, a.image(img(`cat-${c.slug}`), `Categoría ${c.name}`, { aspectRatio: '1', ...zoom })),
      a.text(c.name, { fontSize: 14, fontWeight: '600', textAlign: 'center', textColor: C.fg }),
      cover(a, `Ver ${c.name}`, catHref(c.slug), '1'))))))

/** Dynamic product collection; `card` picks one of the card designs. Offers pages set `onSale` (the block field «Solo productos en oferta»). */
export const productCollection = (a, { kick, title, text, link = ['Ver todo', '/catalogo'], card = compactCard, limit = 10, columns = 5, tabletColumns = 3, mobileColumns = 2, filters = false, categoryFilter = true, categorySlug = '', sort = '', onSale = false, background = C.bg, paddingTop = 56, emptyTitle = 'Aún no hay productos aquí', name = 'Colección de productos' } = {}) => a.named(name, a.box(
  { ...band({ paddingTop, paddingBottom: 64, mobilePaddingTop: Math.round(paddingTop * 0.4) }), backgroundColor: background },
  title && headRow(a, title, link, { kick, text }),
  a.slots('ProductCollectionBlock', { limit, columns, tabletColumns, mobileColumns, gap: 18, pagination: filters, showSearch: filters, showSort: filters, showCategoryFilter: filters && categoryFilter, showStockFilter: filters, showBrandFilter: filters, categorySlug, brand: '', sort, onSale, detailHref: '/producto' },
    { card: [card(a)], empty: [a.box({ paddingTop: 40, paddingBottom: 40, align: 'center', gap: 12 }, h3(a, emptyTitle, { textAlign: 'center' }), small(a, 'Prueba otra búsqueda o explora todo el catálogo.', { textAlign: 'center' }), primary(a, 'Ver el catálogo', '/catalogo'))] })))

export const promoBanner = (a, { kick = 'Temporada', title = 'Cocina que se disfruta', text = 'Tazas, hervidores y tablas para el día a día.', href = catHref('cocina'), label = 'Ver cocina', image = 'promo-wide' } = {}) => a.named('Banner asimétrico', a.box(
  { ...band({ paddingTop: 24, paddingBottom: 56 }) },
  a.box({ position: 'relative', overflow: 'hidden', cornerRadius: R.lg, backgroundColor: C.bg, layout: 'row', tabletLayout: 'row', mobileLayout: 'column', gap: 0, align: 'stretch', borderWidth: 1, borderColor: C.line },
    a.box({ widthMode: 'percent', widthPercent: 64, mobileWidthMode: 'fill', gap: 0, overflow: 'hidden' }, a.image(img(image), title, { aspectRatio: '1.777778', mobileAspectRatio: '1.777778', _parallax: { speed: 0.05 } })),
    a.box({ widthMode: 'fill', justify: 'center', gap: 14, ...pad(40, 36, { tablet: 28, mobile: 22, tabletX: 24, mobileX: 18 }), ...reveal(120) },
      kicker(a, kick), h2(a, title), body(a, text), primary(a, label, href)))))

export const duoPromo = (a) => a.named('Promociones dobles', a.box(
  { ...band({ paddingTop: 24, paddingBottom: 56 }) },
  a.box({ layout: 'grid', columns: 5, tabletLayout: 'grid', tabletColumns: 2, mobileLayout: 'column', gap: 16, mobileGap: 12 },
    ...[{ span: 3, bg: C.deep, dark: true, image: 'promo-sport', alt: 'Botella térmica, mancuernas y tapete de yoga', kick: 'Deportes', title: 'Entrena a tu ritmo', href: catHref('deportes') }, { span: 2, bg: C.sage, image: 'promo-beauty', alt: 'Perfume, sérum y crema facial', kick: 'Belleza', title: 'Tu rutina, completa', href: catHref('belleza') }]
      .map((p, i) => a.box({ gridColumnSpan: p.span, tabletGridColumnSpan: 1, position: 'relative', overflow: 'hidden', backgroundColor: p.bg, cornerRadius: R.lg, layout: 'row', mobileLayout: 'row', align: 'center', gap: 0, ...lift, ...reveal(i * 100) },
        a.box({ widthMode: 'percent', widthPercent: 50, gap: 10, ...pad(28, 26, { tablet: 22, mobile: 18, tabletX: 20, mobileX: 16 }) },
          kicker(a, p.kick, { textColor: p.dark ? C.butter : C.green }), h3(a, p.title, { fontSize: 26, mobileFontSize: 19, textColor: p.dark ? '#FFFFFF' : C.fg }),
          arrowLink(a, 'Comprar', p.href, { textColor: p.dark ? '#FFFFFF' : C.green })),
        linkedImage(a, img(p.image), p.alt, '1', p.href, `${p.kick}: comprar`, { box: { widthMode: 'fill' }, image: zoom }))))))

export const editorial = (a, { kick = 'Guía de regalos', title = 'Ideas para regalar, de todas las categorías', text = 'Una selección para cualquier ocasión: accesorios, aromas y detalles que se usan todos los días.', image = 'editorial-gift', alt = 'Cartera, lentes de sol, perfume y vela sobre tela doblada', cta = ['Ver la selección', '/catalogo'], flip = false, phone = true } = {}) => a.named('Imagen y texto', a.box(
  { ...band(), ...(!phone && { mobileVisibility: 'collapsed' }), layout: 'row', tabletLayout: 'row', mobileLayout: 'column', gap: 56, tabletGap: 28, mobileGap: 20, align: 'center' },
  a.box({ widthMode: 'percent', widthPercent: 55, tabletWidthPercent: 50, mobileWidthMode: 'fill', gap: 0, overflow: 'hidden', cornerRadius: R.lg, order: flip ? 2 : 0, mobileOrder: 0 }, a.image(img(image), alt, { aspectRatio: '1.333333', mobileAspectRatio: '1.777778', ...zoom, ...reveal(0, 'fade-in') })),
  a.box({ widthMode: 'fill', gap: 16, ...reveal(120) }, kicker(a, kick), h2(a, title), body(a, text), cta && primary(a, cta[0], cta[1]))))

export const newsletter = (a) => a.named('Newsletter', a.box(
  { ...band({ paddingTop: 24, paddingBottom: 64 }) },
  a.box({ backgroundColor: C.butter, cornerRadius: R.lg, overflow: 'hidden', layout: 'row', tabletLayout: 'row', mobileLayout: 'column', gap: 0, align: 'stretch' },
    a.box({ widthMode: 'percent', widthPercent: 58, mobileWidthMode: 'fill', justify: 'center', gap: 14, ...pad(44, 44, { tablet: 32, mobile: 24, tabletX: 28, mobileX: 18 }), ...reveal() },
      kicker(a, 'Boletín', { textColor: C.green }), h2(a, 'Novedades y ofertas en tu correo'),
      body(a, 'Déjanos tu correo y la tienda te escribirá con productos nuevos y promociones vigentes.', { textColor: C.fg, maxWidth: 440 }),
      a.node('ContactFormBlock', { formId: '@newsletter', buttonLabel: 'Suscribirme', successMessage: 'Recibimos tu correo. Gracias por tu interés.' }),
      small(a, 'Tu correo llega a la tienda, que lo usa para contactarte. Consulta el aviso de privacidad.', { fontSize: 12, textColor: C.fg })),
    a.box({ widthMode: 'fill', gap: 0, overflow: 'hidden', mobileVisibility: 'collapsed' }, a.image(img('newsletter'), 'Juguete de aros apilables y bloques de madera', { aspectRatio: '1' })))))

// ---- Interior pages ---------------------------------------------------------------------------------------------------
export const pageHeader = (a, { kick, title, text, titleTag = 'h1', background = C.bg }) => a.named('Encabezado de página', a.box(
  { ...band({ paddingTop: 40, paddingBottom: 12, mobilePaddingTop: 20, mobilePaddingBottom: 4 }), backgroundColor: background, gap: 10, ...reveal() },
  kick && kicker(a, kick), display(a, title, { fontSize: 44, tabletFontSize: 36, mobileFontSize: 28, maxWidth: 860, tag: titleTag }),
  text && body(a, text, { maxWidth: 640 })))

export const categoryHero = (a, c) => a.named('Encabezado de categoría', a.box(
  { ...band({ paddingTop: 28, paddingBottom: 8, mobilePaddingTop: 14 }) },
  a.box({ backgroundColor: C.sage, cornerRadius: R.lg, overflow: 'hidden', layout: 'row', mobileLayout: 'row', gap: 0, align: 'center' },
    a.box({ widthMode: 'fill', gap: 10, mobileGap: 6, ...pad(36, 36, { tablet: 28, mobile: 18, tabletX: 28, mobileX: 16 }), ...reveal() },
      a.link('Categorías', '/categorias', { fontSize: 13, textColor: C.green, textDecoration: 'none', widthMode: 'auto' }),
      display(a, c.name, { fontSize: 46, tabletFontSize: 38, mobileFontSize: 26 }), body(a, c.line, { textColor: C.fg, mobileVisibility: 'collapsed' })),
    a.box({ widthMode: 'percent', widthPercent: 34, mobileWidthPercent: 38, gap: 0 }, a.image(img(`cat-${c.slug}`), `Categoría ${c.name}`, { aspectRatio: '1' })))))

export const categoryIndex = (a) => a.named('Índice de categorías', a.box(
  { ...band({ paddingTop: 24 }) },
  a.box({ layout: 'grid', columns: 4, tabletLayout: 'grid', tabletColumns: 2, mobileLayout: 'grid', mobileColumns: 2, gap: 18, mobileGap: 10 },
    ...CATEGORIES.map((c, i) => a.box({ position: 'relative', gap: 0, backgroundColor: C.card, cornerRadius: R.lg, overflow: 'hidden', borderWidth: 1, borderColor: C.line, ...lift, ...reveal(i * 50, 'fade-in') },
      linkedImage(a, img(`cat-${c.slug}`), `Categoría ${c.name}`, '1.333333', catHref(c.slug), `Ver ${c.name}`, { box: { backgroundColor: C.surface }, image: zoom }),
      a.box({ gap: 4, ...pad(16, 16, { tablet: 14, mobile: 12, tabletX: 14, mobileX: 12 }) }, h3(a, c.name, { mobileFontSize: 15 }), small(a, c.line, { mobileVisibility: 'collapsed' }), arrowLink(a, 'Ver productos', catHref(c.slug), { fontSize: 13 })))))))

export const storyBlock = (a) => a.named('Historia de la tienda', a.box(
  { ...band(), layout: 'row', tabletLayout: 'column', gap: 56, tabletGap: 28, align: 'center' },
  a.box({ widthMode: 'percent', widthPercent: 50, tabletWidthMode: 'fill', gap: 0, overflow: 'hidden', cornerRadius: R.lg }, a.image(img('about-store'), 'Cajas de envío abiertas con taza, vela y gorro tejido', { aspectRatio: '1.333333', ...reveal(0, 'fade-in') })),
  a.box({ widthMode: 'fill', gap: 16, ...reveal(120) },
    kicker(a, 'Nuestra historia'), h2(a, 'Una tienda para lo de todos los días'),
    body(a, '{{brand}} reúne productos de varias categorías en un solo lugar. Cuenta aquí cómo empezó tu negocio, qué te distingue y cómo eliges lo que vendes.'),
    a.box({ layout: 'grid', columns: 3, mobileLayout: 'grid', mobileColumns: 1, gap: 16, paddingTop: 8 },
      ...[['Selección', 'Texto de ejemplo: cómo eliges tus productos.'], ['Servicio', 'Texto de ejemplo: cómo atiendes a tus clientes.'], ['Entrega', 'Texto de ejemplo: cómo preparas y envías.']]
        .map(([t, d]) => a.box({ gap: 4, borderColor: C.line, borderWidth: 0, paddingTop: 12 }, a.divider({ color: C.coral, thickness: 2 }), a.text(t, { fontSize: 16, fontWeight: '600', textColor: C.fg }), small(a, d)))))))

export const faq = (a, { title = 'Preguntas frecuentes', items }) => a.named('Preguntas frecuentes', a.box(
  { ...band(), layout: 'row', tabletLayout: 'column', gap: 56, tabletGap: 24, align: 'start' },
  a.box({ widthMode: 'percent', widthPercent: 34, tabletWidthMode: 'fill', gap: 12, ...reveal() }, kicker(a, 'Ayuda'), h2(a, title), body(a, '¿No encuentras tu respuesta? Escríbenos y te ayudamos.'), arrowLink(a, 'Contactar', '/contacto')),
  a.box({ widthMode: 'fill', gap: 0 },
    a.node('AccordionBlock', { multiple: false, initialOpen: 'none', icon: 'plus', iconPosition: 'right', gap: 10, itemPadding: 20, itemRadius: R.md, questionFontSize: 17, questionBackground: '#FFFFFF', activeBackground: '#FFFFFF', answerBackground: '#FFFFFF', iconColor: '#14432F', borderColor: C.line, borderWidth: 1 },
      items.map(([q, answer]) => a.node('AccordionItemBlock', { title: q, initiallyOpen: false, borderColor: C.line, borderWidth: 1 }, [body(a, answer, { fontSize: 15 })]))))))

export const contactBlock = (a) => a.named('Contacto', a.box(
  { ...band({ paddingTop: 24 }), layout: 'row', tabletLayout: 'column', gap: 48, tabletGap: 28, align: 'start' },
  a.box({ widthMode: 'percent', widthPercent: 38, tabletWidthMode: 'fill', gap: 22, ...reveal() },
    ...[['map-pin', 'Tienda', 'Calle de ejemplo 123, Colonia Centro\nCiudad, Estado · CP 00000'], ['clock', 'Horario', 'Lunes a sábado, 9:00 a 20:00'], ['mail', 'Escríbenos', 'hola@tu-dominio.com\n+52 00 0000 0000']]
      .map(([icon, label, value]) => a.box({ layout: 'row', mobileLayout: 'row', gap: 14, align: 'start' },
        a.icon(icon, { size: 20, strokeWidth: 1.75, textColor: C.green, widthMode: 'auto', backgroundColor: C.sage, cornerRadius: R.md, paddingTop: 10, paddingBottom: 10, paddingLeft: 10, paddingRight: 10 }),
        a.box({ gap: 2 }, a.text(label, { fontSize: 14, fontWeight: '600', textColor: C.fg }), body(a, value, { whiteSpace: 'pre-wrap', fontSize: 15 })))),
    small(a, 'Dirección, horario y datos de contacto de ejemplo: reemplázalos por los de tu negocio.', { fontStyle: 'italic' })),
  a.box({ widthMode: 'fill', gap: 16, backgroundColor: C.card, cornerRadius: R.lg, borderWidth: 1, borderColor: C.line, ...pad(36, 36, { tablet: 28, mobile: 20, tabletX: 28, mobileX: 16 }), ...reveal(120) },
    h3(a, 'Envíanos un mensaje'), small(a, 'Para dudas sobre productos, pedidos o ventas a empresas.'),
    a.node('ContactFormBlock', { formId: '@contact', buttonLabel: 'Enviar mensaje', successMessage: 'Recibimos tu mensaje. La tienda te responderá por correo.' }))))

export const legalBody = (a, { sections }) => a.named('Contenido legal provisional', a.box(
  { ...band({ paddingTop: 24 }), gap: 32, contentMaxWidth: 820, containerPreset: 'custom' },
  a.box({ gap: 6, backgroundColor: C.butter, cornerRadius: R.md, paddingTop: 16, paddingBottom: 16, paddingLeft: 20, paddingRight: 20 },
    a.text('Texto provisional', { fontSize: 12, fontWeight: '700', letterSpacing: 1.2, textTransform: 'uppercase', textColor: '#6B4E12' }),
    small(a, 'Este contenido es un borrador de ejemplo y no constituye asesoría legal. Revísalo con un profesional y reemplázalo por las condiciones reales de tu negocio antes de publicar.', { textColor: C.fg })),
  ...sections.map(([title, text]) => a.box({ gap: 8 }, h3(a, title, { fontSize: 22 }), body(a, text, { whiteSpace: 'pre-wrap' })))))
