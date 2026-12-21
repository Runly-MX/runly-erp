import {websiteErrorHandler} from './website-authorization-service.js'
const SITE_BOUND=[
 [/^\/public\/website\/checkout\/confirm$/,['GET']],
 [/^\/public\/website\/orders\/(?:mine|mine\/\d{1,9}|receipt)$/,['GET']],
 [/^\/public\/website\/cart\/quote$/,['POST']],
 [/^\/public\/website\/customer\/(?:cart|cart\/merge|addresses(?:\/[0-9a-f-]{36})?|favorites(?:\/[0-9a-f-]{36})?|requests(?:\/\d{1,9}(?:\/messages)?)?|bookings)$/i,['GET','POST','PUT','PATCH','DELETE']],
 [/^\/public\/website\/services(?:\/booking(?:\/(?:availability|cancel|reschedule))?|\/[a-z0-9-]{1,120}(?:\/(?:availability|reservations))?)?$/,['GET','POST']],
]
export function createWebsiteOriginGuard({gateway,adminHosts=[]}) {
 const admin=new Set([...adminHosts,'localhost','127.0.0.1'])
 return async(c,next)=>{
   try {
     const host=await gateway.authority(c)
     if(admin.has(host)||c.get('posHost'))return next()
     // Operational worker endpoints authenticate their own dedicated secret and
     // lease. Internal Docker DNS is not a published website/admin hostname.
     if(c.req.path.startsWith('/content/worker/'))return next()
     // Unknown public hosts are no more privileged than registered ones.
     // Never expose the administrative router merely because a binding is absent.
     // bookings/frame-policy is an nginx gate: it must answer 403 itself on a website host (a 404 here becomes a 500).
     // Site-scoped store, portal and services endpoints (W6): only with their own method and an X-Site-Id bound to this
     // public host. Account ownership, receipt tokens and Stripe session checks stay in their routers.
     const bound=SITE_BOUND.find(([pattern,methods])=>methods.includes(c.req.method)&&pattern.test(c.req.path))
     if (bound) {
       const id = c.req.header('X-Site-Id')
       if (!id || (await gateway.resolve(c))?.site?.id !== id) return c.json({error:'Recurso no encontrado.'},404)
       return next()
     }
     const allowed=/^\/public\/(?:website\/(?:resolve(?:\/|$)|checkout$|account\/|admin-origin-check$|blog(?:\/|$)|releases\/|runtime\/|fonts\/|forms\/)|site\/(?!erp-badge-check)|storefront\/|catalog\/|bookings\/frame-policy$)/.test(c.req.path)
     if(!allowed)return c.json({error:'Recurso no encontrado.'},404)
     return next()
   }catch(error){return websiteErrorHandler(error,c)}
 }
}
