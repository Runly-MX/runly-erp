import {Hono} from 'hono'
import {websiteErrorHandler} from '../../services/website-authorization-service.js'
import {websiteReleasePath} from '../../services/website-release-service.js'
import {websiteIsolatedHeaders} from '../../services/website-static-serving.js'
import {requestOrigin,websiteSeoHead} from '../../services/website-seo-head.js'
import {recordSeoFor,sitemapXml} from '../../services/website-record-seo.js'
import {resolvePublicSupabaseUrl} from '../../lib/supabase-public-url.js'
import {WEBSITE_FONTS_DIR,WEBSITE_FONT_FILE,websiteFontHead} from '../../services/website-fonts.js'
import {readFile} from 'node:fs/promises'
import {pageUrl as bookingPageUrl} from '../bookings/bookings-links.js'
const bookingPortalOrigin=()=>{try{return new URL(bookingPageUrl('x')).origin}catch{return null}}
import {brotliCompressSync,gzipSync,constants as zlib} from 'node:zlib'
// The runtime and stylesheet are content-addressed (the URL carries their hash), so they never change: they are
// compressed once and cached by browsers for a year. A ~1 MB runtime sent raw with no-store took ~5 s on a phone.
const compressed=new Map()
function sendCode(c,hash,bytes,mime) {
  const accept=c.req.header('accept-encoding')??'', encoding=/br/.test(accept)?'br':/gzip/.test(accept)?'gzip':null
  c.header('Content-Type',mime);c.header('Cache-Control','public, max-age=31536000, immutable');c.header('Vary','Accept-Encoding')
  if(!encoding||bytes.length<1024)return c.body(bytes)
  const key=`${encoding}:${hash}`
  if(!compressed.has(key)){if(compressed.size>64)compressed.delete(compressed.keys().next().value);compressed.set(key,encoding==='br'?brotliCompressSync(bytes,{params:{[zlib.BROTLI_PARAM_QUALITY]:9}}):gzipSync(bytes,{level:9}))}
  c.header('Content-Encoding',encoding);return c.body(compressed.get(key))
}
// Single-range responses: browsers seek audio/video with Range (Safari will not play MP4 without it).
export function sendBytes(c,bytes,mime) {
  const size=bytes.length,range=c.req.header('range')
  c.header('Accept-Ranges','bytes')
  if(!range){c.header('Content-Type',mime);return c.body(bytes)}
  const m=/^bytes=(\d*)-(\d*)$/.exec(range.trim())
  let start=NaN,end=NaN
  if(m&&m[1]!=='')[start,end]=[Number(m[1]),m[2]===''?size-1:Math.min(Number(m[2]),size-1)]
  else if(m&&m[2]!=='')[start,end]=[size-Number(m[2]),size-1]
  if(!(start>=0&&start<=end&&start<size)){c.header('Content-Range',`bytes */${size}`);return c.body(null,416)}
  c.header('Content-Type',mime);c.header('Content-Range',`bytes ${start}-${end}/${size}`)
  return c.body(bytes.subarray(start,end+1),206)
}
const isCode=mime=>/^text\/(?:javascript|css)/.test(mime??'')
const escapeHtml=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]))
export function createPublicReleaseRoutes({gateway,runtime}) {
 const app=new Hono();app.onError(websiteErrorHandler)
 app.use('*',async(c,next)=>{c.header('Cache-Control','no-store');c.header('X-Content-Type-Options','nosniff');return next()})
 app.get('/releases/:releaseId/assets/:hash',async c=>{
   const result=await gateway.asset(c,c.req.param('releaseId'),c.req.param('hash'))
   if(result.kind==='dist')websiteIsolatedHeaders(c,{manifest:result,mime:result.mime})
   if(result.kind!=='dist'&&isCode(result.mime))return sendCode(c,c.req.param('hash'),Buffer.from(result.bytes),result.mime)
   // A vector document is only ever an image: no scripts, no styles, no framing context if opened directly.
   if(result.mime==='image/svg+xml')c.header('Content-Security-Policy',"default-src 'none'; style-src 'none'; sandbox")
   return sendBytes(c,Buffer.from(result.bytes),result.mime)
 })
 // Site web fonts (WOFF2, OFL): same origin as every published site, so no third-party request and no CSP change.
 app.get('/fonts/:file',async c=>{
   const file=c.req.param('file');if(!WEBSITE_FONT_FILE.test(file))return c.notFound()
   const bytes=await readFile(WEBSITE_FONTS_DIR+file).catch(()=>null);if(!bytes)return c.notFound()
   c.header('Content-Type','font/woff2');c.header('Cache-Control','public, max-age=604800');c.header('X-Content-Type-Options','nosniff');c.header('Access-Control-Allow-Origin','*')
   return c.body(bytes)
 })
 app.get('/runtime/:hash',async c=>{
   const files=await runtime(), file=Object.values(files).find(f=>f.hash===c.req.param('hash'))
   if(!file)return c.notFound();return sendCode(c,file.hash,Buffer.from(file.bytes),file.mime)
 })
 return app
}
export async function serveWebsiteRelease(c,gateway,path,runtime,ssr,records=null) {
 const snapshot=await gateway.resolve(c)
 // Every other servable address of the site sends visitors (and search engines) to its primary one.
 const primary=gateway.primaryRedirect&&await gateway.primaryRedirect(snapshot)
 if(primary){c.header('Cache-Control','public, max-age=3600');return c.redirect(`https://${primary}${String(path).startsWith('/')?path:`/${path}`}${new URL(c.req.url).search}`,301)}
 const turnstile=snapshot.release?snapshot.release.manifest.dynamic?.some(d=>d.kind==='form')&&snapshot.release.manifest.identity.turnstileSiteKey:snapshot.site.turnstileSiteKey
 const challenge=turnstile?' https://challenges.cloudflare.com':''
 websiteReleasePath(path)
 if(snapshot.release?.manifest.kind==='dist')return gateway.staticContent(c,snapshot,path)
 if(!snapshot.release) {
   if(snapshot.site.sourceType!=='builder')return null
   // Historical URLs remain on a standalone public runtime, never the ERP SPA.
   const files=await runtime(), js=files['entry.js'], css=files['style.css']
   c.header('Cache-Control','no-store');c.header('X-Content-Type-Options','nosniff')
   // Historical JSON is untrusted too. Preserve external legacy images while
   // denying executable markup, workers and administrative shell fallbacks.
   c.header('Content-Security-Policy',`default-src 'self'; script-src 'self'${challenge}; frame-src ${turnstile?'https://challenges.cloudflare.com':"'none'"}; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'; worker-src 'none'`)
   return c.html(`<!doctype html><html lang="es" data-release="legacy"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${css?`<link rel="stylesheet" href="/public/website/runtime/${css.hash}">`:''}</head><body><div id="runly-public-root"></div><script type="module" src="/public/website/runtime/${js.hash}"></script></body></html>`)
 }
 websiteReleasePath(path)
 const data=gateway.response(snapshot,path)
 // W6: builder releases answer their own sitemap (pages + the products the site shows) and robots.
 if(path==='/sitemap.xml'||path==='/robots.txt'){
   const origin=requestOrigin(c);c.header('Cache-Control','no-store');c.header('X-Content-Type-Options','nosniff')
   if(path==='/robots.txt')return c.text(`User-agent: *\nAllow: /\nSitemap: ${origin}/sitemap.xml\n`)
   c.header('Content-Type','application/xml; charset=utf-8')
   return c.body(await sitemapXml({manifest:snapshot.release.manifest,origin,records,site:snapshot.site}))
 }
 if(!data.page&&/\.[^/]+$/.test(path)&&! /\.html?$/i.test(path))return gateway.staticContent(c,snapshot,path)
 if(!data.page)return c.text('Página no encontrada.',404)
 const ref=snapshot.release.manifest.runtime.assets['entry.js'], css=snapshot.release.manifest.runtime.assets['style.css']
 const url=ref=>`/public/website/releases/${snapshot.release.id}/assets/${ref.hash}`
 // Tab icon: the site's favicon or logo pinned in this release; without one, an empty icon so the browser does not fall back to the host's /favicon.ico.
 const settings=snapshot.release.manifest.identity?.settings??{}, iconId=settings.faviconFileId||settings.logoFileId
 const icon=snapshot.release.manifest.dynamic?.find(d=>d.kind==='file'&&d.fileId===iconId)
 const iconTag=`<link rel="icon" href="${icon?url(icon):'data:,'}">`
 c.header('Cache-Control','no-store');c.header('X-Content-Type-Options','nosniff')
 // Catalog product covers are served straight from Supabase Storage (public bucket or signed URL), not pinned in the release.
 const storage=(()=>{try{return ' '+new URL(resolvePublicSupabaseUrl()).origin}catch{return ''}})()
 // runly.bookings blocks embed the ERP's booking portal: only that origin may be framed, and only when the release has one.
 // runly.ticketing blocks (F6E) embed the event portal on the same ERP origin.
 const bookingFrame=snapshot.release.manifest.dynamic?.some(d=>d.kind==='booking'||d.kind==='ticketing')?bookingPortalOrigin():null
 const frames=[turnstile?'https://challenges.cloudflare.com':null,bookingFrame].filter(Boolean).join(' ')||"'none'"
 c.header('Content-Security-Policy',`default-src 'self'; script-src 'self'${challenge}; frame-src ${frames}; style-src 'self' 'unsafe-inline'; img-src 'self' data:${storage}; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'`)
 // Attributes carry only UUIDs, hex digests and the URI-encoded resolved route (the runtime must ask for the route the server
 // rendered, not location.pathname, which differs when the site is reached through the /public/site/ mount). The body is pre-rendered by React from the same release data the
 // runtime fetches (React escapes all tenant text; rich HTML is reduced to plain text on the server), then hydrated.
 const origin=requestOrigin(c), config={company:data.site.company,companySlug:data.site.company,siteId:data.site.id,apiUrl:origin,baseUrl:origin,analyticsMode:data.site.analyticsMode,turnstileSiteKey:data.site.turnstileSiteKey}
 // W6: a product or article template page takes the record's SEO; an unknown or withdrawn record is a 404 (noindex).
 const record=await recordSeoFor({page:data.page,manifest:snapshot.release.manifest,query:new URL(c.req.url).searchParams,origin,records,site:snapshot.site})
 const rendered=ssr?await ssr({releaseId:snapshot.release.id,path,entryHash:ref.hash,page:data.page,theme:data.theme,config}):null
 const body=rendered?`<div id="runly-public-root" data-ssr="${rendered.hydrate?'hydrate':'replace'}">${rendered.html}</div>`:'<div id="runly-public-root"></div>'
 return c.html(`<!doctype html><html lang="es" data-release="${snapshot.release.id}" data-page-id="${data.page.id}" data-route="${encodeURIComponent(data.page.routePath)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${websiteSeoHead({page:record?.page??data.page,identity:snapshot.release.manifest.identity,origin})}${record?.extraHead??''}${iconTag}${websiteFontHead(data.theme,[data.page])}${css?`<link rel="stylesheet" href="${url(css)}">`:''}<link rel="modulepreload" href="${url(ref)}"></head><body>${body}${record?.noscript??''}<script type="module" src="${url(ref)}"></script></body></html>`,record?.status??200)
}
