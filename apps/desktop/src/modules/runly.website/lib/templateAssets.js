// Built-in template images are stored as root paths (/website-templates/...), the key the API uses to copy them into
// Files on apply. In the admin they load from the web app, which is served under Vite's base path (/app/ in production).
const BASE = import.meta.env?.BASE_URL || '/'
const ROOT = '/website-templates/'
export const templateAssetUrl = (path) => (typeof path === 'string' && path.startsWith(ROOT) ? `${BASE}${path.slice(1)}` : path)
export const withTemplateAssets = (page) => (BASE === '/' ? page : JSON.parse(JSON.stringify(page).replaceAll(`"${ROOT}`, `"${BASE}${ROOT.slice(1)}`)))
