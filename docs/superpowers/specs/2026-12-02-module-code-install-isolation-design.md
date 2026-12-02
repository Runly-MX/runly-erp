# Module code install isolation (closing the verify/import window)

Status: **implemented and verified in real containers (opt-in, not deployed).** Date: 2026-12-02.
With `RUNLY_MODULE_CODE_ISOLATION=installer` the verify/import window is closed: no executing process can
write the code it executes. Without the flag the previous single-tree behavior is unchanged.

## As built (differences from the design below)

- **Queue without a migration.** Instead of a `module_code_install_job` table, the API writes
  `{ v, id, key }` to `WORK/.install-requests/<id>.json` and the installer answers in
  `ACTIVE/.install-results/<id>.json` (read-only for the API). The request names only the module: the
  installer reads the bytes and the trust record itself, so the API cannot choose a hash, a path or an
  authority. Extra fields, bad ids and keys outside `^(custom|community)\.[\w-]{1,64}$` get `FAILED`.
- **Work tree instead of an inbox.** `RUNLY_MODULES_WORK_DIR` (`custom-modules-work/`, uid 10001) is where
  every existing API write path runs unchanged (staging, swap/backup, locks, artifact records, restore).
  `resolveModulesDir()` returns it; executors use `resolveActiveModulesDir()`.
- **Single hook.** `trustModulePackage()` (the point every install, update, NO_CHANGES republish, artifact
  restore and owner approval goes through) requests the sync after writing the trust record; publish
  rollback, uninstall/purge and company deletion request it after changing the work copy. A refusal makes the
  publish roll back.
- **What the installer accepts.** Regular files and directories only (lstat, no links/devices), at most
  20 000 files / 300 MiB / depth 32, `module.manifest.js` at the root, hash computed from exactly the bytes it
  copies (one read), hash present in the `module.trust.<key>` record with state `trusted`, and no
  `REVOKED` artifact with that hash. Artifacts are 0444/0555, owned by 10002, six kept per module.
- **Executors import the artifact, not the link.** Node caches realpath per process, so importing through the
  link kept loading the previous target after a switch (found by the container verification). The gate
  (`assertModuleCodeTrusted`) now resolves the link, requires `.artifacts/<same key>/<64-hex hash>`, verifies
  that immutable directory and returns the path that every executor imports.
- **Deployment.** `infra/installer/docker-compose.module-isolation.yml`: one-shot `runly-module-ownership`
  (root, only `CAP_CHOWN`, no network), `runly-module-installer` (uid 10002, read-only root filesystem, no
  capabilities, no port, refuses to run as root), API and worker with the active tree `:ro`;
  `drop-privileges.sh` claims only the work tree and bundles in this mode. Applied by setup-local/external
  when the env file sets the flag (Linux only); installer release `2026.12.02.2`.

## Verification (2026-12-02)

- `node --test apps/api/src/services/__tests__/module-code-installer.test.js` (Linux): 3/3; affected suites
  with the flag off: 90/90.
- `node scripts/verify-module-isolation.mjs --image <candidate api image>`: **57/57** on PostgreSQL 17 and
  named volumes (real ownership). API (uid 10001 via drop-privileges), worker (uid 10001) and root with the
  API capabilities: write through the link, write/append/chmod/chown/create in the artifact, unlink or replace
  the link, rename the artifact, remove the tree and forge a result are all refused by the kernel
  (`EROFS`/`EACCES`). Install, update, rollback to a kept hash, removal and reinstall; untrusted bytes
  (`NOT_TRUSTED`), a revoked hash (`ARTIFACT_REVOKED`) and a request carrying a client-chosen hash
  (`REQUEST_INVALID`) are refused and leave the active code unchanged; a legacy directory is adopted and stays
  quarantined until approved; the installer refuses to start as root; every active file is owned by 10002.

## Original design (kept for reference)

## Problem

Phase 6 made the execution gate (`assertModuleCodeTrusted`) hash the bytes before every `import()` and made
installed code repairable from the immutable artifact store. One window remains: the gate reads the files,
then `import()` reads them again. Any process that can write the code directory can swap a file in between.

Today that process is the executor itself. In `infra/installer/docker-compose.yml` the API and the worker
both run as uid 10001 and both mount `./custom-modules:/app/modules/custom` read-write
(`infra/docker/drop-privileges.sh` hands the directory to 10001). The API writes the code (Builder publish,
ZIP and catalog installs, artifact store, restore, uninstall, bundles) and also executes it: the route loader
runs every module's `api/index.js` in the API process, with that uid. So a module's own server code can
rewrite another module's files, or its own, after verification.

Making the files read-only is not enough: their owner (10001) can `chmod` them back.

## Decision: separate install authority from execution authority

| | Install authority | Execution authority |
|---|---|---|
| Process | `runly-module-installer` (new service, same API image, own command) | `runly-api-*`, `runly-worker-*` |
| uid | 10002 (owns the code volume) | 10001 |
| Code volume | read-write | **read-only bind mount** |
| Network | no published port; DB only | unchanged |
| Capabilities | `cap_drop: ALL`, `no-new-privileges` | `cap_drop: ALL`, `no-new-privileges` (no CHOWN/FOWNER/DAC_OVERRIDE once the volume is not theirs) |

Why this holds where `chmod` does not: the executor neither owns the files (cannot `chmod`/`chown`) nor can
remount (no `CAP_SYS_ADMIN`; a `:ro` bind mount is enforced by the kernel VFS, so even uid 0 inside the
container gets `EROFS`). The only writer is a process that never runs module code.

The application-level authority does not change: who may *ask* for code (`MODULE_CODE_AUTHORITY`: platform
owner, Builder compiler, official signature) is still decided in the API. The installer only decides whether
the bytes it is given are exactly the bytes that authority registered.

## Storage layout (one volume, `custom-modules`)

```
custom-modules/                      owner 10002, 0755
  .artifacts/<module>/<hash>/        immutable copy, files 0444, dirs 0555 (already produced by Phase 6)
  <module> -> .artifacts/<module>/<hash>     active code: a symlink, switched atomically (rename of a new link)
custom-modules-inbox/                owner 10001 (API writes), mounted read-only in the installer
  <jobId>/...                        bytes the API wants installed
```

- Activation, update, rollback and recovery are all "point `<module>` at a verified `<hash>`": one `rename(2)`
  of a symlink, never a file rewrite. The executor resolves the link once per import; the target directory can
  never change, so the gate and `import()` read the same immutable bytes.
- The inbox is the only directory the API writes for code. The installer copies from it, recomputes the
  directory hash and per-file SHA-256 and compares them with the immutable `module_builder_artifact` row
  (`content_hash`, `file_manifest`). Tampering with the inbox after registration fails the job.
- Bundles (`apps/api/bundles`, browser code) follow the same rule in a second step: built by the installer,
  read-only for the API. They do not run in Node, so they are not part of the verify/import window.

## Protocol (API -> installer)

Table `module_code_install_job` (forward migration): `id uuidv7`, `module_key`, `kind`
(`STAGE`, `ACTIVATE`, `REMOVE`, `ADOPT`), `artifact_id`, `content_hash`, `status`
(`PENDING`/`RUNNING`/`DONE`/`FAILED`), `error`, `requested_by`, timestamps; one open job per module (partial
unique index). The installer leases jobs (same lease pattern as `module_backfill_job`), and the API awaits the
result with a bounded wait. No HTTP surface, no new secret.

| Today (API, uid 10001 writes) | Isolated mode |
|---|---|
| `module-artifact-service` store / restore | `STAGE` (inbox -> `.artifacts/<hash>`), `ACTIVATE(hash)` |
| `module-package-staging-service`, `module-package-service`, `module-upload-service` (ZIP and catalog installs) | write to inbox + `STAGE` + `ACTIVATE` |
| `module-builder-service` publish | same as above, from the compiled files |
| uninstall / reset (`module-lifecycle-service`, `routes/modules.js`) | `REMOVE` (drops the link; artifacts kept per retention) |
| `module-package-lock-service` | lock file kept in the DB or the inbox; never in the code tree |
| `module-bundler-service` | step 2 (bundles) |

Implementation shape: one `createModuleCodeStore()` with two implementations behind
`RUNLY_MODULE_CODE_ISOLATION` (`off` = today's direct writes, the default for dev and existing installs;
`installer` = jobs). The eight services call the store instead of `fs`. Measured scope: about 50 write call
sites in those eight files, one migration, one installer entry point (reusing `module-artifact-service`
hashing), compose and setup changes.

## Deployment configuration (isolated mode)

```yaml
# infra/installer/docker-compose.module-isolation.yml (overlay; only with RUNLY_MODULE_CODE_ISOLATION=installer)
services:
  runly-module-installer:
    image: ${RUNLY_API_IMAGE:-raulbellosom/runlyerp:api-latest}
    user: "10002:10002"
    command: ["node", "apps/api/src/module-installer.js"]
    env_file: [./.env.external]          # DB only; the installer reads no other secret
    cap_drop: [ALL]
    security_opt: ["no-new-privileges:true"]
    read_only: true
    tmpfs: [/tmp]
    volumes:
      - ./custom-modules:/app/modules/custom
      - ./custom-modules-inbox:/app/modules/inbox:ro
    restart: unless-stopped
  runly-api-external:
    user: "10001:10001"                  # start unprivileged: drop-privileges.sh changes nothing
    cap_add: []                          # no CHOWN/FOWNER/DAC_OVERRIDE
    environment:
      RUNLY_MODULE_CODE_ISOLATION: installer
    volumes:
      - ./custom-modules:/app/modules/custom:ro
      - ./custom-modules-inbox:/app/modules/inbox
  runly-worker-external:
    user: "10001:10001"
    cap_add: []
    volumes:
      - ./custom-modules:/app/modules/custom:ro
```

The worker never writes code (checked: no write call under `apps/worker/src`), so its `:ro` mount needs no code
change; on its own it does not close the window because the API can still write.

Setup (`setup-local.mjs` / `setup-external.mjs` / `update-external.sh`): create `custom-modules-inbox`, then
one-time `chown -R 10002:10002 custom-modules` and `chown 10001:10001 custom-modules-inbox`, done by the host
installer (root on the host), never by a container.

## Install, update, rollback and recovery

- Install / update: API registers the artifact (unchanged), writes the inbox, `STAGE` then `ACTIVATE`. The
  existing "verify, activate, verify again, restore previous on failure" sequence becomes: installer verifies
  the staged copy, switches the link, the API verifies through the gate; on failure the API requests
  `ACTIVATE(previous hash)`.
- Rollback: `ACTIVATE(previous hash)` (same schema-compatibility refusal as today).
- Recovery of altered code: cannot happen through executors any more; the installer still re-verifies
  `.artifacts` at boot and on `ADOPT`, and the gate keeps detecting drift.
- Existing installs (`ADOPT`, once): for each module directory, hash it, match a registered artifact, move it to
  `.artifacts/<module>/<hash>` and replace it with the link. Directories without a matching artifact (pre-Phase 6
  modules) are adopted as an artifact flagged `LEGACY` and stay under the existing Module Trust quarantine rules
  until the platform owner approves them.
- Backups (`runly-backup-*` mount `custom-modules` read-only already) keep working; restore writes through the
  installer (`ADOPT`).

## Verification required before calling the window closed

1. Unit: installer refuses inbox bytes whose hash differs from the artifact row; link switch is atomic; a job
   for a revoked artifact fails; one open job per module.
2. Disposable stack in isolated mode: from inside the API container, writing, `chmod` and `chown` on
   `/app/modules/custom` fail (`EROFS`/`EPERM`); a module whose `api/index.js` tries to rewrite another
   module's file fails and the other module keeps serving.
3. The Phase 6 acceptance (`.e2e/mbn-p6.mjs`) and Phase 5 lifecycle (`.e2e/mbn-p5.mjs`) pass in isolated mode:
   install, update, staged rollout, rollback, restore, revocation, resume.
4. `ADOPT` on a copy of an existing instance's `custom-modules`.

Not covered: a compromised installer process or host root; both are outside the module threat model.
