// Aurum section library. Each function composes Atlas primitives (and, where the flow needs real data, the official
// commerce/blog blocks) and returns the root id of one selectable, renameable section. The same functions build the
// pages and the "Aurum · ..." saved designs installed with the template, so the library and the pages never drift.
import { C, SERIF, img, band, pad, reveal, zoomHover, eyebrow, display, h2, h3, body, small, primary, ghost, ghostLight, textLink } from './kit.js'

export const NAV = [['Catálogo', '/catalogo'], ['Colecciones', '/colecciones'], ['Nosotros', '/nosotros'], ['Diario', '/blog'], ['Contacto', '/contacto']]
export const COLLECTIONS = [
  { slug: 'anillos', name: 'Anillos', line: 'Solitarios, alianzas y anillos para apilar.', image: 'col-anillos' },
  { slug: 'collares', name: 'Collares', line: 'Cadenas finas, dijes y perlas cultivadas.', image: 'col-collares' },
  { slug: 'aretes', name: 'Aretes', line: 'Arracadas, botones y perlas para cada día.', image: 'col-aretes' },
  { slug: 'pulseras', name: 'Pulseras', line: 'Esclavas y brazaletes de oro macizo.', image: 'col-pulseras' },
]

// ---- Navigation ------------------------------------------------------------------------------------------------------
export const announcement = (a, message = 'Anuncio de ejemplo · Edita este mensaje con tu promoción, envío o aviso') => a.named('Barra de anuncios', a.box(
  { fullBleed: true, containerPreset: 'full', backgroundColor: C.black, align: 'center', paddingTop: 11, paddingBottom: 11, paddingLeft: 20, paddingRight: 20 },
  a.text(message, { fontSize: 11, letterSpacing: 2.2, textTransform: 'uppercase', textAlign: 'center', textColor: C.champagneLight, mobileFontSize: 10, mobileLetterSpacing: 1.2 })))

// The native navbar: a real <nav> landmark, the site's brand and logo from the creation wizard, and a collapsing menu on phones.
export const header = (a) => a.named('Navegación principal', a.node('NavbarBlock', {
  variant: 'light', brand: 'AURUM', showBrandName: true, brandHref: '/', logoSrc: '', logoAlt: '', logoHeight: '40', tagline: '', brandDirection: 'row', brandGap: 10,
  links: [...NAV, ['Cuenta', '/cuenta']].map(([label, href]) => `${label} | ${href}`).join('\n'),
  ctaLabel: 'Carrito', ctaHref: '/carrito', ctaVariant: 'outline', height: '80', maxWidth: '1440px', paddingX: '40px', sticky: true,
  submenuTrigger: 'hover', submenuAlignment: 'start', menuAnimation: 'fade',
  // Seven links, the brand and the cart do not fit a tablet with every brand font: below 1024px the menu collapses.
  mobileBreakpoint: '1024px', mobileCollapse: 'responsive', mobileMenuStyle: 'dropdown',
}))

// ---- Heroes ----------------------------------------------------------------------------------------------------------
export const heroEditorial = (a) => a.named('Hero editorial', a.box(
  { ...band({ paddingTop: 72, paddingBottom: 140, tabletPaddingTop: 48, tabletPaddingBottom: 96, mobilePaddingTop: 32, mobilePaddingBottom: 72 }), layout: 'row', tabletLayout: 'column', align: 'end', gap: 72, tabletGap: 48, backgroundColor: C.ivory },
  a.box({ widthMode: 'percent', widthPercent: 40, tabletWidthMode: 'fill', gap: 28, paddingBottom: 40, tabletPaddingBottom: 0, ...reveal(100) },
    eyebrow(a, 'Alta joyería · Colección Umbral'),
    display(a, 'La luz, hecha a mano.'),
    body(a, 'Piezas hechas a mano y piedras escogidas una a una, terminadas en nuestro taller para acompañar los momentos que importan.', { maxWidth: 460, fontSize: 18 }),
    a.box({ layout: 'row', mobileLayout: 'column', wrap: 'wrap', gap: 28, mobileGap: 20, align: 'center', mobileAlign: 'start', paddingTop: 8 },
      primary(a, 'Explorar la colección', '/catalogo'), textLink(a, 'Nuestra historia', '/nosotros'))),
  a.box({ widthMode: 'percent', widthPercent: 60, tabletWidthMode: 'fill', position: 'relative', gap: 0 },
    a.image(img('hero-solitaire'), 'Anillo solitario de oro sobre un pedestal de piedra oscura, con luz de ventana en arco', { aspectRatio: '1.333333', mobileAspectRatio: '1', _kenburns: { zoom: 1.06, direction: 'in', pan: 'center', duration: 18000, easing: 'ease-out' }, _animation: { preset: 'fade-in', duration: 1400, delay: 0, easing: 'ease-out', once: true } }),
    a.image(img('detail-gema'), 'Detalle de la piedra central montada en cuatro garras', { position: 'absolute', anchorX: 'left', anchorY: 'bottom', offsetX: -72, offsetY: -64, widthMode: 'fixed', width: 230, aspectRatio: '0.75', borderWidth: 10, borderColor: C.ivory, layer: 2, tabletVisibility: 'collapsed', ...reveal(500, 'slide-fade-right') }))))

export const heroSplit = (a, { kicker, title, text, image, alt, cta, dark = false }) => a.named('Hero dividido', a.box(
  { fullBleed: true, containerPreset: 'full', layout: 'row', tabletLayout: 'column', gap: 0, backgroundColor: dark ? C.black : C.sand, align: 'stretch' },
  a.box({ widthMode: 'percent', widthPercent: 50, tabletWidthMode: 'fill', justify: 'center', gap: 26, ...pad(120, 80, { tabletX: 32 }), ...reveal(150) },
    eyebrow(a, kicker),
    display(a, title, { fontSize: 80, tabletFontSize: 60, mobileFontSize: 42, ...(dark && { textColor: C.ivory }) }),
    body(a, text, { maxWidth: 480, ...(dark && { textColor: C.mutedOnDark }) }),
    cta && (dark ? ghostLight : ghost)(a, cta[0], cta[1])),
  a.box({ widthMode: 'percent', widthPercent: 50, tabletWidthMode: 'fill', gap: 0, overflow: 'hidden' },
    a.image(img(image), alt, { aspectRatio: '1', mobileAspectRatio: '1.333333', _parallax: { speed: 0.08 } }))))

// titleTag: 'h2' when the page's own block already renders the h1 (the account portal does).
export const pageHeader = (a, { kicker, title, text, align = 'left', titleTag = 'h1' }) => a.named('Encabezado de página', a.box(
  { ...band({ paddingTop: 96, paddingBottom: 56, mobilePaddingTop: 48, mobilePaddingBottom: 32 }), gap: 20, align: align === 'center' ? 'center' : 'start', ...reveal() },
  eyebrow(a, kicker, { textAlign: align }), display(a, title, { fontSize: 76, tabletFontSize: 58, mobileFontSize: 42, textAlign: align, maxWidth: 900, tag: titleTag }),
  text && body(a, text, { maxWidth: 620, textAlign: align })))

// ---- Collections and products ------------------------------------------------------------------------------------------
export const collectionsFeatured = (a, { title = 'Las colecciones', text = 'Cuatro familias de piezas, una misma manera de trabajar el metal.', items = COLLECTIONS } = {}) => a.named('Colecciones destacadas', a.box(
  { ...band(), backgroundColor: C.sand, gap: 56 },
  a.box({ layout: 'row', tabletLayout: 'column', align: 'end', justify: 'space-between', gap: 24, ...reveal() },
    a.box({ gap: 16, widthMode: 'percent', widthPercent: 55, tabletWidthMode: 'fill' }, eyebrow(a, 'Colecciones'), h2(a, title)),
    a.box({ gap: 18, widthMode: 'percent', widthPercent: 35, tabletWidthMode: 'fill' }, body(a, text), textLink(a, 'Ver todas', '/colecciones'))),
  a.box({ layout: 'grid', columns: 4, tabletLayout: 'grid', tabletColumns: 2, mobileLayout: 'grid', mobileColumns: 2, gap: 28, mobileGap: 20, align: 'start' },
    ...items.map((c, i) => a.box({ gap: 14, marginTop: i % 2 ? 72 : 0, tabletMarginTop: i % 2 ? 48 : 0, mobileMarginTop: i % 2 ? 32 : 0, ...reveal(i * 120) },
      a.box({ gap: 0, overflow: 'hidden', position: 'relative' },
        a.image(img(c.image), `Colección ${c.name}`, { aspectRatio: '0.75', ...zoomHover }),
        a.link(`Ver ${c.name.toLowerCase()}`, `/${c.slug}`, { position: 'absolute', anchorX: 'left', anchorY: 'top', offsetX: 0, offsetY: 0, widthMode: 'fill', aspectRatio: '0.75', textColor: '#00000000', fontSize: 1, layer: 2 })),
      a.text(`0${i + 1}`, { fontSize: 12, letterSpacing: 2, textColor: C.champagne }),
      h3(a, c.name),
      small(a, c.line),
      textLink(a, 'Descubrir', `/${c.slug}`))))))

/** Product card bound to the catalog: every value comes from the record; the photo is a stretched link to the piece. */
export const productCard = (a) => a.box({ gap: 14 },
  a.box({ gap: 0, position: 'relative', overflow: 'hidden', backgroundColor: C.sand },
    a.image('', 'Fotografía de la pieza', { aspectRatio: '0.75', _bind: { field: 'image' }, ...zoomHover }),
    a.link('Ver pieza', '#', { position: 'absolute', anchorX: 'left', anchorY: 'top', offsetX: 0, offsetY: 0, widthMode: 'fill', aspectRatio: '0.75', textColor: '#00000000', fontSize: 1, layer: 2, _bind: { field: 'detailLink' } }),
    a.text('-0 %', { widthMode: 'auto', position: 'absolute', anchorX: 'left', anchorY: 'top', offsetX: 14, offsetY: 14, fontSize: 11, fontWeight: '600', letterSpacing: 1.6, textColor: C.ivory, backgroundColor: C.black, paddingTop: 5, paddingBottom: 5, paddingLeft: 10, paddingRight: 10, layer: 3, _bind: { field: 'discount' }, _showIf: { flag: 'onSale' } })),
  a.box({ gap: 6 },
    a.text('Colección', { fontSize: 11, letterSpacing: 2.2, textTransform: 'uppercase', textColor: C.champagne, _bind: { field: 'category' } }),
    a.text('Nombre de la pieza', { tag: 'h3', fontFamily: SERIF, fontSize: 24, mobileFontSize: 19, fontWeight: '500', lineHeight: 1.15, _bind: { field: 'title', link: true } }),
    a.box({ layout: 'row', mobileLayout: 'row', gap: 10, align: 'center', wrap: 'wrap' },
      a.text('$0.00', { widthMode: 'auto', fontSize: 15, fontWeight: '500', letterSpacing: 0.4, _bind: { field: 'price' } }),
      a.text('$0.00', { widthMode: 'auto', fontSize: 13, textColor: C.muted, textDecoration: 'line-through', _bind: { field: 'compareAtPrice' } })),
    // Pieces with options keep their stock per option (the list reports 0 for the piece): they show their options instead.
    a.box({ gap: 0, _showIf: { flag: 'hasVariants', equals: false } },
      a.text('Agotado', { fontSize: 12, letterSpacing: 1.6, textTransform: 'uppercase', textColor: '#8A3B2E', _showIf: { flag: 'outOfStock' } })),
    a.text('Opciones', { fontSize: 12, textColor: C.muted, _bind: { field: 'variants' }, _showIf: { flag: 'hasVariants' } })),
  a.box({ layout: 'row', mobileLayout: 'column', gap: 18, mobileGap: 12, align: 'center', mobileAlign: 'start' },
    a.button('Agregar', '#', { buttonVariant: 'outline', borderWidth: 1, borderColor: C.ink, textColor: C.ink, cornerRadius: 0, fontSize: 11, fontWeight: '600', letterSpacing: 2, textTransform: 'uppercase', paddingTop: 12, paddingBottom: 12, paddingLeft: 18, paddingRight: 18, widthMode: 'auto', _bind: { field: 'addToCart' }, _hover: { scale: '', shadow: '', brightness: 100, duration: 250, easing: 'ease', backgroundColor: '#1C1814', textColor: '#F6F1E8', focus: true } }),
    textLink(a, 'Ver pieza', '#', { fontSize: 11, whiteSpace: 'nowrap', mobileVisibility: 'collapsed', _bind: { field: 'detailLink' } })))

const emptyNote = (a, text) => a.box({ paddingTop: 48, paddingBottom: 48, align: 'center', gap: 16 }, h3(a, 'Pronto habrá piezas aquí'), small(a, text, { textAlign: 'center' }), textLink(a, 'Ver todo el catálogo', '/catalogo'))

export const productCollection = (a, { kicker = 'Selección', title = 'Piezas de la casa', text, limit = 8, columns = 4, tabletColumns = 2, mobileColumns = 2, filters = false, categorySlug = '', sort = '', cta = true, background = C.ivory } = {}) => a.named('Colección dinámica de productos', a.box(
  { ...band({ paddingTop: filters ? 24 : 120 }), backgroundColor: background, gap: 48 },
  title && a.box({ layout: 'row', tabletLayout: 'column', align: 'end', justify: 'space-between', gap: 20, ...reveal() },
    a.box({ gap: 16 }, eyebrow(a, kicker), h2(a, title), text && body(a, text, { maxWidth: 560 })),
    cta && textLink(a, 'Ver el catálogo', '/catalogo')),
  a.slots('ProductCollectionBlock', { limit, columns, tabletColumns, mobileColumns, gap: 28, pagination: filters, showSearch: filters, showSort: filters, showCategoryFilter: filters, showStockFilter: filters, showBrandFilter: false, categorySlug, brand: '', sort, detailHref: '/producto' },
    { card: [productCard(a)], empty: [emptyNote(a, 'Publica productos del catálogo en este sitio para verlos en esta colección.')] })))

export const launches = (a) => a.named('Lanzamientos', a.box(
  { fullBleed: true, containerPreset: 'full', backgroundColor: C.black, gap: 0, layout: 'row', tabletLayout: 'column', align: 'stretch' },
  a.box({ widthMode: 'percent', widthPercent: 58, tabletWidthMode: 'fill', gap: 0, overflow: 'hidden' },
    a.image(img('banda-noche'), 'Cuatro anillos en fila sobre piedra oscura: solitario, pavé, champaña y alianza martillada', { aspectRatio: '1.777778', mobileAspectRatio: '1.333333', _kenburns: { zoom: 1.05, direction: 'in', pan: 'left', duration: 20000, easing: 'ease-out' } })),
  a.box({ widthMode: 'percent', widthPercent: 42, tabletWidthMode: 'fill', justify: 'center', gap: 24, ...pad(96, 72, { tabletX: 32 }), ...reveal(200) },
    eyebrow(a, 'Lanzamiento · Invierno'),
    h2(a, 'Noche de oro', { textColor: C.ivory, fontSize: 64 }),
    body(a, 'Cuatro anillos pensados para combinarse: un solitario clásico, un pavé fino, una piedra champaña y una alianza de textura martillada.', { textColor: C.mutedOnDark, maxWidth: 440 }),
    a.box({ layout: 'row', wrap: 'wrap', gap: 24, align: 'center' }, ghostLight(a, 'Ver la serie', '/anillos'), small(a, 'Disponibilidad por pieza en el catálogo.', { widthMode: 'auto', textColor: C.mutedOnDark })))))

// ---- Brand -------------------------------------------------------------------------------------------------------------
export const brandStory = (a, { cta = true } = {}) => a.named('Historia de marca', a.box(
  { ...band(), layout: 'row', tabletLayout: 'column', gap: 96, tabletGap: 48, align: 'center' },
  a.box({ widthMode: 'percent', widthPercent: 46, tabletWidthMode: 'fill', position: 'relative', gap: 0 },
    a.image(img('historia'), 'Brazalete de oro sobre un pedestal alto, iluminado por una ventana en arco', { aspectRatio: '0.75', clipShape: 'arch', tabletClipShape: 'none', ...reveal(0, 'fade-in') }),
    a.text('Desde el taller', { position: 'absolute', anchorX: 'right', anchorY: 'bottom', offsetX: -36, offsetY: 48, widthMode: 'auto', rotation: -90, fontSize: 11, letterSpacing: 4, textTransform: 'uppercase', textColor: C.champagne, tabletVisibility: 'collapsed' })),
  a.box({ widthMode: 'percent', widthPercent: 54, tabletWidthMode: 'fill', gap: 28, ...reveal(150) },
    eyebrow(a, 'Nuestra historia'),
    h2(a, 'Joyas que se heredan, no que se reemplazan.'),
    body(a, '{{brand}} nació en un pequeño taller. Cuenta aquí tu historia: cómo empezó, qué te mueve y cómo trabajas cada pieza.'),
    a.text('«Cada pieza guarda el tiempo de quien la hizo y de quien la lleva.»', { fontFamily: SERIF, fontStyle: 'italic', fontSize: 28, mobileFontSize: 23, lineHeight: 1.35, textColor: C.ink, borderColor: C.champagne, paddingLeft: 24, maxWidth: 520 }),
    cta && textLink(a, 'Conocer el taller', '/nosotros'))))

export const craftProcess = (a) => a.named('Proceso artesanal', a.box(
  { ...band(), backgroundColor: C.sand, gap: 64 },
  a.box({ gap: 16, align: 'center', ...reveal() }, eyebrow(a, 'El oficio', { textAlign: 'center' }), h2(a, 'Cuatro manos, cuatro tiempos', { textAlign: 'center', maxWidth: 760 })),
  a.box({ layout: 'grid', columns: 4, tabletLayout: 'grid', tabletColumns: 2, mobileLayout: 'column', gap: 40 },
    ...[['Dibujo', 'Cada pieza empieza en papel, a escala real, hasta encontrar su proporción.'], ['Cera y fundición', 'Tallamos el modelo en cera y lo fundimos en el metal elegido.'], ['Engaste', 'Las piedras se asientan una a una, con garras ajustadas a su talla.'], ['Pulido', 'El último brillo se da a mano y se revisa con lupa antes de empacar.']]
      .map(([title, text], i) => a.box({ gap: 16, borderColor: C.stone, borderWidth: 0, paddingTop: 28, ...reveal(i * 120) },
        a.divider({ color: C.champagne, thickness: 1 }),
        a.text(`0${i + 1}`, { fontFamily: SERIF, fontSize: 44, fontWeight: '400', textColor: C.champagne, lineHeight: 1 }),
        h3(a, title, { fontSize: 26 }), small(a, text, { fontSize: 15 })))),
  a.box({ gap: 0, overflow: 'hidden' }, a.image(img('taller'), 'Mandril de anillos, ceras de modelado y alianzas sin terminar sobre la mesa del taller', { aspectRatio: '2.333333', mobileAspectRatio: '1.333333', _parallax: { speed: 0.06 } }))))

export const imageText = (a, { kicker, title, text, image, alt, cta, flip = false, background = C.ivory }) => a.named('Imagen y texto', a.box(
  { ...band(), backgroundColor: background, layout: 'row', tabletLayout: 'column', gap: 88, tabletGap: 40, align: 'center' },
  a.box({ widthMode: 'percent', widthPercent: 50, tabletWidthMode: 'fill', gap: 0, order: flip ? 2 : 0, tabletOrder: 0, overflow: 'hidden' }, a.image(img(image), alt, { aspectRatio: '1.333333', ...zoomHover, ...reveal(0, 'fade-in') })),
  a.box({ widthMode: 'percent', widthPercent: 50, tabletWidthMode: 'fill', gap: 24, ...reveal(150) },
    eyebrow(a, kicker), h2(a, title, { fontSize: 52 }), body(a, text), cta && textLink(a, cta[0], cta[1]))))

export const editorialGallery = (a) => a.named('Galería editorial', a.box(
  { ...band(), gap: 48 },
  a.box({ gap: 16, ...reveal() }, eyebrow(a, 'Materia'), h2(a, 'Oro, piedra y luz', { maxWidth: 640 })),
  a.box({ layout: 'grid', columns: 3, tabletLayout: 'grid', tabletColumns: 2, mobileLayout: 'grid', mobileColumns: 2, gap: 24, mobileGap: 12, align: 'start' },
    a.box({ gap: 12, gridRowSpan: 2, tabletGridColumnSpan: 2, mobileGridColumnSpan: 2, ...reveal(0, 'fade-in') }, a.image(img('hero-necklace'), 'Collar de cadena fina con dije champaña sobre piedra oscura', { aspectRatio: '0.75', ...zoomHover }), small(a, 'Dije champaña, cadena forzatina de 45 cm.')),
    a.box({ gap: 12, ...reveal(120, 'fade-in') }, a.image(img('detail-oro'), 'Eslabones de oro en primer plano', { aspectRatio: '1', ...zoomHover }), small(a, 'Eslabón soldado uno a uno.')),
    a.box({ gap: 12, ...reveal(240, 'fade-in') }, a.image(img('seda'), 'Aretes de botón en un plato de cerámica sobre seda', { aspectRatio: '1', ...zoomHover }), small(a, 'Botones de piedra champaña.')),
    a.box({ gap: 12, gridColumnSpan: 2, tabletGridColumnSpan: 2, mobileGridColumnSpan: 2, ...reveal(360, 'fade-in') }, a.image(img('diario-aros'), 'Cuatro alianzas en oro amarillo, rosa y blanco', { aspectRatio: '2.333333', mobileAspectRatio: '1.333333', ...zoomHover }), small(a, 'Alianzas en tres tonos de oro.')))))

export const benefits = (a) => a.named('Beneficios comerciales', a.box(
  { ...band({ paddingTop: 72, paddingBottom: 72 }), borderColor: C.line, gap: 0 },
  a.box({ layout: 'grid', columns: 4, tabletLayout: 'grid', tabletColumns: 2, mobileLayout: 'grid', mobileColumns: 1, gap: 24 },
    ...[['shield', 'Garantía', 'Texto de ejemplo: describe aquí tu garantía.'], ['truck', 'Envíos', 'Texto de ejemplo: describe aquí tus envíos.'], ['gift', 'Empaque', 'Texto de ejemplo: describe aquí tu empaque.'], ['package', 'Cambios y devoluciones', 'Texto de ejemplo: describe aquí tu política.']]
      .map(([icon, title, text], i) => a.box({ layout: 'row', mobileLayout: 'row', gap: 16, align: 'start', ...reveal(i * 100, 'fade-in') },
        a.icon(icon, { size: 22, strokeWidth: 1.25, textColor: C.champagne, widthMode: 'auto' }),
        a.box({ gap: 4 }, a.text(title, { fontSize: 13, fontWeight: '600', letterSpacing: 1.6, textTransform: 'uppercase' }), small(a, text)))))))

export const faq = (a, { title = 'Preguntas frecuentes', items }) => a.named('Preguntas frecuentes', a.box(
  { ...band(), layout: 'row', tabletLayout: 'column', gap: 80, tabletGap: 40, align: 'start' },
  a.box({ widthMode: 'percent', widthPercent: 36, tabletWidthMode: 'fill', gap: 18, ...reveal() }, eyebrow(a, 'Ayuda'), h2(a, title, { fontSize: 52 }), body(a, '¿Tienes otra pregunta? Escríbenos y te respondemos en un día hábil.'), textLink(a, 'Contactar', '/contacto')),
  a.box({ widthMode: 'percent', widthPercent: 64, tabletWidthMode: 'fill', gap: 0 },
    a.node('AccordionBlock', { multiple: false, initialOpen: 'none', icon: 'plus', iconPosition: 'right', gap: 0, itemPadding: 24, itemRadius: 0, questionFontSize: 20, questionBackground: '#F6F1E8', activeBackground: '#F6F1E8', answerBackground: '#F6F1E8', iconColor: '#B8956A', borderColor: C.line, borderWidth: 0 },
      items.map(([q, answer]) => a.node('AccordionItemBlock', { title: q, initiallyOpen: false, borderColor: C.line, borderWidth: 1 }, [body(a, answer, { fontSize: 16 })]))))))

export const newsletter = (a) => a.named('Newsletter', a.box(
  // Light band: the site form takes the theme colors (dark fields and button), so it needs a light ground.
  { fullBleed: true, containerPreset: 'full', backgroundColor: C.sand, layout: 'row', tabletLayout: 'column', gap: 0, align: 'stretch' },
  a.box({ widthMode: 'percent', widthPercent: 50, tabletWidthMode: 'fill', justify: 'center', gap: 22, ...pad(104, 80, { tabletX: 32 }), ...reveal() },
    eyebrow(a, 'Correspondencia'),
    h2(a, 'Cartas desde el taller'),
    body(a, 'Lanzamientos, piezas únicas y notas sobre el oficio. Una carta al mes, nunca más.', { maxWidth: 440 }),
    a.node('ContactFormBlock', { formId: '@newsletter', buttonLabel: 'Suscribirme', successMessage: 'Gracias. La próxima carta llegará a tu correo.' }),
    small(a, 'Puedes darte de baja en cualquier momento. Consulta el aviso de privacidad.', { fontSize: 12 })),
  a.box({ widthMode: 'fill', gap: 0, overflow: 'hidden', tabletVisibility: 'collapsed' },
    a.image(img('diario-perlas'), 'Hilo de perlas sobre lino arrugado', { aspectRatio: '1', _kenburns: { zoom: 1.08, direction: 'in', pan: 'right', duration: 22000, easing: 'ease-out' } }))))

export const contactBlock = (a) => a.named('Contacto', a.box(
  { ...band({ paddingTop: 24 }), layout: 'row', tabletLayout: 'column', gap: 88, tabletGap: 48, align: 'start' },
  a.box({ widthMode: 'percent', widthPercent: 40, tabletWidthMode: 'fill', gap: 30, ...reveal() },
    ...[['Estudio', 'Calle de ejemplo 123, Colonia Centro\nCiudad, Estado · CP 00000'], ['Horario', 'Lunes a viernes, 10:00 a 19:00\nSábados con cita previa'], ['Escríbenos', 'hola@tu-dominio.com\n+52 00 0000 0000']]
      .map(([label, value]) => a.box({ gap: 8 }, eyebrow(a, label, { fontSize: 11 }), a.text(value, { fontFamily: SERIF, fontSize: 24, lineHeight: 1.35, whiteSpace: 'pre-wrap' }))),
    small(a, 'Dirección, horario y datos de contacto de ejemplo: reemplázalos por los de tu negocio.', { fontStyle: 'italic' })),
  a.box({ widthMode: 'percent', widthPercent: 60, tabletWidthMode: 'fill', gap: 24, backgroundColor: C.sand, ...pad(56, 56, { tablet: 40, mobile: 28, tabletX: 32, mobileX: 20 }), ...reveal(150) },
    h3(a, 'Agenda una cita o envíanos tu idea'),
    small(a, 'Te respondemos en un día hábil. Para piezas a medida cuéntanos la ocasión y tu presupuesto aproximado.'),
    a.node('ContactFormBlock', { formId: '@contact', buttonLabel: 'Enviar mensaje', successMessage: 'Gracias. Te escribiremos muy pronto.' }))))

export const footer = (a) => a.named('Pie de página', a.box(
  { fullBleed: true, containerPreset: '2xl', backgroundColor: C.black, gap: 64, ...pad(96, 48, { mobile: 56 }) },
  a.box({ layout: 'row', tabletLayout: 'grid', tabletColumns: 2, mobileLayout: 'column', gap: 48, justify: 'space-between', align: 'start' },
    a.box({ gap: 18, widthMode: 'percent', widthPercent: 32, tabletWidthMode: 'fill', tabletGridColumnSpan: 2, mobileGridColumnSpan: 1 },
      a.node('LogoElementBlock', { brand: 'AURUM', showBrandName: true, brandHref: '/', fontFamily: SERIF, fontSize: 34, fontWeight: '500', letterSpacing: 9, textColor: C.ivory, widthMode: 'auto' }),
      small(a, 'Joyería hecha a mano. Describe aquí tu marca en una o dos frases.', { textColor: C.mutedOnDark, maxWidth: 340 })),
    ...[['Tienda', [['Catálogo', '/catalogo'], ['Colecciones', '/colecciones'], ['Carrito', '/carrito']]], ['Casa', [['Nosotros', '/nosotros'], ['Diario', '/blog'], ['Contacto', '/contacto']]], ['Ayuda', [['Mi cuenta', '/cuenta'], ['Mis pedidos', '/pedidos'], ['Envíos y devoluciones', '/envios'], ['Privacidad', '/privacidad'], ['Términos y condiciones', '/terminos']]]]
      .map(([title, links]) => a.box({ gap: 14, widthMode: 'auto', tabletWidthMode: 'fill' }, eyebrow(a, title, { fontSize: 11 }), ...links.map(([label, href]) => a.link(label, href, { fontSize: 14, textColor: C.sandDeep, textDecoration: 'none', widthMode: 'auto', _hover: { scale: '', shadow: '', brightness: 100, duration: 200, easing: 'ease', textColor: '#D9C3A0', focus: true } }))))),
  a.divider({ color: C.lineDark, thickness: 1 }),
  a.box({ layout: 'row', mobileLayout: 'column', gap: 12, justify: 'space-between' },
    small(a, '© {{brand}}. Todos los derechos reservados.', { textColor: C.mutedOnDark, widthMode: 'auto', fontSize: 12 }),
    small(a, 'Texto de ejemplo: indica aquí moneda e impuestos.', { textColor: C.mutedOnDark, widthMode: 'auto', fontSize: 12 }))))

/** Compact footer for focused pages (order confirmation): brand line and legal links only. */
export const footerCompact = (a) => a.named('Pie compacto', a.box(
  { fullBleed: true, containerPreset: '2xl', backgroundColor: C.black, layout: 'row', mobileLayout: 'column', gap: 16, justify: 'space-between', align: 'center', mobileAlign: 'start', ...pad(32, 48, { mobile: 28 }) },
  small(a, '© {{brand}}. Todos los derechos reservados.', { textColor: C.mutedOnDark, widthMode: 'auto', fontSize: 12 }),
  a.box({ layout: 'row', mobileLayout: 'row', wrap: 'wrap', gap: 24, mobileGap: 16, widthMode: 'auto' },
    ...[['Envíos y devoluciones', '/envios'], ['Privacidad', '/privacidad'], ['Términos', '/terminos']].map(([label, href]) => a.link(label, href, { fontSize: 12, textColor: C.sandDeep, textDecoration: 'none', widthMode: 'auto' })))))

/** Legal and policy pages: provisional, clearly marked text the owner must replace. */
export const legalBody = (a, { sections }) => a.named('Contenido legal provisional', a.box(
  { ...band({ paddingTop: 24 }), gap: 40, contentMaxWidth: 820, containerPreset: 'custom' },
  a.box({ gap: 10, backgroundColor: '#F3E6CF', borderColor: C.champagne, borderWidth: 1, paddingTop: 20, paddingBottom: 20, paddingLeft: 24, paddingRight: 24 },
    a.text('Texto provisional', { fontSize: 12, fontWeight: '600', letterSpacing: 2, textTransform: 'uppercase', textColor: '#7A5A2E' }),
    small(a, 'Este contenido es un borrador de ejemplo y no constituye asesoría legal. Revísalo con un profesional y reemplázalo por las condiciones reales de tu negocio antes de publicar.', { textColor: C.ink })),
  ...sections.map(([title, text]) => a.box({ gap: 12 }, h3(a, title, { fontSize: 28 }), body(a, text, { whiteSpace: 'pre-wrap' })))))
