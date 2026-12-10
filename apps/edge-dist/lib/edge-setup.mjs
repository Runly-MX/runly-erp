// F03-E: first-run setup of a native Runly Edge (served only on the loopback administration port).
// Steps are resumable: each one records what became durable in setup-state.json, and each underlying CLI command
// is itself idempotent or refuses to run twice (bootstrap resumes, restore refuses a non-empty target).
//   GET  state                                   where the setup is, what this machine offers
//   POST recovery-key {privatePath}              generates the backup recovery key; private half goes OUTSIDE the server
//   POST recovery-key {publicPath}               or imports the public half of an existing recovery key
//   POST custody {path}                          where the root custody file is written (outside the data directory)
//   POST permanent {...establishment, identifier, password}
//   POST hybrid {centralUrl, caPath?, linkCode, companyId, outletId, name, identifier, password, profileId}
//   POST restore {backupPath, recoveryPath, custodyPath}
//   POST storage {dir, everyHours, keep}         scheduled backups (also used later from the admin center)
//   POST finish                                  starts the Edge
import { copyFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { readJson, writeJson, freeBytes } from './edge-supervisor-util.mjs'

const bad = (status, code, error) => ({ status, body: { ok: false, code, error } })
const inside = (child, parent) => { const r = relative(resolve(parent), resolve(child)); return !r || (!r.startsWith('..') && !isAbsolute(r)) }

export function createSetup({ D, cli, config, schemaGate, onDone, lan, log, applyShim }) {
  const state = () => readJson(D.setupState, { v: 1, steps: {} })
  const mark = (step, info = {}) => { const s = state(); s.steps[step] = { at: Date.now(), ...info }; writeJson(D.setupState, s); log(`setup ${step}`) }
  const external = (p, what) => {
    if (!p || !isAbsolute(p)) return `Indique una ruta completa para ${what}.`
    if (inside(p, D.data)) return `${what[0].toUpperCase()}${what.slice(1)} no puede quedar dentro de los datos del servidor: si el equipo se pierde, se pierde con él.`
    return null
  }
  const identityDone = () => existsSync(join(D.edge, 'edge.json'))
  const ensureSchema = async () => { const g = await schemaGate({ allowFresh: true }); if (!g.ok) throw Object.assign(new Error(g.detail ?? g.code), { code: g.code }); return g }

  const steps = {
    async 'GET state'() {
      const s = state(), c = config()
      return { body: { ok: true, steps: s.steps, identity: identityDone(), done: !!s.steps.finish, hasRecoveryKey: existsSync(D.recoveryPub), custodyPath: s.steps.custody?.path ?? null,
        backup: c.backup, edgePort: c.edgePort, lan: lan(), freeBytes: freeBytes(D.data) } }
    },
    async 'POST recovery-key'(b) {
      if (b.publicPath) {
        const pub = readJson(b.publicPath)
        if (!pub?.kid || !pub?.publicKey) return bad(400, 'RECOVERY_KEY_INVALID', 'El archivo no es la parte pública de una clave de recuperación de Runly Edge.')
        copyFileSync(b.publicPath, D.recoveryPub); mark('recoveryKey', { kid: pub.kid, imported: true })
        return { body: { ok: true, kid: pub.kid, imported: true } }
      }
      const e = external(b.privatePath, 'la clave de recuperación'); if (e) return bad(400, 'PATH_NOT_EXTERNAL', e)
      if (existsSync(D.recoveryPub) && !b.replace) return bad(409, 'RECOVERY_KEY_EXISTS', 'Ya hay una clave de recuperación configurada.')
      const tmpPub = `${D.recoveryPub}.new`; rmSync(tmpPub, { force: true })
      const r = await cli(['recovery-keygen', '--out', b.privatePath, '--public', tmpPub])
      if (!r.ok) return bad(400, r.code ?? 'RECOVERY_KEYGEN_FAILED', r.code === 'FILE_EXISTS' ? 'Ya existe un archivo en esa ruta; elija otra.' : (r.error ?? 'No se pudo generar la clave.'))
      copyFileSync(tmpPub, D.recoveryPub); rmSync(tmpPub, { force: true })
      mark('recoveryKey', { kid: r.kid, privatePath: b.privatePath })
      return { body: { ok: true, kid: r.kid, privatePath: b.privatePath } }
    },
    async 'POST custody'(b) {
      const e = external(b.path, 'la custodia raíz'); if (e) return bad(400, 'PATH_NOT_EXTERNAL', e)
      if (identityDone()) return bad(409, 'ALREADY_INITIALIZED', 'La identidad ya existe; la custodia ya fue escrita.')
      try { mkdirSync(join(b.path, '..'), { recursive: true }); writeFileSync(`${b.path}.probe`, 'x'); rmSync(`${b.path}.probe`) } catch { return bad(400, 'PATH_NOT_WRITABLE', 'No se puede escribir en esa ruta (¿la unidad está conectada?).') }
      mark('custody', { path: b.path }); return { body: { ok: true, path: b.path } }
    },
    async 'POST permanent'(b) {
      const custody = state().steps.custody?.path; if (!custody) return bad(409, 'CUSTODY_REQUIRED', 'Primero indique dónde guardar la custodia raíz.')
      if (String(b.password ?? '').length < 10) return bad(400, 'WEAK_PASSWORD', 'La contraseña debe tener al menos 10 caracteres.')
      await ensureSchema()
      const r = await cli(['bootstrap', '--data', D.edge, '--custody', custody, '--company-name', b.companyName ?? '', '--outlet-name', b.outletName ?? '', '--admin-name', b.adminName ?? '', '--admin-email', b.adminEmail ?? '', '--identifier', b.identifier ?? '', '--currency', b.currency ?? 'MXN', '--tax', String(b.tax ?? 16)], `${b.password}\n`)
      if (!r.ok) return bad(400, r.code ?? 'BOOTSTRAP_FAILED', r.error ?? 'No se pudo crear el establecimiento.')
      mark('identity', { mode: 'PERMANENT', edgeId: r.edgeId, fingerprint: r.fingerprint, resumed: !!r.already })
      return { body: { ok: true, mode: 'PERMANENT', edgeId: r.edgeId, fingerprint: r.fingerprint } }
    },
    async 'POST hybrid'(b) {
      const custody = state().steps.custody?.path; if (!custody) return bad(409, 'CUSTODY_REQUIRED', 'Primero indique dónde guardar la custodia raíz.')
      if (String(b.password ?? '').length < 10) return bad(400, 'WEAK_PASSWORD', 'La contraseña debe tener al menos 10 caracteres.')
      if (!/^https:\/\//.test(b.centralUrl ?? '')) return bad(400, 'CENTRAL_URL_INVALID', 'La dirección de la instancia central debe empezar con https://.')
      await ensureSchema()
      if (!identityDone()) {
        const r = await cli(['init', '--data', D.edge, '--custody', custody, '--company', b.companyId ?? '', '--outlet', b.outletId ?? '', '--name', b.name ?? '', '--mode', 'hybrid'])
        if (!r.ok) return bad(400, r.code ?? 'INIT_FAILED', r.error ?? 'No se pudo crear la identidad.')
        const a = await cli(['add-admin', '--data', D.edge, '--identifier', b.identifier ?? '', '--profile', b.profileId ?? ''], `${b.password}\n`)
        if (!a.ok) return bad(400, a.code ?? 'ADMIN_FAILED', a.error ?? 'No se pudo registrar al administrador.')
        mark('identity', { mode: 'HYBRID', edgeId: r.edgeId, fingerprint: r.fingerprint })
      }
      const l = await cli(['link', '--data', D.edge, '--url', b.centralUrl, ...(b.caPath ? ['--ca', b.caPath] : []), '--code', b.linkCode ?? ''])
      if (!l.ok) return bad(400, l.code ?? 'LINK_FAILED', l.code === 'ENROLLMENT_INVALID' ? 'El código de vinculación no es válido o ya se usó. Genere uno nuevo en la instancia central.' : (l.error ?? 'No se pudo vincular.'))
      mark('link', { linkState: l.linkState, fingerprint: l.fingerprint })
      return { body: { ok: true, mode: 'HYBRID', linkState: l.linkState, fingerprint: l.fingerprint } }
    },
    async 'POST restore'(b) {
      for (const [p, w] of [[b.recoveryPath, 'la clave de recuperación'], [b.custodyPath, 'la custodia raíz']]) { const e = external(p, w); if (e) return bad(400, 'PATH_NOT_EXTERNAL', e) }
      if (!b.backupPath || !existsSync(b.backupPath)) return bad(400, 'BACKUP_NOT_FOUND', 'No se encontró el respaldo indicado.')
      if (identityDone()) return bad(409, 'ALREADY_INITIALIZED', 'Este servidor ya tiene una identidad; la restauración solo se hace en un servidor nuevo.')
      // The database must be empty: pg_restore brings the backup's own schema (stand-in schemas included), migrated
      // afterwards if it is older. Roles are cluster-wide, never in a dump: created first; the idempotent shim runs again after.
      applyShim('roles')
      const r = await cli(['restore', '--data', D.edge, '--backup', b.backupPath, '--recovery', b.recoveryPath, '--custody', b.custodyPath])
      if (!r.ok) return bad(400, r.code ?? 'RESTORE_FAILED', r.error ?? 'No se pudo restaurar.')
      applyShim('all')
      writeJson(join(D.upgrade, 'pending.json'), { restored: true, at: Date.now(), backupId: r.backupId })
      const g = await schemaGate({ allowFresh: false })
      if (!g.ok) return bad(409, g.code, g.detail)
      mark('custody', { path: b.custodyPath }); mark('identity', { mode: r.replacement ? 'HYBRID' : 'PERMANENT', restored: true, restoreId: r.restoreId, generation: r.generation })
      return { body: { ok: true, state: r.state, restoreId: r.restoreId, backupId: r.backupId, generation: r.generation, replacement: r.replacement, schemaMatches: r.schemaMatches } }
    },
    async 'POST storage'(b) {
      if (!b.dir || !isAbsolute(b.dir)) return bad(400, 'PATH_REQUIRED', 'Indique una carpeta para los respaldos.')
      const everyHours = Number(b.everyHours ?? 24), keep = Number(b.keep ?? 7)
      if (!(everyHours >= 1 && everyHours <= 168) || !(keep >= 1 && keep <= 90)) return bad(400, 'VALIDATION_ERROR', 'Frecuencia entre 1 y 168 horas; conservar entre 1 y 90 copias.')
      try { mkdirSync(b.dir, { recursive: true }); writeFileSync(join(b.dir, '.runly-probe'), 'x'); rmSync(join(b.dir, '.runly-probe')) } catch { return bad(400, 'PATH_NOT_WRITABLE', 'No se puede escribir en esa carpeta.') }
      const sameDisk = inside(b.dir, D.data) || resolve(b.dir).slice(0, 2).toLowerCase() === resolve(D.data).slice(0, 2).toLowerCase()
      const c = readJson(D.config, {}); c.backup = { dir: b.dir, everyHours, keep }; writeJson(D.config, c)
      mark('storage', { dir: b.dir, everyHours, keep })
      return { body: { ok: true, backup: c.backup, warning: sameDisk ? 'Los respaldos quedan en el mismo disco que los datos: protegen contra errores, no contra la pérdida del equipo. Copie los respaldos fuera periódicamente.' : null, freeBytes: freeBytes(b.dir) } }
    },
    async 'POST finish'() {
      const s = state()
      const missing = [!identityDone() && 'identidad', !existsSync(D.recoveryPub) && 'clave de recuperación', !s.steps.storage && 'respaldos'].filter(Boolean)
      if (missing.length) return bad(409, 'SETUP_INCOMPLETE', `Falta: ${missing.join(', ')}.`)
      mark('finish'); await onDone()
      return { body: { ok: true } }
    },
  }
  return {
    async handle(method, step, body) {
      const fn = steps[`${method} ${step}`]
      if (!fn) return bad(404, 'NOT_FOUND', 'Paso desconocido.')
      if (state().steps.finish && !['GET state', 'POST storage'].includes(`${method} ${step}`)) return bad(409, 'SETUP_DONE', 'La configuración inicial ya terminó.')
      try { return await fn(body ?? {}) } catch (e) { return bad(400, e.code ?? 'SETUP_ERROR', e.message) }
    },
  }
}
