// Shared by the viewer, clipboard and index: machine codes stay distinct from OCR.
export function contentPageText(page) {
  return [page.text, ...(page.codes ?? []).map(code => `${code.format}: ${code.value}`)].filter(Boolean).join('\n');
}
