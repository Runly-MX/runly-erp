import {before,after,test} from 'node:test'
import assert from 'node:assert/strict'
import {PrismaClient} from '@prisma/client'
import {PrismaPg} from '@prisma/adapter-pg'
import {execFileSync} from 'node:child_process'
import {mkdtemp,mkdir,readFile,writeFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {Hono} from 'hono'
import {buildWebsitePublicRuntime} from '../../../../../../scripts/build-website-public-runtime.mjs'
import {createWebsiteService} from '../website-service.js'
import {createWebsiteAccess} from '../../../services/website-authorization-service.js'
import {createWebsitePublicationContext} from '../../../services/website-publication-context.js'
import {createWebsiteCatalogService} from '../../../services/website-catalog-service.js'
import {createWebsiteBlogPreviewService} from '../../../services/website-blog-preview-service.js'
import {createPublicWebsiteRouter} from '../../public-website.js'
import {createCatalogPublicService} from '../../catalog/catalog-public-service.js'
const url=process.env.RUNLY_WEBSITE_TEST_DATABASE_URL,marker=process.env.RUNLY_WEBSITE_TEST_DISPOSABLE
if (!url) { console.log('website W5 postgres: skipped (run scripts/test-website-postgres.mjs --w5-only)'); process.exit(0) }
if(new URL(url).hostname!=='127.0.0.1'||new URL(url).pathname!=='/website_s2_test'||!/^runly-website-test-[a-f0-9-]+$/.test(marker??''))throw new Error('Disposable runner required')
if(execFileSync('docker',['port',marker,'5432/tcp'],{encoding:'utf8'}).trim()!==`127.0.0.1:${new URL(url).port}`)throw new Error('Not the disposable database')
let db,root,runtime,n=0
const doc=text=>({schemaVersion:1,regions:{main:{children:['a']}},blocks:{a:{id:'a',type:'HeroBlock',props:{title:text}}}})
before(async()=>{db=new PrismaClient({adapter:new PrismaPg({connectionString:url})});root=await mkdtemp(join(tmpdir(),'website-w5-'));runtime=await buildWebsitePublicRuntime()})
after(async()=>{await db?.$disconnect();if(root&&resolve(root).startsWith(resolve(tmpdir())))await rm(root,{recursive:true})})
const uuid=async()=>(await db.$queryRaw`SELECT uuidv7()::text id`)[0].id
async function fixture(siteType) {
  const k=++n,folder=join(root,String(k))
  const storage={async put(key,bytes){const path=resolve(folder,key);await mkdir(resolve(path,'..'),{recursive:true});try{await writeFile(path,bytes,{flag:'wx'})}catch(e){if(e.code!=='EEXIST')throw e}},async get(key){return readFile(resolve(folder,key))}}
  const company=await db.company.create({data:{id:await uuid(),name:'W5 fixture',slug:`w5-${k}-${Date.now()}`}})
  const actor=await db.userProfile.create({data:{id:await uuid(),authUserId:await uuid(),email:`w5-${k}-${Date.now()}@example.test`,displayName:'W5 test'}})
  const access=createWebsiteAccess({companyId:company.id,actorId:actor.id,can:()=>true})
  const ctx={companyId:company.id,access},publication=createWebsitePublicationContext({prisma:db,storage,runtime:async()=>runtime,namespaceRoot:'sites.example.test',adminHosts:['erp.example.test']})
  const svc=createWebsiteService({prisma:db,publicationContext:publication}),site=await svc.createSite({...ctx,data:{name:'W5'}})
  const page=await svc.createPage({...ctx,siteId:site.id,data:{title:'Home',slug:'home',routePath:'/'}})
  await svc.saveDraft({...ctx,pageId:page.id,builderData:doc('home'),expectedRevision:0})
  const args={...ctx,siteId:site.id},host=await publication.gateway.reserve({...args,slug:`w5-${k}-${Date.now()}`})
  if(siteType){const current=await db.websiteSite.findUnique({where:{id:site.id}});await svc.saveSiteDraft({...args,expectedRevision:current.draftRevision,data:{siteType}})}
  const publish=async(key)=>{
    const current=await db.websiteSite.findUnique({where:{id:site.id}})
    const r=await publication.releases.prepare({...args,kind:'builder',baseReleaseId:current.activeReleaseId,expectedDraftRevision:current.draftRevision,expectedPublicationRevision:current.publicationRevision,changes:{publishPageIds:[page.id],includeThemeAndMenus:true},idempotencyKey:`${key}-prepare`})
    assert.equal(r.state,'ready',JSON.stringify(r.issues??r))
    return publication.releases.activate({...args,releaseId:r.id,expectedDraftRevision:r.draftRevision,expectedPublicationRevision:r.publicationRevision,manifestHash:r.manifestHash,idempotencyKey:`${key}-activate`})
  }
  return {k,company,actor,access,ctx,args,svc,site,host,publication,publish}
}
const otherCompany=async()=>{const company=await db.company.create({data:{id:await uuid(),name:'Other',slug:`w5-other-${Date.now()}-${++n}`}});return {companyId:company.id,access:createWebsiteAccess({companyId:company.id,actorId:await uuid(),can:()=>true})}}

test('W5 catalog contract: brand, sort, availability, variants, options, gallery-safe fields, related, preview isolation',async()=>{
  const f=await fixture('ecommerce'),shopper=createCatalogPublicService({prisma:db}),company=f.company.id
  const [rings,chains]=await Promise.all([db.catalogCategory.create({data:{companyId:company,name:'Anillos',slug:`anillos-${f.k}`}}),db.catalogCategory.create({data:{companyId:company,name:'Cadenas',slug:`cadenas-${f.k}`}})])
  const make=data=>db.catalogProduct.create({data:{companyId:company,published:true,currency:'MXN',...data}})
  const solitaire=await make({name:'Solitario',slug:`solitario-${f.k}`,price:100,comparePrice:150,brand:'Aurum',categoryId:rings.id,attributes:[{key:'Material',value:'Oro 18k'}]})
  const soldOut=await make({name:'Agotado',slug:`agotado-${f.k}`,price:50,brand:'Otra',categoryId:rings.id,trackStock:true,stock:0})
  const sized=await make({name:'Argolla',slug:`argolla-${f.k}`,price:90,productType:'VARIABLE',brand:'Aurum',categoryId:rings.id})
  const chain=await make({name:'Cadena',slug:`cadena-${f.k}`,price:70,categoryId:chains.id})
  const hidden=await make({name:'Fuera del sitio',slug:`fuera-${f.k}`,price:10,categoryId:rings.id})
  const option=await db.catalogProductOption.create({data:{companyId:company,productId:sized.id,name:'Talla'}})
  for(const [i,value] of ['6','7'].entries())await db.catalogProductOptionValue.create({data:{companyId:company,optionId:option.id,value,position:i}})
  await db.catalogProductVariant.create({data:{companyId:company,productId:sized.id,optionValues:{Talla:'6'},price:80}})
  await db.catalogProductVariant.create({data:{companyId:company,productId:sized.id,optionValues:{Talla:'7'},price:120,stock:3}})
  for(const p of [solitaire,soldOut,sized,chain])await db.websiteCatalogProduct.create({data:{companyId:company,siteId:f.site.id,productId:p.id,included:true}})
  const args={companyId:company,siteId:f.site.id}

  // Editor preview reads included products before the first publication; visitors see nothing yet.
  const preview=createWebsiteCatalogService({prisma:db})
  assert.equal((await shopper.listPublicProducts(args)).total,0)
  assert.equal((await preview.preview({...f.args,limit:'12'})).total,4)
  assert.deepEqual((await preview.preview({...f.args,relatedTo:solitaire.slug})).data.map(p=>p.id).sort(),[soldOut.id,sized.id].sort())
  const outsider=await otherCompany()
  await assert.rejects(preview.preview({...outsider,siteId:f.site.id}),e=>e.status===404)

  await f.publish('w5-catalog-release-key')
  const list=await shopper.listPublicProducts({...args,sort:'price-asc'})
  assert.deepEqual(list.data.map(p=>p.id),[soldOut.id,chain.id,sized.id,solitaire.id])
  assert.ok(!list.data.some(p=>p.id===hidden.id))
  for(const row of list.data)for(const key of ['company_id','cost','images','sku','meta_title'])assert.ok(!(key in row),`${key} must not be exposed`)
  const summary=list.data.find(p=>p.id===sized.id)
  assert.equal(Number(summary.variant_count),2);assert.equal(Number(summary.price_min),80);assert.equal(Number(summary.price_max),120)
  assert.deepEqual((await shopper.listPublicProducts({...args,brand:'Aurum'})).data.map(p=>p.id).sort(),[solitaire.id,sized.id].sort())
  assert.ok(!(await shopper.listPublicProducts({...args,inStock:true})).data.some(p=>p.id===soldOut.id))
  // On sale = the card's rule: compare price above the selling price (the lowest variant price when there are variants).
  assert.deepEqual((await shopper.listPublicProducts({...args,onSale:true})).data.map(p=>p.id),[solitaire.id])
  await db.catalogProduct.update({where:{id:sized.id},data:{comparePrice:85}})
  assert.deepEqual((await shopper.listPublicProducts({...args,onSale:true})).data.map(p=>p.id).sort(),[solitaire.id,sized.id].sort(),'variant from-price 80 < compare 85')
  assert.equal((await preview.preview({...f.args,onSale:'true'})).total,2)
  await db.catalogProduct.update({where:{id:sized.id},data:{comparePrice:null}})
  const detail=await shopper.getPublicProductBySlug({...args,slug:sized.slug})
  assert.deepEqual(detail.options,[{name:'Talla',values:['6','7']}])
  assert.equal(detail.variants.length,2);assert.equal(detail.brand,'Aurum');assert.deepEqual(detail.gallery,[])
  assert.deepEqual((await shopper.getPublicProductBySlug({...args,slug:solitaire.slug})).attributes,[{key:'Material',value:'Oro 18k'}])
  const related=await shopper.listRelatedPublicProducts({...args,slug:solitaire.slug})
  assert.deepEqual(related.map(p=>p.id).sort(),[soldOut.id,sized.id].sort(),'same category, never itself, never other categories')
  assert.deepEqual((await shopper.listPublicBrands(args)).map(b=>b.name),['Aurum','Otra'])
})

test('W5 blog: release seals card data, public index filters by category, article reads the sealed document, preview is site-scoped',async()=>{
  const f=await fixture(),company=f.company.id
  const news=await db.websiteBlogCategory.create({data:{companyId:company,siteId:f.site.id,name:'Novedades',slug:'novedades'}})
  const make=data=>db.websiteBlogPost.create({data:{companyId:company,siteId:f.site.id,publishedBuilderData:doc(data.title),draftBuilderData:doc(data.title),...data}})
  await make({title:'Colección otoño',slug:'otono',excerpt:'Piezas nuevas.',status:'published',publishedAt:new Date('2026-10-01T12:00:00Z'),categoryId:news.id})
  await make({title:'Cuidado del oro',slug:'cuidado',excerpt:'Consejos.',status:'published',publishedAt:new Date('2026-11-01T12:00:00Z')})
  await make({title:'Borrador',slug:'borrador',status:'draft'})
  await f.publish('w5-blog-release-key')

  const app=new Hono();app.route('/public/website',createPublicWebsiteRouter({prisma:db,publicationContext:f.publication}))
  const get=async path=>{const res=await app.request(`http://${f.host.hostname}${path}`,{headers:{host:f.host.hostname}});assert.equal(res.status,200,path);return res.json()}
  const index=await get('/public/website/blog')
  assert.deepEqual(index.data.map(p=>p.slug),['cuidado','otono'],'published only, newest first')
  assert.equal(index.total,2);assert.deepEqual(index.categories,[{name:'Novedades',slug:'novedades'}])
  assert.deepEqual(index.data[1],{id:index.data[1].id,title:'Colección otoño',slug:'otono',path:'/blog/otono',seo:{},excerpt:'Piezas nuevas.',image:null,category:{name:'Novedades',slug:'novedades'},publishedAt:'2026-10-01T12:00:00.000Z'})
  assert.deepEqual((await get('/public/website/blog?category=novedades')).data.map(p=>p.slug),['otono'])
  const article=await get('/public/website/blog/otono')
  assert.equal(article.data.document.blocks.a.props.title,'Colección otoño')
  const missing=await app.request(`http://${f.host.hostname}/public/website/blog/borrador`,{headers:{host:f.host.hostname}});assert.equal(missing.status,404,'drafts are never public')

  // Republishing without changes keeps article dates and adds no page version.
  const dates=async()=>(await db.websiteBlogPost.findMany({where:{siteId:f.site.id,status:'published'},orderBy:{slug:'asc'},select:{publishedAt:true}})).map(p=>p.publishedAt.toISOString())
  const versions=()=>db.websitePageVersion.count({where:{companyId:company}})
  const [beforeDates,beforeVersions]=[await dates(),await versions()]
  await f.publish('w5-blog-republish-key')
  assert.deepEqual(await dates(),beforeDates);assert.equal(await versions(),beforeVersions)
  assert.deepEqual(beforeDates,['2026-11-01T12:00:00.000Z','2026-10-01T12:00:00.000Z'])

  const preview=createWebsiteBlogPreviewService({prisma:db})
  const own=await preview.list({...f.args,limit:'10'})
  assert.equal(own.total,3,'the editor previews drafts too');assert.equal((await preview.post({...f.args,slug:'borrador'})).data.document.blocks.a.props.title,'Borrador')
  await assert.rejects(preview.list({...await otherCompany(),siteId:f.site.id}),e=>e.status===404)
})
