// Built-in template images are stored as root paths (/website-templates/...), the key the API uses to copy them into
// Files on apply. In the admin they load from the web app, which is served under Vite's base path (/app/ in production).
const BASE = import.meta.env?.BASE_URL || '/'
const ROOT = '/website-templates/'
export const templateAssetUrl = (path) => (typeof path === 'string' && path.startsWith(ROOT) ? `${BASE}${path.slice(1)}` : path)
// The preview has no brand yet: {{brand}} (replaced with the person's name when the template is applied) reads as a placeholder.
export const withTemplateAssets = (page) => {
  const json = JSON.stringify(page).replaceAll('{{brand}}', 'Tu marca')
  return JSON.parse(BASE === '/' ? json : json.replaceAll(`"${ROOT}`, `"${BASE}${ROOT.slice(1)}`))
}
