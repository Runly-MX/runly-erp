// Replace the inherited static BlogIndex placeholder with an editable link.
import assert from 'node:assert/strict'
import {readFileSync,writeFileSync} from 'node:fs'
import {randomBytes} from 'node:crypto'
import {blogHome} from './fixtures/website-w3/demos.mjs'
const file='.artifacts/website-w3-review/results/demos.json',data=JSON.parse(readFileSync(file)),row=data.results.find(row=>row.key==='blog'),lab=JSON.parse(readFileSync('.git/agent-sessions/website-w3-private/lab.json'))
const login=await fetch(`${lab.urls.api}/auth/login`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({identifier:lab.admin.email,password:lab.admin.password})}).then(response=>response.json())
async function call(method,path,body){const response=await fetch(`${lab.urls.api}${path}`,{method,headers:{Authorization:`Bearer ${login.data.access_token}`,'X-Runly-Company-Id':lab.company,'Content-Type':'application/json','Idempotency-Key':`w3-blog-${randomBytes(16).toString('hex')}`},...(body&&{body:JSON.stringify(body)})});const json=await response.json();assert.ok(response.ok,`${response.status}: ${JSON.stringify(json).slice(0,250)}`);return json.data??json}
const page=row.pages[0],draft=await call('GET',`/website/sites/${row.siteId}/pages/${page.id}/draft`)
const saved=await call('PUT',`/website/sites/${row.siteId}/pages/${page.id}/draft`,{document:blogHome(),expectedRevision:draft.revision})
const site=await call('GET',`/website/sites/${row.siteId}`)
const release=await call('POST',`/website/sites/${row.siteId}/releases`,{kind:'builder',baseReleaseId:site.activeReleaseId,expectedDraftRevision:site.draftRevision,expectedPublicationRevision:site.publicationRevision,changes:{publishPageIds:[page.id],publishPostIds:[row.postId],includeThemeAndMenus:true}})
await call('POST',`/website/sites/${row.siteId}/publication/activate`,{releaseId:release.id,expectedDraftRevision:release.draftRevision,expectedPublicationRevision:release.publicationRevision,manifestHash:release.manifestHash})
page.revision=saved.revision;row.previousReleaseId=row.releaseId;row.releaseId=release.id;row.runtime=release.manifest.runtime;row.blogIndex='editable manual link; automatic BlogIndexBlock is an inherited placeholder'
writeFileSync(file,JSON.stringify(data,null,2));console.log('Blog minimal page updated and activated; published post preserved.')
