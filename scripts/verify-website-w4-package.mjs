import assert from 'node:assert/strict'
import {readFileSync,writeFileSync,mkdirSync,realpathSync} from 'node:fs'
import {createRequire} from 'node:module'
import {createHash} from 'node:crypto'
import {join,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {execFileSync} from 'node:child_process'
const folder=resolve('.artifacts/website-w4-review'),consumer=join(folder,'package/consumer'),requireConsumer=createRequire(join(consumer,'package.json'))
const pkgRoot=realpathSync(join(consumer,'node_modules/@raulbellosom/atlas-web-builder')),pkg=JSON.parse(readFileSync(join(pkgRoot,'package.json')))
const sha=value=>createHash('sha256').update(value).digest('hex')
const archive=join(folder,'package/raulbellosom-atlas-web-builder-0.13.0.tgz')
const cjs=requireConsumer('@raulbellosom/atlas-web-builder'),esm=await import(pathToFileURL(join(pkgRoot,'dist/atlas-web-builder.js')).href)
assert.equal(pkg.version,'0.13.0');assert.equal(cjs.version,pkg.version);assert.equal(esm.version,pkg.version)
const React=requireConsumer('react'),{renderToString}=requireConsumer('react-dom/server')
// W4 surface: new elements, motion props and a bound card rendered through the public DataScopeContext.
const document={schemaVersion:1,id:'consumer-proof',slug:'/',title:'Consumidor aislado',visibility:'public',seo:{},regions:{main:{id:'main',children:['heading','cta','shape','rule','card']}},blocks:{heading:{id:'heading',type:'TextElementBlock',props:{text:'Paquete instalado sin alias',tag:'h1',textStyle:'heading',mobileFontSize:28,_scrollProgress:{effect:'fade',intensity:0.5}}},cta:{id:'cta',type:'ButtonElementBlock',props:{label:'Consultar',href:'/consulta',buttonVariant:'outline',_hover:{lift:4}}},shape:{id:'shape',type:'ShapeElementBlock',props:{shape:'circle'}},rule:{id:'rule',type:'DividerElementBlock',props:{}},card:{id:'card',type:'TextElementBlock',props:{text:'sin vincular',_bind:{field:'title'}}}}}
const html=renderToString(React.createElement(cjs.DataScopeContext.Provider,{value:{values:{title:'Producto real'}}},React.createElement(cjs.AtlasWebBuilderProvider,{blocks:cjs.baseBlocks},React.createElement(cjs.AtlasWebRenderer,{page:document}))))
assert.ok(html.includes('Paquete instalado sin alias'));assert.ok(html.includes('href="/consulta"'));assert.ok(html.includes('data-scroll-progress'));assert.ok(html.includes('Producto real')&&!html.includes('sin vincular'));assert.ok(html.includes('<hr'))
const {build}=createRequire(resolve('apps/api/package.json'))('esbuild')
const entry=`import React from 'react';import{hydrateRoot}from'react-dom/client';import{AtlasWebBuilderProvider,AtlasWebRenderer,baseBlocks}from'@raulbellosom/atlas-web-builder';import'@raulbellosom/atlas-web-builder/styles';hydrateRoot(document.getElementById('root'),React.createElement(AtlasWebBuilderProvider,{blocks:baseBlocks},React.createElement(AtlasWebRenderer,{page:${JSON.stringify(document)}})));`
const built=await build({absWorkingDir:consumer,stdin:{contents:entry,resolveDir:consumer,sourcefile:'entry.jsx'},bundle:true,write:false,outfile:'consumer.js',platform:'browser',format:'esm',minify:true,jsx:'automatic',metafile:true,define:{'process.env.NODE_ENV':'"production"'}})
assert.ok(Object.keys(built.metafile.inputs).some(path=>path.includes('atlas-web-builder')&&path.endsWith('dist/atlas-web-builder.js')))
const target=join(folder,'package/normal-consumer');mkdirSync(target,{recursive:true})
for(const file of built.outputFiles)writeFileSync(join(target,file.path.endsWith('.css')?'consumer.css':'consumer.js'),file.contents)
writeFileSync(join(target,'index.html'),`<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="consumer.css"><title>Consumidor normal 0.13.0</title></head><body><div id="root">${html}</div><script type="module" src="consumer.js"></script></body></html>`)
const sourceFiles=Object.fromEntries(['dist/atlas-web-builder.js','dist/atlas-web-builder.cjs','dist/style.css'].map(file=>[file,sha(readFileSync(join(pkgRoot,file)))]))
const dependencyDiff=execFileSync('git',['diff','--name-only','--','package.json','pnpm-lock.yaml','apps/api/package.json','apps/desktop/package.json','packages/website-blocks/package.json'],{encoding:'utf8'}).trim()
assert.equal(dependencyDiff,'','Normal workspace dependency manifests and lockfile must remain unchanged')
const logBytes=readFileSync(join(folder,'results/isolated-install-final.log'))
const consumerInstaller=logBytes.toString(logBytes[0]===255?'utf16le':'utf8').match(/using pnpm v([^\s]+)/)?.[1]??'unrecorded'
const result={atlasVersion:pkg.version,atlasRevision:execFileSync('git',['-C','../atlas-web-builder','rev-parse','HEAD'],{encoding:'utf8'}).trim(),tarballSha256:sha(readFileSync(archive)),installedFiles:sourceFiles,reactVersion:React.version,nodeVersion:process.version,packageManager:execFileSync('pnpm.cmd',['--version'],{encoding:'utf8',shell:true}).trim(),consumerInstaller,esm:true,cjs:true,ssr:true,normalBrowserBundle:true,aliasesUsed:false,mainLockfileChanged:Boolean(dependencyDiff),normalProductionPins:{api:createRequire(resolve('apps/api/package.json'))('@raulbellosom/atlas-web-builder/package.json').version,editor:createRequire(resolve('apps/desktop/package.json'))('@raulbellosom/atlas-web-builder/package.json').version}}
writeFileSync(join(folder,'results/package-proof.json'),JSON.stringify(result,null,2))
console.log(JSON.stringify(result))
