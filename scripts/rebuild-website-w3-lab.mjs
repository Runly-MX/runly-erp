import {readFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import {join,resolve,sep,basename} from 'node:path'
import {pathToFileURL} from 'node:url'
const lab=JSON.parse(readFileSync((process.env.RUNLY_WEBSITE_PRIVATE_DIR??'.git/agent-sessions/website-w3-private')+'/lab.json','utf8'))
const directory=resolve(lab.directory),parent=resolve('.artifacts/studio')
if(!directory.toLowerCase().startsWith((parent+sep).toLowerCase())||!/^runly-studio-e2e-[a-f0-9]+$/.test(basename(directory)))throw Error('LAB_OUTPUT_SCOPE')
const env=Object.fromEntries(readFileSync(join(directory,'test.env'),'utf8').split(/\r?\n/).filter(line=>line.includes('=')).map(line=>[line.slice(0,line.indexOf('=')),line.slice(line.indexOf('=')+1)]))
for(const key of Object.keys(process.env))if(key.startsWith('VITE_'))delete process.env[key]
const require=createRequire(resolve('apps/desktop/package.json')),{build}=await import(pathToFileURL(require.resolve('vite')).href)
await build({base:'/',root:resolve('apps/desktop'),configFile:resolve('apps/desktop/vite.config.js'),envDir:directory,logLevel:'error',define:{'import.meta.env.VITE_RUNLY_API_URL':JSON.stringify(lab.urls.api),'import.meta.env.VITE_SUPABASE_URL':JSON.stringify(lab.urls.kong),'import.meta.env.VITE_SUPABASE_ANON_KEY':JSON.stringify(env.SUPABASE_ANON_KEY)},build:{outDir:join(directory,'web'),emptyOutDir:true}})
console.log('Owned Website lab frontend rebuilt from the installed tarball.')
