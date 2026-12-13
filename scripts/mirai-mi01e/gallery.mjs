import {readdir,readFile,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
const root=resolve('.git/agent-sessions/mi01e-review'),files=(await readdir(root)).filter(p=>p.endsWith('.png')).sort(),items=[];
for(const path of files){const data=await readFile(resolve(root,path));items.push({path,bytes:data.length,sha256:createHash('sha256').update(data).digest('hex')});}
const duplicates=items.filter((x,i)=>items.findIndex(y=>y.sha256===x.sha256)!==i).map(x=>({path:x.path,identicalTo:items.find(y=>y.sha256===x.sha256).path,reason:x.path==='16-reopened-conversation.png'&&items.find(y=>y.sha256===x.sha256).path==='13-home-results.png'?'Expected identical retained first page before/after reload: persistence verification, not two different simulation outcomes':null}));
const unexpectedDuplicates=duplicates.filter(x=>!x.reason);
assert.ok(items.length-duplicates.length>=20);assert.equal(unexpectedDuplicates.length,0,`unexpected duplicate captures: ${unexpectedDuplicates.map(x=>x.path).join(',')}`);
const manifest={kind:'actual native frontend captures, synthetic local lab, production Vite build; no commercial inference',items,duplicates,unexpectedDuplicates};
await writeFile(resolve(root,'manifest.json'),JSON.stringify(manifest,null,2)+'\n');
await writeFile('docs/mirai-3/evidence/mi01e-visual.json',JSON.stringify(manifest,null,2)+'\n');
await writeFile(resolve(root,'index.html'),`<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>RUNLY MIRAI — MI01-E</title><style>body{font:16px system-ui;background:#0b1220;color:#e2e8f0;margin:24px}main{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:24px}img{width:100%;height:320px;object-fit:contain;background:#172033}figure{margin:0}a{color:#7dd3fc}code{overflow-wrap:anywhere;font-size:11px}</style><h1>MI01-E · evidencia de integración</h1><p>Capturas reales del laboratorio sintético sobre el build de producción. Proveedores HTTP simulados. WebKit de escritorio no acredita Safari físico. Abrir una imagen para revisar el resultado.</p><main>${items.map(x=>`<figure><a href="${x.path}"><img src="${x.path}" loading="lazy" alt="${x.path.replace('.png','')}"></a><figcaption>${x.path}<br><code>${x.sha256}</code></figcaption></figure>`).join('')}</main></html>`);
console.log(JSON.stringify({captures:items.length,duplicates:duplicates.length,bytes:items.reduce((n,x)=>n+x.bytes,0)}));
