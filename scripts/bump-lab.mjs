// Runly Bump private lab (F06-AFI-A). See scripts/lib/bump-lab.mjs.
//   node scripts/bump-lab.mjs prepare [--api=http://localhost:4090] [--web=http://localhost:5290]
//        writes .e2e/bump-lab/identity.json and prints how to start the private pair
//   node scripts/bump-lab.mjs config      writes apps/desktop/dist/runtime-config.js for the lab (run after every build)
//   node scripts/bump-lab.mjs check       network preflight against the running pair, without signing in
import { writeFileSync } from 'node:fs'
import { bumpLabPreflight, loadIdentity, prepareIdentity, runtimeConfigSource } from './lib/bump-lab.mjs'

const arg = (n, d) => process.argv.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3) ?? d
const cmd = process.argv[2]
try {
  if (cmd === 'prepare') {
    const id = prepareIdentity({ api: arg('api', 'http://localhost:4090'), web: arg('web', 'http://localhost:5290') })
    const port = (u) => new URL(u).port
    console.log(`Identidad ${id.labId} (API ${id.api}, web ${id.web}, base ${id.db}, empresa E2E).`)
    console.log(`API:  RUNLY_LAB_ID=${id.labId} RUNLY_API_PORT=${port(id.api)} GAMES_WS_ALLOWED_ORIGINS=${id.web} node apps/api/src/index.js`)
    console.log(`Web:  cd apps/desktop && pnpm build:web && node ../../scripts/bump-lab.mjs config && npx vite preview --port ${port(id.web)} --strictPort`)
  } else if (cmd === 'config') {
    const id = loadIdentity()
    writeFileSync(new URL('../apps/desktop/dist/runtime-config.js', import.meta.url), runtimeConfigSource(id))
    console.log(`runtime-config.js -> ${id.api} (${id.labId})`)
  } else if (cmd === 'check') {
    const lab = await bumpLabPreflight()
    console.log(`Preflight correcto: ${lab.identity.web} -> ${lab.identity.api}, laboratorio ${lab.identity.labId}, base ${lab.identity.db}.`)
  } else {
    console.log('Uso: node scripts/bump-lab.mjs prepare|config|check'); process.exitCode = 2
  }
} catch (e) {
  console.error(e.name === 'LabRefused' ? e.message : e); process.exitCode = 1
}
