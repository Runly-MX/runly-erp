// F08 prolonged offline observation (real time only). Samples the running POS process tree and its local store every
// INTERVAL seconds into a JSONL file that survives restarts of this monitor, so a 72 h run can span sessions.
//   node soak-monitor.mjs sample <exe-name> <store.db> <out.jsonl> [intervalSeconds=60]   (runs until stopped)
//   node soak-monitor.mjs report <out.jsonl>                                              (verdict from what was recorded)
// It never simulates elapsed time: the report states the real span between the first and last sample and any gap.
import { appendFileSync, existsSync, readFileSync, statSync } from 'node:fs'
import { execFileSync } from 'node:child_process'

const [mode, a, b, c, d] = process.argv.slice(2)
const sizeOf = (f) => (existsSync(f) ? statSync(f).size : 0)

function procs(name) {
  const ps = `Get-Process -Name '${name.replace(/\.exe$/i, '')}' -ErrorAction SilentlyContinue | ForEach-Object { '{0},{1},{2}' -f $_.Id, $_.WorkingSet64, $_.HandleCount }`
  const out = execFileSync('powershell', ['-NoProfile', '-Command', ps], { encoding: 'utf8' }).trim()
  return out ? out.split(/\r?\n/).map((l) => l.split(',').map(Number)) : []
}

if (mode === 'sample') {
  const [name, store, out, every] = [a, b, c, Number(d ?? 60)]
  if (!name || !store || !out) throw new Error('usage: sample <exe-name> <store.db> <out.jsonl> [intervalSeconds]')
  for (;;) {
    const p = procs(name)
    appendFileSync(out, JSON.stringify({ at: new Date().toISOString(), running: p.length, rssMb: Math.round(p.reduce((s, x) => s + x[1], 0) / 1048576), handles: p.reduce((s, x) => s + x[2], 0), storeBytes: sizeOf(store), walBytes: sizeOf(`${store}-wal`) }) + '\n')
    await new Promise((r) => setTimeout(r, every * 1000))
  }
} else if (mode === 'report') {
  const rows = readFileSync(a, 'utf8').trim().split('\n').map((l) => JSON.parse(l))
  if (rows.length < 2) throw new Error('need at least two samples')
  const t = rows.map((r) => Date.parse(r.at))
  const gaps = t.slice(1).map((x, i) => x - t[i])
  const median = [...gaps].sort((x, y) => x - y)[Math.floor(gaps.length / 2)]
  const bigGaps = gaps.filter((g) => g > median * 3).length
  const head = (k) => rows.slice(0, Math.max(1, Math.floor(rows.length / 10))).reduce((s, r) => s + r[k], 0) / Math.max(1, Math.floor(rows.length / 10))
  const tail = (k) => { const n = Math.max(1, Math.floor(rows.length / 10)); return rows.slice(-n).reduce((s, r) => s + r[k], 0) / n }
  const hours = (t.at(-1) - t[0]) / 3600000
  const down = rows.filter((r) => r.running === 0).length
  const growth = { rssMb: tail('rssMb') / Math.max(1, head('rssMb')), handles: tail('handles') / Math.max(1, head('handles')), storeBytes: tail('storeBytes') / Math.max(1, head('storeBytes')), walBytes: tail('walBytes') }
  console.log(JSON.stringify({ samples: rows.length, realHours: Number(hours.toFixed(2)), reached72h: hours >= 72, gapsOver3xMedian: bigGaps, samplesWithProcessDown: down, growth }, null, 1))
} else {
  console.log('usage: sample | report')
}
