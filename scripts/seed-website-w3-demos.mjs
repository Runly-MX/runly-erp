import assert from 'node:assert/strict'
import {readFileSync,writeFileSync} from 'node:fs'
import {randomBytes} from 'node:crypto'
import {aurum,nimbus,vertice,blogHome,blogPost,themes} from './fixtures/website-w3/demos.mjs'

const lab=JSON.parse(readFileSync((process.env.RUNLY_WEBSITE_PRIVATE_DIR??'.git/agent-sessions/website-w3-private')+'/lab.json','utf8'))
const login=await fetch(`${lab.urls.api}/auth/login`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({identifier:lab.admin.email,password:lab.admin.password})}).then(r=>r.json())
const token=login.data.access_token,results=[]
const key=()=>`website-w3-${randomBytes(16).toString('hex')}`
const headers=()=>({Authorization:`Bearer ${token}`,'X-Runly-Company-Id':lab.company,'Idempotency-Key':key()})
async function call(method,path,body){
  const response=await fetch(`${lab.urls.api}${path}`,{method,headers:{...headers(),...(body&&{'Content-Type':'application/json'})},...(body&&{body:JSON.stringify(body)})})
  const json=await response.json();assert.ok(response.ok,`${method} ${path}: ${response.status} ${JSON.stringify(json).slice(0,400)}`);return json.data??json
}
async function publish(siteId,pages,posts=[]){
  const site=await call('GET',`/website/sites/${siteId}`)
  const release=await call('POST',`/website/sites/${siteId}/releases`,{kind:'builder',baseReleaseId:site.activeReleaseId??null,expectedDraftRevision:site.draftRevision,expectedPublicationRevision:site.publicationRevision,changes:{publishPageIds:pages.map(page=>page.id),publishPostIds:posts.map(post=>post.id),includeThemeAndMenus:true}})
  await call('POST',`/website/sites/${siteId}/publication/activate`,{releaseId:release.id,expectedDraftRevision:release.draftRevision,expectedPublicationRevision:release.publicationRevision,manifestHash:release.manifestHash})
  return release
}
async function site(name,type,slug,theme){
  const row=await call('POST','/website/sites',{name,siteType:type})
  const host=await call('POST',`/website/sites/${row.id}/domains`,{slug})
  await call('POST',`/website/sites/${row.id}/domains/${host.hostname}/activate`,{})
  if(theme){
    const created=await call('POST','/website/theme',{siteId:row.id,name:`Tema ${name}`,tokens:theme})
    const current=await call('GET',`/website/sites/${row.id}`)
    await call('PATCH',`/website/sites/${row.id}`,{identity:{themeId:created.id},expectedRevision:current.draftRevision})
  }
  return {...row,hostname:host.hostname}
}
async function pages(site,documents){
  const out=[]
  for(const [index,document] of documents.entries()){
    const created=await call('POST',`/website/sites/${site.id}/pages`,{title:document.title,slug:index===0?'inicio':document.slug.slice(1),routePath:document.slug})
    const draft=await call('GET',`/website/sites/${site.id}/pages/${created.id}/draft`)
    const saved=await call('PUT',`/website/sites/${site.id}/pages/${created.id}/draft`,{document,expectedRevision:draft.revision})
    out.push({...created,revision:saved.revision})
  }
  return out
}
async function requestForm(site){
  const form=await call('POST','/website/forms',{siteId:site.id,name:'Solicitud de cita de laboratorio',description:'No reserva horarios. Solo envía una solicitud de prueba.',createsLead:false,submitLabel:'Enviar solicitud',successMessage:'Solicitud de prueba recibida.'})
  for(const [name,label,type] of [['name','Nombre','text'],['email','Correo','email'],['message','Solicitud','textarea']])await call('POST',`/website/forms/${form.id}/fields`,{name,label,fieldType:type,semanticKey:name,required:true})
  await call('POST',`/website/sites/${site.id}/forms/${form.id}/scope`,{expectedLegacySiteId:site.id,resolveAmbiguous:false})
  return form
}
try{
  const image=new FormData()
  image.set('file',new File([readFileSync('scripts/fixtures/website-w3/aurum-synthetic.png')],'aurum-synthetic.png',{type:'image/png'}));image.set('moduleKey','runly.catalog');image.set('entityType','Company');image.set('entityId',lab.company);image.set('visibility','PUBLIC');image.set('shareWithCompany','true');image.set('metadata',JSON.stringify({synthetic:true,purpose:'Website W3 lab; fictional products'}))
  const uploaded=await fetch(`${lab.urls.api}/files/upload`,{method:'POST',headers:headers(),body:image})
  const file=await uploaded.json();assert.ok(uploaded.ok,JSON.stringify(file));const asset=file.data??file,imageRef=`file:${asset.id}`
  const stamp=Date.now().toString(36)
  const info=await site('Aurum · informativa','website',`aurum-info-${stamp}`,themes.aurum)
  const infoForm=await requestForm(info),infoPages=await pages(info,aurum({imageRef,formId:infoForm.id}))
  const infoRelease=await publish(info.id,infoPages)
  results.push({key:'aurum-control',siteId:info.id,hostname:info.hostname,pages:infoPages,releaseId:infoRelease.id,rendererVersion:infoRelease.manifest.runtime.rendererVersion,formId:infoForm.id})
  const shop=await site('Aurum · catálogo de laboratorio','ecommerce',`aurum-shop-${stamp}`,themes.aurum)
  const shopForm=await requestForm(shop),shopPages=await pages(shop,aurum({imageRef,ecommerce:true,formId:shopForm.id}))
  const products=[]
  for(const [index,name,price] of [[0,'Anillo Forma',1200],[1,'Collar Umbral',850],[2,'Aretes Arco',500]]){
    const product=await call('POST','/catalog/products',{name,slug:`aurum-${index}-${stamp}`,description:'Producto ficticio de laboratorio. Imagen sintética, sin oferta comercial.',product_type:index===0?'VARIABLE':'SIMPLE',price,currency:'MXN',published:true,cover_asset_id:asset.id,images:[asset.id],track_stock:false})
    products.push(product)
    if(index===0){await call('POST',`/catalog/products/${product.id}/options`,{name:'Talla',values:['6','7']});product.variants=[];for(const [size,value] of [['6',null],['7',1500]])product.variants.push(await call('POST',`/catalog/products/${product.id}/variants`,{option_values:{Talla:size},sku:`LAB-AURUM-${size}`,price:value,stock:10,cover_asset_id:asset.id}))}
    const current=await call('GET',`/website/sites/${shop.id}`)
    await call('PUT',`/website/sites/${shop.id}/catalog/products/${product.id}`,{included:true,expectedRevision:current.draftRevision})
  }
  const shopRelease=await publish(shop.id,shopPages)
  results.push({key:'aurum-shop',siteId:shop.id,hostname:shop.hostname,pages:shopPages,products,releaseId:shopRelease.id,rendererVersion:shopRelease.manifest.runtime.rendererVersion,formId:shopForm.id})
  for(const [key_,name,type,theme,documents] of [['nimbus','Nimbus Cloud','landing',themes.nimbus,[nimbus()]],['vertice','Vértice Consultores','website',themes.vertice,[vertice()]],['vertice-hidden','Vértice · caso de ocultamiento','website',themes.vertice,[vertice({hidden:true})]]]){
    const created=await site(name,type,`${key_}-${stamp}`,theme),createdPages=await pages(created,documents),release=await publish(created.id,createdPages)
    results.push({key:key_,siteId:created.id,hostname:created.hostname,pages:createdPages,releaseId:release.id,rendererVersion:release.manifest.runtime.rendererVersion})
  }
  const blog=await site('Cuaderno W3','blog',`cuaderno-${stamp}`,themes.vertice),blogPages=await pages(blog,[blogHome()])
  const post=await call('POST','/website/blog/posts',{siteId:blog.id,title:'Una primera nota',slug:'primera-nota',excerpt:'Entrada publicada de laboratorio.'})
  await call('POST',`/website/blog/posts/${post.id}/save-draft`,{builderData:blogPost(),expectedRevision:post.revision??0})
  const blogRelease=await publish(blog.id,blogPages,[post])
  results.push({key:'blog',siteId:blog.id,hostname:blog.hostname,pages:blogPages,postId:post.id,releaseId:blogRelease.id,rendererVersion:blogRelease.manifest.runtime.rendererVersion})
  console.log(`${results.length} demo sites created and activated with the exact candidate runtime`)
}finally{writeFileSync((process.env.RUNLY_WEBSITE_REVIEW_DIR??'.artifacts/website-w3-review')+'/results/demos.json',JSON.stringify({results,image:{synthetic:true,source:'scripts/fixtures/website-w3/aurum-synthetic.png'},commercialPayments:false},null,2))}
