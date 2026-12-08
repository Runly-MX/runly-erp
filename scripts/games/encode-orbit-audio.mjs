// MP3 fallback of the Orbit sounds (browsers without Ogg Vorbis, older Safari/iOS), encoded from the package WAV masters
// with the ffmpeg.wasm core already installed in node_modules (an offline tool: nothing of it ships).
//   node scripts/games/encode-orbit-audio.mjs <package folder>
// Writes apps/desktop/src/assets/games/orbit/audio/<name>.mp3 for every <name>.ogg there. Mono; 96 kbps effects,
// 64 kbps ambience loops.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'

const pkg = process.argv[2]
if (!pkg) { console.error('usage: node scripts/games/encode-orbit-audio.mjs <package folder>'); process.exit(1) }
const out = resolve('apps/desktop/src/assets/games/orbit/audio')
const coreDir = join(createRequire(resolve('apps/desktop/package.json')).resolve('@ffmpeg/core'), '..', '..', 'esm')
globalThis.self = globalThis; globalThis.self.location = { href: 'file:///' } // web build: it needs a worker-like scope
const { default: createFFmpegCore } = await import(pathToFileURL(join(coreDir, 'ffmpeg-core.js')).href)
const core = await createFFmpegCore({ wasmBinary: readFileSync(join(coreDir, 'ffmpeg-core.wasm')), print: () => {}, printErr: () => {} })
for (const name of readdirSync(out).filter((f) => f.endsWith('.ogg')).map((f) => f.slice(0, -4))) {
  core.FS.writeFile('in.wav', readFileSync(join(pkg, 'audio', 'source', `${name}.wav`)))
  core.exec('-y', '-i', 'in.wav', '-ac', '1', '-c:a', 'libmp3lame', '-b:a', name.startsWith('ambient') ? '64k' : '96k', 'out.mp3')
  core.reset?.()
  const bytes = core.FS.readFile('out.mp3')
  writeFileSync(join(out, `${name}.mp3`), bytes)
  console.log(`${name}.mp3 ${bytes.length} B`)
}
