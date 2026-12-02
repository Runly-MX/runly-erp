// Immutable, content-addressed artifacts of Builder modules (phase 6).
//
// An artifact is what a published revision installed: every file with its SHA-256, the directory hash (the same
// one Module Trust approves), the revision it came from and its contract. The row never changes (database trigger);
// only its lifecycle status does. A read-only copy of the bytes lives in modules/.artifacts/<key>/<hash>, so code can
// be verified, restored and compared without trusting file metadata. Integrity is always decided from bytes.
import fs from 'node:fs/promises'
import path from 'node:path'
import { randomBytes } from 'node:crypto'
import { RME3_ENGINE_CONTRACT, RME3_FEATURES } from '@runly/module-engine'
import { manifestModuleDirectory, trustModulePackage } from '../lib/module-trust.js'

export class ArtifactError extends Error {
  constructor(message, { code, statusCode = 409, details = null } = {}) {
    super(message)
    this.name = 'ArtifactError'
    this.code = code
    this.statusCode = statusCode
    this.details = details
  }
}

const SKIPPED = new Set(['.bundle', '.git'])
const STORE = '.artifacts'

const sameManifest = (a, b) => a.length === b.length && a.every((file, i) => file.path === b[i].path && file.sha256 === b[i].sha256 && file.size === b[i].size)

// Differences between a manifest and what is on disk: { missing, changed, extra } by path.
export function manifestDrift(expected, actual) {
  const want = new Map(expected.map((f) => [f.path, f]))
  const have = new Map(actual.map((f) => [f.path, f]))
  return {
    missing: [...want.keys()].filter((p) => !have.has(p)),
    changed: [...want.keys()].filter((p) => have.has(p) && have.get(p).sha256 !== want.get(p).sha256),
    extra: [...have.keys()].filter((p) => !want.has(p)),
  }
}

async function copyTree(from, to) {
  await fs.mkdir(to, { recursive: true })
  for (const entry of await fs.readdir(from, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) throw new ArtifactError('El paquete contiene un enlace simbólico.', { code: 'SYMLINK_IN_PACKAGE' })
    const source = path.join(from, entry.name), target = path.join(to, entry.name)
    if (entry.isDirectory()) { if (!SKIPPED.has(entry.name)) await copyTree(source, target) } else if (entry.isFile()) await fs.copyFile(source, target)
  }
}

async function makeReadOnly(dir) {
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    const target = path.join(dir, entry.name)
    if (entry.isDirectory()) await makeReadOnly(target)
    else await fs.chmod(target, 0o444).catch(() => {})
  }
}

async function makeWritable(dir) {
  for (const entry of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const target = path.join(dir, entry.name)
    if (entry.isDirectory()) await makeWritable(target)
    else await fs.chmod(target, 0o644).catch(() => {})
  }
}

// modulesDir: where the API writes (work tree in isolated mode). installedDir: where code executes from (the active
// tree); verification always reads the executed bytes. Both are the same directory when isolation is off.
export function createModuleArtifactService({ prisma, modulesDir, installedDir = modulesDir, now = () => new Date() }) {
  const storeDir = (key, hash) => path.join(modulesDir, STORE, key, hash)
  const moduleDir = (key) => path.join(modulesDir, key)
  const executedDir = (key) => path.join(installedDir, key)

  // Reads the installed bytes, records them as a CANDIDATE artifact and keeps a read-only copy.
  async function createCandidate({ project, revision, actorId = null }) {
    const dir = executedDir(project.moduleKey)
    const { hash, files } = await manifestModuleDirectory(dir)
    const existing = await prisma.moduleBuilderArtifact.findUnique({ where: { moduleKey_contentHash: { moduleKey: project.moduleKey, contentHash: hash } } })
    if (existing) return existing
    const target = storeDir(project.moduleKey, hash)
    const staging = `${target}.${randomBytes(4).toString('hex')}.tmp`
    await copyTree(dir, staging)
    const copied = await manifestModuleDirectory(staging)
    // What is kept must be exactly what was read: a file rewritten while copying is refused, never recorded.
    if (copied.hash !== hash) { await fs.rm(staging, { recursive: true, force: true }); throw new ArtifactError('El código cambió mientras se registraba el artefacto.', { code: 'ARTIFACT_SOURCE_CHANGED' }) }
    await fs.mkdir(path.dirname(target), { recursive: true })
    await fs.rename(staging, target).catch(async (error) => { await fs.rm(staging, { recursive: true, force: true }); if (!(await fs.stat(target).catch(() => null))) throw error })
    await makeReadOnly(target)
    return prisma.moduleBuilderArtifact.create({ data: {
      projectId: project.id, moduleKey: project.moduleKey, revisionId: revision?.id ?? null, contentHash: hash, fileManifest: files, fileCount: files.length,
      provenance: {
        revisionId: revision?.id ?? null, revisionNumber: revision?.revisionNumber ?? null, definitionHash: revision?.definitionHash ?? null, packageHash: revision?.packageHash ?? null,
        engineVersion: RME3_ENGINE_CONTRACT.engineVersion, engineFeatures: RME3_FEATURES, compiler: 'runly-module-compiler', sourceRevision: process.env.RUNLY_SOURCE_REVISION ?? null,
        builtBy: actorId, builtAt: now().toISOString(),
      },
      contractVersion: revision?.contractVersion ?? RME3_ENGINE_CONTRACT.schemaVersion, requiredFeatures: revision?.requiredFeatures ?? {}, status: 'CANDIDATE', createdBy: actorId,
    } })
  }

  // { ok, drift } of the installed code against an artifact, from bytes.
  async function verifyInstalled(artifact) {
    let actual
    try { actual = await manifestModuleDirectory(executedDir(artifact.moduleKey)) } catch (error) { return { ok: false, reason: error.code ?? 'PACKAGE_UNREADABLE', drift: null } }
    const same = actual.hash === artifact.contentHash && sameManifest(artifact.fileManifest, actual.files)
    return { ok: same, reason: same ? null : 'CODE_DIFFERS_FROM_ARTIFACT', hash: actual.hash, drift: same ? null : manifestDrift(artifact.fileManifest, actual.files) }
  }

  // The stored copy must still match its own manifest before anything is restored from it.
  async function verifyStore(artifact) {
    try {
      const actual = await manifestModuleDirectory(storeDir(artifact.moduleKey, artifact.contentHash))
      return actual.hash === artifact.contentHash && sameManifest(artifact.fileManifest, actual.files)
    } catch { return false }
  }

  // Verify -> mark ACTIVE (previous ACTIVE becomes SUPERSEDED) -> verify again. Nothing is active until both pass.
  async function activate(artifact) {
    if (artifact.status === 'REVOKED') throw new ArtifactError('El artefacto fue revocado.', { code: 'ARTIFACT_REVOKED' })
    const before = await verifyInstalled(artifact)
    if (!before.ok) throw new ArtifactError('El código instalado no coincide con el artefacto; no se activa.', { code: 'ARTIFACT_VERIFICATION_FAILED', details: before })
    const active = await prisma.$transaction(async (tx) => {
      await tx.moduleBuilderArtifact.updateMany({ where: { moduleKey: artifact.moduleKey, status: 'ACTIVE', NOT: { id: artifact.id } }, data: { status: 'SUPERSEDED' } })
      return tx.moduleBuilderArtifact.update({ where: { id: artifact.id }, data: { status: 'ACTIVE', activatedAt: now() } })
    })
    const after = await verifyInstalled(active)
    if (!after.ok) throw new ArtifactError('El código cambió justo al activar el artefacto.', { code: 'ARTIFACT_VERIFICATION_FAILED', details: after })
    return active
  }

  // Immediate and final: Module Trust reads this from the database on every execution gate (API and workers alike).
  async function revoke({ artifactId, reason }) {
    const artifact = await prisma.moduleBuilderArtifact.findUnique({ where: { id: artifactId } })
    if (!artifact) throw new ArtifactError('Artefacto no encontrado.', { code: 'ARTIFACT_NOT_FOUND', statusCode: 404 })
    return prisma.moduleBuilderArtifact.update({ where: { id: artifactId }, data: { status: 'REVOKED', revokedAt: now(), revokedReason: String(reason ?? 'revocado').slice(0, 500) } })
  }

  // Puts the bytes of an artifact back as the installed code (verified from the read-only store). Code only: schema and data are untouched.
  async function restoreCode({ artifact, actorId = null }) {
    if (artifact.status === 'REVOKED') throw new ArtifactError('Un artefacto revocado no se restaura.', { code: 'ARTIFACT_REVOKED' })
    if (!(await verifyStore(artifact))) throw new ArtifactError('La copia guardada del artefacto no coincide con su manifiesto.', { code: 'ARTIFACT_STORE_CORRUPT' })
    const dir = moduleDir(artifact.moduleKey)
    const staging = `${dir}.restore-${randomBytes(4).toString('hex')}`
    const old = `${dir}.replaced-${randomBytes(4).toString('hex')}`
    await copyTree(storeDir(artifact.moduleKey, artifact.contentHash), staging)
    await makeWritable(staging)
    const staged = await manifestModuleDirectory(staging)
    if (staged.hash !== artifact.contentHash) { await fs.rm(staging, { recursive: true, force: true }); throw new ArtifactError('La restauración no reprodujo el artefacto.', { code: 'ARTIFACT_RESTORE_MISMATCH' }) }
    await fs.rename(dir, old).catch(() => {})
    try { await fs.rename(staging, dir) } catch (error) { await fs.rename(old, dir).catch(() => {}); await fs.rm(staging, { recursive: true, force: true }); throw error }
    await fs.rm(old, { recursive: true, force: true })
    await trustModulePackage({ key: artifact.moduleKey, moduleDir: dir, authority: 'artifact-restore', actorId })
    return verifyInstalled(artifact)
  }

  // ---- per-company activation ---------------------------------------------------------------------------------
  // Code and schema are installed once per instance, so a company is activated only after the installed combination
  // is verified for it; a company that fails stays HELD (module off for it) instead of running a mismatched pair.
  async function verifyCompany({ companyId, artifact }) {
    const installed = await verifyInstalled(artifact)
    if (!installed.ok) return { ok: false, error: `CODE_DIFFERS_FROM_ARTIFACT:${(installed.drift?.changed ?? []).slice(0, 3).join(',')}` }
    const models = await prisma.runlyModel.findMany({ where: { moduleKey: artifact.moduleKey, enabled: true }, select: { tableName: true } })
    for (const { tableName } of models) {
      const present = await prisma.$queryRawUnsafe('SELECT 1 AS ok FROM information_schema.tables WHERE table_schema = current_schema() AND table_name = $1', tableName)
      if (!present.length) return { ok: false, error: `TABLE_MISSING:${tableName}` }
    }
    const company = await prisma.company.findUnique({ where: { id: companyId }, select: { enabled: true } })
    if (!company?.enabled) return { ok: false, error: 'COMPANY_DISABLED' }
    return { ok: true }
  }

  async function companiesUsing(moduleKey) {
    const mod = await prisma.runlyModule.findUnique({ where: { key: moduleKey }, select: { id: true } })
    if (!mod) return []
    const rows = await prisma.companyModule.findMany({ where: { moduleId: mod.id, enabled: true }, select: { companyId: true }, orderBy: { companyId: 'asc' } })
    return rows.map((r) => r.companyId)
  }

  // stages: [[companyId...], ...] (canary first). A failed company is HELD; a failure in a stage stops the rollout and
  // the later stages stay PENDING (held) until someone resumes them. Every verification is recorded per company.
  async function rollout({ artifact, stages = null }) {
    const everyone = await companiesUsing(artifact.moduleKey)
    const planned = stages?.length ? stages.map((stage) => stage.filter((id) => everyone.includes(id))) : [everyone]
    const rest = everyone.filter((id) => !planned.flat().includes(id))
    if (rest.length) planned.push(rest)
    const report = []
    let halted = false
    for (const [index, stage] of planned.entries()) {
      for (const companyId of stage) {
        if (halted) {
          await prisma.moduleCompanyActivation.upsert({ where: { companyId_moduleKey: { companyId, moduleKey: artifact.moduleKey } }, update: { artifactId: artifact.id, status: 'PENDING', stage: index, error: 'ROLLOUT_HALTED', updatedAt: now() }, create: { companyId, moduleKey: artifact.moduleKey, artifactId: artifact.id, status: 'PENDING', stage: index, error: 'ROLLOUT_HALTED' } })
          report.push({ companyId, stage: index, status: 'PENDING' })
          continue
        }
        const checked = await verifyCompany({ companyId, artifact })
        const status = checked.ok ? 'ACTIVE' : 'HELD'
        await prisma.moduleCompanyActivation.upsert({ where: { companyId_moduleKey: { companyId, moduleKey: artifact.moduleKey } }, update: { artifactId: artifact.id, status, stage: index, error: checked.ok ? null : checked.error, verifiedAt: now(), updatedAt: now() }, create: { companyId, moduleKey: artifact.moduleKey, artifactId: artifact.id, status, stage: index, error: checked.ok ? null : checked.error, verifiedAt: now() } })
        report.push({ companyId, stage: index, status, error: checked.ok ? null : checked.error })
        if (!checked.ok) halted = true
      }
    }
    return { halted, stages: planned.length, companies: report }
  }

  // Companies held or pending for a module: the module is off for them (company-module-service reads this).
  async function blockedModuleKeys(companyId) {
    const rows = await prisma.moduleCompanyActivation.findMany({ where: { companyId, status: { in: ['PENDING', 'HELD', 'FAILED'] } }, select: { moduleKey: true } })
    return rows.map((r) => r.moduleKey)
  }

  async function listArtifacts({ projectId }) {
    return prisma.moduleBuilderArtifact.findMany({ where: { projectId }, orderBy: { createdAt: 'desc' }, select: { id: true, moduleKey: true, revisionId: true, contentHash: true, fileCount: true, provenance: true, contractVersion: true, requiredFeatures: true, status: true, createdAt: true, activatedAt: true, revokedAt: true, revokedReason: true } })
  }

  async function listActivations({ moduleKey }) {
    return prisma.moduleCompanyActivation.findMany({ where: { moduleKey }, orderBy: [{ stage: 'asc' }, { companyId: 'asc' }] })
  }

  return { createCandidate, verifyInstalled, verifyStore, activate, revoke, restoreCode, rollout, verifyCompany, blockedModuleKeys, listArtifacts, listActivations, storeDir }
}
