import {assertWebsiteAccess} from './website-authorization-service.js'
import {notFound} from '../routes/website/service-helpers.js'
import {createCatalogProductService} from '../routes/catalog/catalog-product-service.js'

const UUID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
// Editor preview (W5) of the blog index and article template: the same card shape the release seals (see
// website-release-service blog routes), from this site's own posts, drafts included so a new article can be designed
// before it is published. Images resolve only through enabled files of the same company.
export function createWebsiteBlogPreviewService({prisma,supabaseAdmin}) {
  const images=createCatalogProductService({prisma,supabaseAdmin})
  async function site(a) {
    assertWebsiteAccess(a.access,a.companyId,'website.site.read')
    assertWebsiteAccess(a.access,a.companyId,'website.pages.read')
    const found=await prisma.websiteSite.findFirst({where:{id:a.siteId,companyId:a.companyId,enabled:true},select:{id:true}})
    if(!found)throw notFound('Recurso')
  }
  async function cards(posts,companyId) {
    const rows=posts.map(p=>({cover_asset_id:typeof p.featuredImage==='string'&&UUID.test(p.featuredImage)?p.featuredImage:null}))
    const resolved=rows.some(r=>r.cover_asset_id)?await images.resolveImageUrls(rows,{companyId}):rows
    return posts.map((p,i)=>({id:p.id,title:p.title,slug:p.slug,path:`/blog/${p.slug}`,seo:p.seo??{},excerpt:p.excerpt?String(p.excerpt).slice(0,500):null,image:resolved[i]?.image_url??null,category:p.category?.enabled?{name:p.category.name,slug:p.category.slug}:null,publishedAt:(p.publishedAt??p.updatedAt).toISOString(),status:p.status}))
  }
  const include={category:{select:{name:true,slug:true,enabled:true}}}
  async function list(a) {
    await site(a)
    const limit=Math.min(Math.max(Number.parseInt(String(a.limit??6),10)||6,1),50),offset=Math.min(Math.max(Number.parseInt(String(a.offset??0),10)||0,0),10000)
    const category=typeof a.category==='string'&&a.category.length<=200?a.category:''
    const where={companyId:a.companyId,siteId:a.siteId,enabled:true,status:{not:'archived'},...(category&&{category:{slug:category,enabled:true}})}
    const [posts,total,categories]=await Promise.all([
      prisma.websiteBlogPost.findMany({where,include,orderBy:[{publishedAt:{sort:'desc',nulls:'first'}},{updatedAt:'desc'}],skip:offset,take:limit}),
      prisma.websiteBlogPost.count({where}),
      prisma.websiteBlogCategory.findMany({where:{companyId:a.companyId,siteId:a.siteId,enabled:true},select:{name:true,slug:true},orderBy:{name:'asc'},take:100}),
    ])
    return {data:await cards(posts,a.companyId),total,categories}
  }
  async function post(a) {
    await site(a)
    if(typeof a.slug!=='string'||a.slug.length>200)throw notFound('Recurso')
    const p=await prisma.websiteBlogPost.findFirst({where:{companyId:a.companyId,siteId:a.siteId,slug:a.slug,enabled:true},include})
    if(!p)throw notFound('Recurso')
    const [card]=await cards([p],a.companyId)
    return {data:{...card,document:p.draftBuilderData??p.publishedBuilderData??null}}
  }
  return {list,post}
}
