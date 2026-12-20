import {useQuery} from '@tanstack/react-query'
import {useCallback,useMemo} from 'react'
import {companyFetch} from '../lib/companyFetch.js'
import {getApiUrl} from '../lib/runtimeConfig.js'
import {mapWebsiteImages} from '@runly/studio-interchange/website-document'

// Media picked or uploaded in the editor shows through a signed URL; the fragment keeps its file id
// so the stored document holds file:<id> (signed URLs expire and publication only pins file references).
export const markFileUrl=(id,url)=>url?`${url.split('#')[0]}#runly-file=${id}`:url
export const fileRefOf=value=>{const m=/#runly-file=([a-f\d-]{36})$/i.exec(value??'');return m?`file:${m[1]}`:null}

export function usePrivateWebsiteAssets({token,siteId,blocks,document}) {
 const fileRefs=useMemo(()=>{
  const refs=new Set()
  if(document?.blocks)mapWebsiteImages(document,{blocks:blocks.map(block=>({type:block.type,fields:block.fields}))},value=>{if(/^file:[a-f\d-]{36}$/i.test(value))refs.add(value.slice(5));return value})
  return [...refs].sort()
 },[document,blocks])
 const query=useQuery({queryKey:['website-private-assets',siteId,token,fileRefs],enabled:Boolean(token&&siteId),queryFn:async()=>{
  const base=`${getApiUrl()}/website/sites/${siteId}/template-assets`,headers={Authorization:`Bearer ${token}`}
  const response=await companyFetch(base,{headers});if(!response.ok)throw Error('No se pudieron cargar los archivos privados del sitio.')
  const rows=(await response.json()).data
  const privateAssets=await Promise.all(rows.map(async asset=>{
   const image=await companyFetch(`${base}/${asset.id}`,{headers});if(!image.ok)throw Error('Imagen privada no disponible.')
   // Audio/video (up to 64 MB) stays a Blob behind an object URL; images keep their data URL.
   const blob=await image.blob(),kind=/^video\//.test(asset.mime)?'video':/^audio\//.test(asset.mime)?'audio':'image'
   const url=kind!=='image'?URL.createObjectURL(blob):await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=reject;reader.readAsDataURL(blob)})
   return {...asset,kind,url}
  }))
  const privateIds=new Set(rows.map(asset=>asset.id)),publicIds=fileRefs.filter(id=>!privateIds.has(id))
  // General media references keep the normal Files authorization boundary.
  // The template-assets endpoint intentionally covers only site-private imports.
  if(publicIds.length){
   const response=await companyFetch(`${getApiUrl()}/files/batch-signed-urls`,{method:'POST',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify({fileIds:publicIds})})
   if(!response.ok)throw Error('No se pudieron cargar los archivos del documento.')
   const urls=(await response.json()).data??{}
   for(const id of publicIds)if(urls[id])privateAssets.push({id,kind:'image',url:urls[id],name:id})
  }
  return privateAssets
 }})
 const mappings=useMemo(()=>({urls:new Map((query.data??[]).map(a=>[`file:${a.id}`,a.url])),refs:new Map((query.data??[]).map(a=>[a.url,`file:${a.id}`]))}),[query.data])
 const catalog=useCallback(page=>{const known=new Set(blocks.map(b=>b.type));return {blocks:[...blocks.map(b=>({type:b.type,fields:b.fields})),...Object.values(page.blocks).filter(b=>!known.has(b.type)).map(b=>({type:b.type,fields:{}}))]}},[blocks])
 const toView=useCallback(page=>mapWebsiteImages(page,catalog(page),value=>mappings.urls.get(value)??value),[catalog,mappings])
 const toStored=useCallback(page=>mapWebsiteImages(page,catalog(page),value=>mappings.refs.get(value)??fileRefOf(value)??value),[catalog,mappings])
 return {query,source:{list:async()=>query.data??[]},toView,toStored}
}
