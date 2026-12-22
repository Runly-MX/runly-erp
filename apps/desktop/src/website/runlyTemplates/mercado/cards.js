// Product card family. Every value is bound to the real catalog record (price, compare price, discount, availability,
// variants, category, brand): nothing commercial is written by hand. The photo is a stretched link to the product page
// and the name is a bound link (_bind.link), so both open the detail. Favorites live on the product page: the toggle
// needs that page's product scope.
import { C, HEAD, R, zoom, lift } from './kit.js'

const badge = (a, props = {}) => a.text('-0 %', { widthMode: 'auto', position: 'absolute', anchorX: 'left', anchorY: 'top', offsetX: 10, offsetY: 10, fontSize: 12, fontWeight: '700', textColor: '#FFFFFF', backgroundColor: C.coral, cornerRadius: R.sm, paddingTop: 4, paddingBottom: 4, paddingLeft: 8, paddingRight: 8, layer: 3, _bind: { field: 'discount' }, _showIf: { flag: 'onSale' }, ...props })
const soldOut = (a) => a.text('Agotado', { widthMode: 'auto', position: 'absolute', anchorX: 'right', anchorY: 'top', offsetX: 10, offsetY: 10, fontSize: 11, fontWeight: '600', letterSpacing: 0.6, textTransform: 'uppercase', textColor: '#15241C', backgroundColor: '#FFFFFF', cornerRadius: R.sm, paddingTop: 4, paddingBottom: 4, paddingLeft: 8, paddingRight: 8, layer: 3, _showIf: { flag: 'outOfStock' } })
const photo = (a, ratio, { background = C.surface, mobileRatio } = {}) => a.box({ gap: 0, position: 'relative', overflow: 'hidden', backgroundColor: background, cornerRadius: R.md },
  a.image('', 'Fotografía del producto', { aspectRatio: ratio, ...(mobileRatio && { mobileAspectRatio: mobileRatio }), _bind: { field: 'image' }, ...zoom }),
  a.link('Ver producto', '#', { position: 'absolute', anchorX: 'left', anchorY: 'top', offsetX: 0, offsetY: 0, widthMode: 'fill', aspectRatio: ratio, ...(mobileRatio && { mobileAspectRatio: mobileRatio }), textColor: '#00000000', fontSize: 8, layer: 2, _bind: { field: 'detailLink' } }),
  badge(a), soldOut(a))
// Cards in one row line up their price and button without a height-fill primitive: the meta and options lines are
// one fixed line (clipped when longer) and the name always reserves two lines.
const line = (a, child, props = {}) => a.box({ heightMode: 'fixed', height: 18, overflow: 'hidden', gap: 0, ...props }, child)
const meta = (a) => a.box({ layout: 'row', mobileLayout: 'row', gap: 6, wrap: 'nowrap', align: 'center', heightMode: 'fixed', height: 18, overflow: 'hidden' },
  a.text('Marca', { widthMode: 'auto', fontSize: 12, fontWeight: '600', textColor: C.fg, _bind: { field: 'brand' }, _showIf: { field: 'brand' } }),
  a.text('Categoría', { widthMode: 'auto', fontSize: 12, textColor: C.muted, _bind: { field: 'category' } }))
const name = (a, props = {}) => a.text('Nombre del producto', { tag: 'h3', fontFamily: HEAD, fontSize: 15, mobileFontSize: 14, fontWeight: '600', lineHeight: 1.3, minHeight: 40, mobileMinHeight: 37, textColor: C.fg, _bind: { field: 'title', link: true }, ...props })
// Products with options show their lowest option price ("Desde") and choose the option on the product page.
// On phones a price and its crossed-out price can take two lines in a two-column grid: the row reserves both.
const priceRow = (a, { size = 17, sale = false } = {}) => a.box({ layout: 'row', mobileLayout: 'row', gap: 8, mobileGap: 6, wrap: 'wrap', align: 'end', mobileAlign: 'start', mobileMinHeight: 50 },
  a.text('Desde', { widthMode: 'auto', fontSize: 12, textColor: C.muted, _showIf: { flag: 'hasVariants' } }),
  a.text('$0.00', { widthMode: 'auto', fontSize: size, mobileFontSize: size - 1, fontWeight: '700', textColor: sale ? C.coral : C.fg, _bind: { field: 'price' } }),
  a.text('$0.00', { widthMode: 'auto', fontSize: 13, textColor: C.muted, textDecoration: 'line-through', _bind: { field: 'compareAtPrice' } }))
const options = (a) => line(a, a.text('Opciones', { fontSize: 12, lineHeight: 1.5, whiteSpace: 'nowrap', textColor: C.muted, _bind: { field: 'variants' }, _showIf: { flag: 'hasVariants' } }), { mobileVisibility: 'collapsed' }) // phones: "Desde" says it, the product page chooses
const addButton = (a, props = {}) => a.button('Agregar', '#', { buttonVariant: 'solid', widthMode: 'fill', cornerRadius: R.md, fontSize: 14, fontWeight: '600', minHeight: 44, paddingTop: 11, paddingBottom: 11, paddingLeft: 12, paddingRight: 12, _bind: { field: 'addToCart' }, _pressed: { scale: 0.97, brightness: 100 }, _hover: { scale: '', shadow: '', brightness: 112, duration: 200, easing: 'ease', focus: true }, ...props })

/** Compact: dense grids and rails. White card, square photo, two-line meta, full-width add. */
export const compactCard = (a) => a.box({ gap: 10, backgroundColor: C.card, cornerRadius: R.lg, paddingTop: 10, paddingBottom: 12, paddingLeft: 10, paddingRight: 10, borderWidth: 1, borderColor: C.line, heightMode: 'auto', ...lift },
  photo(a, '1'),
  a.box({ gap: 4, paddingLeft: 4, paddingRight: 4 }, meta(a), name(a), priceRow(a), options(a)),
  addButton(a))

/** Featured: bento and highlighted categories. Tall photo, larger name, price and a secondary link. */
export const featuredCard = (a) => a.box({ gap: 14 },
  photo(a, '0.75', { background: C.sage, mobileRatio: '1' }),
  a.box({ gap: 6 }, meta(a), name(a, { fontSize: 20, mobileFontSize: 16, minHeight: 52, mobileMinHeight: 42 }), priceRow(a, { size: 19 }), options(a)),
  a.box({ layout: 'row', mobileLayout: 'column', gap: 10, align: 'center', mobileAlign: 'stretch' },
    addButton(a, { widthMode: 'auto', mobileWidthMode: 'fill', paddingLeft: 22, paddingRight: 22 }),
    a.link('Ver detalles', '#', { fontSize: 14, fontWeight: '600', textColor: C.green, textDecoration: 'underline', widthMode: 'auto', mobileVisibility: 'collapsed', _bind: { field: 'detailLink' } })))

/** Promotional: the discount leads, price in the accent color. Used where the list is filtered to offers. */
export const promoCard = (a) => a.box({ gap: 10, backgroundColor: C.card, cornerRadius: R.lg, paddingTop: 10, paddingBottom: 12, paddingLeft: 10, paddingRight: 10, borderWidth: 1, borderColor: C.coralWash, ...lift },
  photo(a, '1', { background: C.coralWash }),
  a.box({ gap: 4, paddingLeft: 4, paddingRight: 4 },
    line(a, a.text('Ahorra', { widthMode: 'auto', fontSize: 12, lineHeight: 1.5, fontWeight: '600', letterSpacing: 0.6, textTransform: 'uppercase', textColor: C.coral, _showIf: { flag: 'onSale' } })),
    name(a), priceRow(a, { sale: true }), options(a)),
  addButton(a, { backgroundColor: C.coral, textColor: '#FFFFFF' }))

/** Editorial: horizontal, with the short description; for curated lists and guides. */
export const editorialCard = (a) => a.box({ layout: 'row', tabletLayout: 'row', mobileLayout: 'row', gap: 18, mobileGap: 12, align: 'center', backgroundColor: C.card, cornerRadius: R.lg, paddingTop: 12, paddingBottom: 12, paddingLeft: 12, paddingRight: 16, ...lift },
  a.box({ widthMode: 'percent', widthPercent: 40, gap: 0 }, photo(a, '1')),
  a.box({ widthMode: 'fill', gap: 6 },
    a.text('Categoría', { fontSize: 12, fontWeight: '600', letterSpacing: 0.6, textTransform: 'uppercase', textColor: C.coral, _bind: { field: 'category' } }),
    name(a, { fontSize: 18, mobileFontSize: 15, minHeight: 0, mobileMinHeight: 0 }),
    a.text('Descripción breve.', { fontSize: 14, lineHeight: 1.5, textColor: C.muted, mobileVisibility: 'collapsed', _bind: { field: 'description' }, _showIf: { field: 'description' } }),
    priceRow(a, { size: 16 }),
    a.link('Ver producto →', '#', { fontSize: 14, fontWeight: '600', textColor: C.green, textDecoration: 'none', widthMode: 'auto', _bind: { field: 'detailLink' } })))

export const CARDS = { compact: compactCard, featured: featuredCard, promo: promoCard, editorial: editorialCard }
