// Lab resource ownership (lab hygiene). A lab claims its working folder with a `.runly-lab-owner` marker and removes ONLY
// folders that carry its own marker. Same marker format the Edge labs already write inline.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export const OWNER_FILE = '.runly-lab-owner'

export function claimLabRoot(root, { owner, purpose, ttlMs = 3600000 }) {
  mkdirSync(root, { recursive: true })
  const marker = { owner, purpose, pid: process.pid, project: 'runly', createdAt: new Date().toISOString(), expires: new Date(Date.now() + ttlMs).toISOString() }
  writeFileSync(join(root, OWNER_FILE), JSON.stringify(marker))
  return marker
}

export function readOwner(root) {
  try { return JSON.parse(readFileSync(join(root, OWNER_FILE), 'utf8')) } catch { return null }
}

/** Removes `root` only when it carries a marker written by this process (or `owner` matches) and LAB_KEEP is unset. */
export function releaseLabRoot(root, { owner } = {}) {
  if (process.env.LAB_KEEP || !existsSync(root)) return false
  const m = readOwner(root)
  if (!m || (m.pid !== process.pid && m.owner !== owner)) return false
  rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 400 })
  return true
}
