// W5 package proof: the exact Atlas 0.14.0 tgz installed in an isolated consumer (no alias) renders binding v2 on the
// server (typed values, formats, fallbacks, conditional visibility) and the workspace dependency manifests stay untouched.
import assert from 'node:assert/strict'
import {readFileSync,writeFileSync,realpathSync} from 'node:fs'
import {createRequire} from 'node:module'
import {createHash} from 'node:crypto'
import {join,resolve} from 'node:path'
import {execFileSync} from 'node:child_process'
const folder=resolve('.artifacts/website-w5-review'),consumer=join(folder,'package/consumer'),requireConsumer=createRequire(join(consumer,'package.json'))
const pkgRoot=realpathSync(join(consumer,'node_modules/@raulbellosom/atlas-web-builder')),pkg=JSON.parse(readFileSync(join(pkgRoot,'package.json')))
const sha=value=>createHash('sha256').update(value).digest('hex')
const archive=join(folder,'package/raulbellosom-atlas-web-builder-0.14.0.tgz')
const atlas=requireConsumer('@raulbellosom/atlas-web-builder')
assert.equal(pkg.version,'0.14.0');assert.equal(atlas.version,'0.14.0')
assert.equal(atlas.universalProps?._bind?.keys?.fallback?.type??atlas.UNIVERSAL_PROPS?._bind?.keys?.fallback?.type,'text')
const React=requireConsumer('react'),{renderToString}=requireConsumer('react-dom/server')
const t=(id,props)=>({id,type:'TextElementBlock',props:{tag:'p',text:'diseño',...props}})
const document={schemaVersion:1,id:'w5-proof',slug:'/',title:'Prueba W5',visibility:'public',seo:{},regions:{main:{id:'main',children:['name','price','was','badge','brand','missing']}},blocks:{
  name:t('name',{_bind:{field:'title'}}),
  price:t('price',{_bind:{field:'price',format:'currency'}}),
  was:t('was',{_bind:{field:'compareAtPrice'},_showIf:{flag:'onSale'}}),
  badge:t('badge',{text:'Agotado',_showIf:{flag:'inStock',equals:false}}),
  brand:t('brand',{_bind:{field:'brand',fallback:'Taller propio'}}),
  missing:t('missing',{_bind:{field:'description'}}),
}}
const scope={source:'product',values:{title:'Anillo de prueba',price:{amount:1200,currency:'MXN',text:'$1,200.00'},compareAtPrice:{amount:1500,currency:'MXN',text:'$1,500.00'},brand:null,description:null},flags:{onSale:true,inStock:true}}
const html=renderToString(React.createElement(atlas.DataScopeContext.Provider,{value:scope},React.createElement(atlas.AtlasWebBuilderProvider,{blocks:atlas.baseBlocks},React.createElement(atlas.AtlasWebRenderer,{page:document}))))
for(const text of ['Anillo de prueba','$1,200.00','$1,500.00','Taller propio'])assert.ok(html.includes(text),text)
assert.ok(!html.includes('Agotado'),'condition hides the badge while in stock')
assert.ok(!html.includes('diseño'),'a bound element without data is hidden, never shows design text')
const dependencyDiff=execFileSync('git',['diff','HEAD','--name-only','--','package.json','pnpm-lock.yaml','apps/api/package.json','apps/desktop/package.json','packages/website-blocks/package.json'],{encoding:'utf8'}).trim()
assert.equal(dependencyDiff,'','Normal workspace dependency manifests and lockfile must remain unchanged')
const result={atlasVersion:pkg.version,atlasRevision:execFileSync('git',['-C','../atlas-web-builder','rev-parse','HEAD'],{encoding:'utf8'}).trim(),tarballSha256:sha(readFileSync(archive)),
  installedFiles:Object.fromEntries(['dist/atlas-web-builder.js','dist/atlas-web-builder.cjs','dist/style.css'].map(file=>[file,sha(readFileSync(join(pkgRoot,file)))])),
  reactVersion:React.version,nodeVersion:process.version,ssrBindingV2:'passed',normalPinUnchanged:true}
writeFileSync(join(folder,'results/package-proof.json'),JSON.stringify(result,null,2))
console.log(JSON.stringify(result))
