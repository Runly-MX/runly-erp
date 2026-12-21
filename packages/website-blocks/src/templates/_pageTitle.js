// Page heading as Atlas elements (a section box with an h1 text): pages that open with a dynamic block (cart, catalog)
// still get exactly one h1, and the title stays editable in the editor like any other element.
export const pageTitle = (text, { id = 'page-title' } = {}) => [
  { id, type: 'BoxBlock', props: { widthMode: 'fill', layout: 'column', gap: 8, mobileLayout: 'column', fullBleed: true, containerPreset: 'xl', paddingTop: 40, paddingBottom: 8, paddingLeft: 24, paddingRight: 24, mobilePaddingTop: 28, mobilePaddingLeft: 16, mobilePaddingRight: 16 }, children: { children: [`${id}-text`] }, name: 'Título de la página' },
  { id: `${id}-text`, type: 'TextElementBlock', props: { text, tag: 'h1', widthMode: 'fill', fontSize: 40, tabletFontSize: 36, mobileFontSize: 30, fontWeight: '500', lineHeight: 1.1 }, children: {} },
]
