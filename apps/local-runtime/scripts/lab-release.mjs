// F02-F: isolated release passes for the labs. The release-lab build (scripts/build-pos.mjs lab) accepts a data
// directory only inside a folder marked .runly-lab-owner, so each run gets its own marked folder: no shared
// %LOCALAPPDATA% identifier folder, no collision with another session's lab, and cleanup removes only this run's.
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createServer } from 'node:net'
import { preflightOrExit } from './lab-preflight.mjs'

export async function freeLabPort() {
  const server=createServer()
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve)})
  const port=server.address().port
  await new Promise((resolve,reject)=>server.close((err)=>err?reject(err):resolve()))
  return port
}

export const RELEASE_LAB_EXE = resolve('apps/local-runtime/src-tauri/target-pos-lab/release/runly_local_runtime.exe')

/** F04-E: refuses a release-lab binary older than the code or schema before any lab step runs. */
export function requireReleaseLab() { return preflightOrExit(RELEASE_LAB_EXE, { kind: 'release-lab' }) }

export function releaseRun(lab) {
  // LAB_SKIP_RELEASE runs no release pass, so it needs no release binary.
  if (!process.env.LAB_SKIP_RELEASE) requireReleaseLab()
  const root = join(tmpdir(), `runly-${lab}-release-${process.pid}-${randomUUID().slice(0, 8)}`)
  const data = join(root, 'data')
  // Tauri creates the identifier folder on start, empty when the data dir is overridden.
  const appDir = join(process.env.LOCALAPPDATA ?? tmpdir(), 'mx.runly.pos.lab')
  const appDirExisted = existsSync(appDir)
  return {
    root, data,
    env: { RUNLY_LR_DATA_DIR: data, WEBVIEW2_USER_DATA_FOLDER: join(root, 'wv2') },
    /** Marks the run folder and copies a debug terminal's store into it. */
    prepare(from) {
      mkdirSync(root, { recursive: true })
      writeFileSync(join(root, '.runly-lab-owner'), JSON.stringify({ owner: `apps/local-runtime/scripts/${lab}.mjs`, pid: process.pid, createdAt: new Date().toISOString() }))
      cpSync(from, data, { recursive: true })
    },
    cleanup() {
      if (existsSync(join(root, '.runly-lab-owner'))) rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 400 })
      if (!appDirExisted && existsSync(appDir) && readdirSync(appDir).length === 0) rmSync(appDir, { recursive: true })
    },
  }
}
