// Test harness: renders a real template page with the production public renderer (WebsitePageRenderer) in a plain
// browser, so tests can read computed styles of the actual elements. Not part of the product bundle.
import { createRoot } from 'react-dom/client'
import { WebsitePageRenderer } from '../../apps/desktop/src/website/WebsitePageRenderer.jsx'
import { allTemplates } from '../../apps/desktop/src/website/runlyTemplates/index.js'

window.__templates = allTemplates.map((t) => ({ id: t.id, label: t.label, pages: t.pages.map((p) => ({ id: p.id, routePath: p.routePath })) }))
window.__themeTokens = (id) => allTemplates.find((t) => t.id === id)?.themeTokens ?? null
let root = null
window.renderSite = (templateId, pageId, theme) => {
  const page = allTemplates.find((t) => t.id === templateId).pages.find((p) => p.id === pageId).page
  root ??= createRoot(document.getElementById('root'))
  root.render(<WebsitePageRenderer page={{ publishedBuilderData: page }} theme={theme} />)
}
