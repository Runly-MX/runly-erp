// F06-P comparison sheets: every capture present in both the F06 "before" set and the F06-P "after" set, side by side in
// one PNG per state (rendered with Playwright from local files), plus a ZIP to share. Emulated browser captures, never a
// physical-device result.
//   node scripts/bump-f06p-compare.mjs [--before=.e2e/shots/runly-bump-f06/captures] [--after=.e2e/shots/runly-bump-f06p/after]
import { chromium } from 'playwright'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'

const arg = (n, d) => process.argv.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3) ?? d
const BEFORE = resolve(arg('before', '.e2e/shots/runly-bump-f06/captures'))
const AFTER = resolve(arg('after', '.e2e/shots/runly-bump-f06p/after'))
const OUT = resolve(arg('out', '.e2e/shots/runly-bump-f06p/compare'))
// The states F06-P changes: matches, collapses, lobby, reconnecting, menu, settings and the catalog card.
const PICK = new RegExp(`-(${arg('pick', '01|02|06|10|11|12|13|14|15|16|17|22|23|24|27|28')})-`)

const names = readdirSync(AFTER).filter((f) => f.endsWith('.png') && PICK.test(f) && existsSync(join(BEFORE, f)))
rmSync(OUT, { recursive: true, force: true }); mkdirSync(OUT, { recursive: true })
const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } })
for (const f of names) {
  // Inline data URIs: a page set with setContent cannot load file:// images.
  const img = (dir) => `data:image/png;base64,${readFileSync(join(dir, f)).toString('base64')}`
  await page.setContent(`<body style="margin:0;background:#0b1020;color:#edf6ff;font:600 16px system-ui">
    <div style="display:flex;gap:16px;padding:16px;align-items:flex-start">
      <figure style="margin:0;flex:1"><figcaption>${arg('before-label', 'Antes (F06)')}</figcaption><img src="${img(BEFORE)}" style="width:100%"></figure>
      <figure style="margin:0;flex:1"><figcaption>${arg('after-label', 'Después (F06-P)')}</figcaption><img src="${img(AFTER)}" style="width:100%"></figure>
    </div><p style="padding:0 16px 16px;margin:0;font-weight:400">${f}</p></body>`)
  await page.waitForFunction(() => [...document.images].every((i) => i.complete))
  await page.screenshot({ path: join(OUT, f), fullPage: true })
}
await browser.close()
execFileSync('tar', ['-a', '-c', '-f', `${relative('.', OUT)}.zip`, '-C', relative('.', OUT), '.'])
console.log(`${names.length} comparison sheets in ${OUT} (+ .zip)`)
