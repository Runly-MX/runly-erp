// Publish the SAME saved documents against the final exact-package runtime.
import assert from 'node:assert/strict'
import {readFileSync,writeFileSync} from 'node:fs'
import {randomBytes} from 'node:crypto'
const path='.artifacts/website-w3-review/results/demos.json',data=JSON.parse(readFileSync(path)),lab=JSON.parse(readFileSync('.git/agent-sessions/website-w3-private/lab.json'))
const login=await fetch(`${lab.urls.api}/auth/login`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({identifier:lab.admin.email,password:lab.admin.password})}).then(response=>response.json())
async function call(method,path,body){const response=await fetch(`${lab.urls.api}${path}`,{method,headers:{Authorization:`Bearer ${login.data.access_token}`,'X-Runly-Company-Id':lab.company,'Content-Type':'application/json','Idempotency-Key':`w3-final-${randomBytes(16).toString('hex')}`},...(body&&{body:JSON.stringify(body)})});const json=await response.json();assert.ok(response.ok,`${response.status}: ${JSON.stringify(json).slice(0,250)}`);return json.data??json}
for(const row of data.results){
  const site=await call('GET',`/website/sites/${row.siteId}`)
  const release=await call('POST',`/website/sites/${row.siteId}/releases`,{kind:'builder',baseReleaseId:site.activeReleaseId,expectedDraftRevision:site.draftRevision,expectedPublicationRevision:site.publicationRevision,changes:{publishPageIds:row.pages.map(page=>page.id),publishPostIds:row.postId?[row.postId]:[],includeThemeAndMenus:true}})
  await call('POST',`/website/sites/${row.siteId}/publication/activate`,{releaseId:release.id,expectedDraftRevision:release.draftRevision,expectedPublicationRevision:release.publicationRevision,manifestHash:release.manifestHash})
  row.previousReleaseId=row.releaseId;row.releaseId=release.id;row.runtime=release.manifest.runtime
}
writeFileSync(path,JSON.stringify(data,null,2));console.log('All six final releases sealed against the final candidate without editing page content.')
