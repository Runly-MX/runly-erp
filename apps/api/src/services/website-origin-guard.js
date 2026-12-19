import {websiteErrorHandler} from './website-authorization-service.js'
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
     // Only the two customer GET endpoints. Bind X-Site-Id to this public host.
     // Account ownership and Stripe session checks stay in the orders router.
     if (c.req.method === 'GET' && ['/public/website/checkout/confirm', '/public/website/orders/mine'].includes(c.req.path)) {
       const id = c.req.header('X-Site-Id')
       if (!id || (await gateway.resolve(c))?.site?.id !== id) return c.json({error:'Recurso no encontrado.'},404)
       return next()
     }
     const allowed=/^\/public\/(?:website\/(?:resolve(?:\/|$)|checkout$|account\/|admin-origin-check$|blog(?:\/|$)|releases\/|runtime\/|forms\/)|site\/(?!erp-badge-check)|storefront\/|catalog\/|bookings\/frame-policy$)/.test(c.req.path)
     if(!allowed)return c.json({error:'Recurso no encontrado.'},404)
     return next()
   }catch(error){return websiteErrorHandler(error,c)}
 }
}
