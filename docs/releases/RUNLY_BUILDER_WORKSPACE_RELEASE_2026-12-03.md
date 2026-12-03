# Runly Builder Workspace: official release report

Date: 2026-12-03. Classification: **PUBLICACIÓN COMPLETADA** (artifacts), with pending conditions listed below.

Distinction: development is finished; artifacts are published; **no instance was updated and nothing was deployed**; production acceptance is **not** declared.

## Definitive SHA

`fd0ef263a9a25d7539084c5830963ef4b8fa478b` on `origin/main`, pushed as a fast-forward from `c4d9ba875`. This report is a documentation-only commit on top of it; packages and images come from the SHA above, not from the report commit.

The integration was built from `origin/main` plus exactly the Builder Workspace commits (cherry-picked in order, no stash, no force, no rewrite of the shared local `main`). Excluded on purpose because they are not Builder work: `f96fcaf7b` (MirAI audit note, not published), `e66a2f29b` and `85b910291` (their equivalents `1ecdeae3b` and `c4d9ba875` were already on `origin/main`), and the local merge `2b9d02e98`. The tree of the candidate differs from the local `main` only by the MirAI audit note.

Commits included (candidate SHAs, oldest first; original local SHAs in the Phase 4 handoff): Phase 3 (5 commits) and Phase 4 (7 code and docs commits, plus the closing status commit). Phases 1 and 2 were already on `origin/main`.

## Gates on the candidate (clean clone, frozen install)

- `pnpm lint` exit 0; `pnpm check:privacy` 0 findings.
- Compiler and engine 358 pass, 0 fail, 11 skipped; lib 97 pass; builder service and capability registry 43 pass, 0 fail.
- The 11 skips in compiler and engine are the PostgreSQL-backed integration tests (`skip: !url`), which need a test database URL that was not provided. The "3 skipped" in the earlier server run were not individually traced and are not claimed to be the same tests.
- GitHub Actions on the SHA: Quality Gates, Security Gates, UUID Policy and Supabase Schema Ownership all success.

## Shared packages (official workflow)

- Prepare only (no publish): run 47218792630, success.
- Publish: run 47219010724 (`prepare` and `publish` success), revision `fd0ef263a9a25d7539084c5830963ef4b8fa478b`, manifest `schemaVersion 3`, `dirty: false`.
- Version of all eight packages: `0.1.0-source.fd0ef263a9a25d7539084c5830963ef4b8fa478b` (registry `@runly-mx/<name>`, logical `@runly/<name>`): core, module-engine, module-compiler, ui, sdk, preview-runtime, studio-interchange, website-blocks.
- sha256 of the tarballs (first 16 hex): core 31a3146c05a064cb, module-engine eb7b5a2e626be70d, module-compiler 222c6a917c15cf42, ui 6c68cf448f002ac2, sdk 19e80c297ff1420f, preview-runtime 2107e9ad76ce5147, studio-interchange 3e18cb68e64b52fa, website-blocks 787db9eff09011df. Full digests and integrity values are in the run artifact `published-shared-package-manifest`.
- Only `@runly/module-compiler` changed because of Builder Workspace; the other seven are republished from the same SHA because the toolchain contract requires the set together.
- Not independently verified: the registry listing. The local GitHub token lacks `read:packages`, so existence was established from the publish job result and the manifest, and from the Hub clean install below, which resolved all eight versions from the registry.

## Developer Hub

- Adoption through the Hub workflow `shared-packages-clean.yml` (run 47219655411, success): clean frozen installs, contracts, compatibility generation against the ERP at the SHA, and the shared-registry, shared-packages and toolchain-compat tests.
- Adoption commit `88588b4` (lockfiles, package manifests, `generated-fixture.json`, `ui-exports.json`) and docs commit `302c111` pushed to `main` of `runly-developer-hub`. Atlas, Studio and Website packages untouched.
- Full Hub suite with the registry toolchain (`hub-tests-registry.yml`, run 47220197648): success. This covers MCP docs, authoring, validation, compilation, playground and COMPOSED pages.
- Hub not deployed.

## Documentation sync

- `runly-web`: `node scripts/sync-help-content.mjs ../runly` copied the help content and 6 developer pages (Builder naming, navigation, lifecycle, capabilities, `LAYOUT_EMPTY_SECTION`); commit `5ebcad1` pushed. Three of those pages carried earlier Builder renames that had never been synced.
- Hub: `node scripts/sync-mcp-docs.mjs ../runly-web` (25 docs) in commit `302c111`.
- Not deployed to runly.mx.

## ERP images (immutable tags, `latest` untouched)

Built from `git archive` of the exact SHA with `release-selective` (single platform, the build host's), pushed with `--push --confirm=fd0ef263a9a2`. `content-worker`, `transcriber`, `tts`, `dwg` and `backup` have no input change and were not rebuilt.

| Image | Tag | Digest | Current `-latest` (rollback) |
| --- | --- | --- | --- |
| api | `raulbellosom/runlyerp:api-fd0ef263a9a2` | `sha256:395c6aafae769aad6dc58074c011d3e11ea080b460f60f79f1fc600489bb06e9` | `sha256:9dca8defa220af21bf9ce5d5ea9fb0b2f6a3271e4a1fe09ea47e8dd52296c603` |
| web | `raulbellosom/runlyerp:web-fd0ef263a9a2` | `sha256:d2f2290e96f60ecc03cad14845994162591e741dcf4a3cd7cebb375320a53c77` | `sha256:7d04b74215d59727165a34af391d61fa9a5c31a324883513eb0135c74913ef1c` |
| worker | `raulbellosom/runlyerp:worker-fd0ef263a9a2` | `sha256:908a1f488b0d6b13824bf5933dadbe67e17b0291819d4237b942e3ec96129bfd` | `sha256:099d44df8339acea4a5844e8417e8f13aeb0ab683f12b35f6beb971037c675b4` |

Local record: `.artifacts/releases/fd0ef263a9a2.json` (git-ignored). What is actually running on each production instance was not inspected; do not assume it matches `-latest`.

Migrations: none. `git diff` of `prisma/` between the previous published release (`d7936207a`) and the candidate is empty, as is the diff against `origin/main`. No new environment variables. OCR configuration untouched.

## Verification on the real artifacts

One isolated stack from the pushed tags: containers `runly-bw-rel-api` and `runly-bw-rel-web` on network `runly-bw-rel` (owner label `claude-builder-workspace`, commit label, expiry 2026-12-04), `RUNLY_SKIP_DB_INIT=1` so no migration or seed ran against the shared development database, production mode, log rotation 10m x 3. Ports 4023 and 5293 (not 4010, 5173).

- API and worker image booted; `/health` 200; web served; no unhandled errors in the API log.
- Real Chromium, 9 suites, **67/67 checks**: autosave, validation, publish of a module, actions and automations in the installed app, restricted-user checks, restore, grants and capabilities (9/9), installation state (8/8), real UI ZIP import by a lab platform owner (8/8) with invalid ZIP rejection (`AMBIGUOUS_ZIP_STRUCTURE`), `LAYOUT_EMPTY_SECTION` with exact path, reinstall, multi-company isolation.
- Smoke on the same stack: Files, Inventory and Contacts, plus `/modules`, `/runtime/modules` and `/blueprints`, answer 200 over the API. The UI of Files, Inventory and Builder opens with 0 console errors. This is a smoke check, not a regression suite; a guessed Catalog status route returned 404 and was not pursued, but the catalog products endpoint returned 200.
- Not verified: the worker image was started by nothing in this stack beyond its build and push (no job was executed through it); Hub image deployment; the published Hub artifacts running together with this ERP stack (covered by the Hub CI suite only).
- Harnesses are local, git-ignored (`.e2e/builder-ws/`), depend on fixture order and were not shown to run from a clean checkout.

## Visual evidence

48 captures in `.e2e/builder-ws/shots/phase4/final/` (git-ignored, not published). Reviewed individually: 8 of 48 (desktop data designer, form designer dark, views designer dark, permissions, Release Center desktop, mobile automation designer dark, mobile form designer, mobile Release Center dark). The other 40 were not reviewed, so full visual acceptance is **not** claimed.

Defect observed and **not fixed**: on a phone, the tab strip of the Release Center ("Estado, Revisiones, Plan de publicación, Actualizaciones, Código instalado") overflows its container and the labels overlap. It is cosmetic, the tabs remain reachable on desktop and tablet, and fixing it would change the SHA of every published artifact, which is outside this publication. It should be handled as an ordinary fix after this release.

## Limitations and pending conditions

- Physical-device QA deferred by the owner; not performed.
- The phone overlap above.
- Diagram positions are per browser; soft uninstall keeps service grants (hard purge revokes them; ZIP import never carries authorization).
- Import was verified against a production-mode API; a development-mode API quarantines imported code through autoRepair.
- Images are single-platform (build host); no arm64.
- Production acceptance, instance updates and promotion of `latest` need explicit authorization.

## Manual update: ERP (per instance, by the operator)

1. Back up the instance as usual.
2. Pin the instance to `api-fd0ef263a9a2`, `web-fd0ef263a9a2` and `worker-fd0ef263a9a2` (or promote deliberately with `node infra/docker/release-selective.mjs --images=api,web,worker --promote --confirm=fd0ef263a9a2` after authorization).
3. Run the normal update (`./update-local.sh`); no migration is expected.
4. Check `/health`, open Builder, validate and publish a test module. Existing projects open unchanged; a form with an empty section now reports `LAYOUT_EMPTY_SECTION` until the section is filled or deleted.

## Manual update: Developer Hub

1. Check out `runly-developer-hub` at `302c111` or later.
2. Run the Hub's regular production update with the registry credentials already in place; the toolchain resolves the eight `0.1.0-source.fd0ef263a...` packages.
3. Confirm the MCP docs list and a validation of a form with an empty section.

## Rollback

- ERP: repoint the three images to the digests in the table's rollback column, or to the tags the instance ran before; no data migration to undo.
- Hub: return to the previous adoption (`60aa9ec`, pinned to `d7936207a`).
- Packages are immutable; nothing to retract.

## Resources

Created and removed: the isolated containers and network above, scratch clones and downloads, the lab module `custom.activosimportado` (purged). Kept: the lab Builder project and the E2E module `custom.activosymantenimiento` (uninstalled) in the E2E company, the three local release images, and the git-ignored harness scripts and screenshots. The lab platform owner setting was restored.

## Promotion to `latest` (2026-12-03, authorized for `fd0ef263a9a25d7539084c5830963ef4b8fa478b`)

Only `api`, `web` and `worker` were promoted, with `node infra/docker/release-selective.mjs --images=api,web,worker --ref=fd0ef263a9a25d7539084c5830963ef4b8fa478b --promote --confirm=fd0ef263a9a2`. Nothing was rebuilt, no package republished, and `content-worker`, `transcriber`, `tts`, `dwg` and `backup` were not touched.

Worker verification (closes the gap listed above): a disposable Supabase stack with its own database and queue (never the development one) was created. The published API image applied all 307 migrations from an empty database and ran the seed. The published worker image then started, found a probe row in `domain_event_outbox` and processed it (`processed_at` set, 1 attempt, no error); the container stayed running. The stack, volumes, network and worker container were removed.

Architecture: all three images are `linux/amd64` only, exactly like the previous `latest` images (no arm64 before or after). The repository documents x86_64 as the target; the architecture of each VPS itself was not queried.

Automatic updates: the installer compose files and update scripts contain no watcher, timer or webhook that pulls images. The only timer is the website-domains TLS sync, which does not pull images. Promoting `latest` therefore changes nothing on any instance until an operator runs the update script (or a manual `pull`).

| Image | `latest` before (rollback) | `latest` now (OCI index) | Image it points to (equals the SHA tag) |
| --- | --- | --- | --- |
| api | `sha256:9dca8defa220af21bf9ce5d5ea9fb0b2f6a3271e4a1fe09ea47e8dd52296c603` | `sha256:b38d5b74208fe67d255ae228a27ba98e4328a5a9738fc22e62157e13bec20c45` | `sha256:395c6aafae769aad6dc58074c011d3e11ea080b460f60f79f1fc600489bb06e9` |
| web | `sha256:7d04b74215d59727165a34af391d61fa9a5c31a324883513eb0135c74913ef1c` | `sha256:677c78a69865abdd8c222164acd49030cb9eede590145b1097153fc1ae113845` | `sha256:d2f2290e96f60ecc03cad14845994162591e741dcf4a3cd7cebb375320a53c77` |
| worker | `sha256:099d44df8339acea4a5844e8417e8f13aeb0ab683f12b35f6beb971037c675b4` | `sha256:beba724631d3f1102ca9c5557caea3013d386f6b9a2e22c539a0c2ba22cb39ef` | `sha256:908a1f488b0d6b13824bf5933dadbe67e17b0291819d4237b942e3ec96129bfd` |

`latest` is an OCI index whose single linux/amd64 manifest is the exact SHA-tagged image, so the index digest differs from the tag digest by construction.

### Manual update: ERP instance

```bash
cd <installer directory of the instance>
./update-local.sh        # local install
./update-external.sh     # external install
```

Take the instance's normal backup first. The script refreshes the installer from the current `main`, pulls the three `latest` images, runs migrations (none are pending from this release) and recreates the containers. Check afterwards: `curl -fsS http://localhost:4010/health` (or the instance's public API URL) and `docker compose ps`; the running API image should report `sha256:395c6aaf...` under `docker image inspect --format '{{.RepoDigests}}' raulbellosom/runlyerp:api-latest`.

Rollback of an instance: set the previous digests in its `.env.local` (local: `RUNLY_API_LOCAL_IMAGE`, `RUNLY_WORKER_LOCAL_IMAGE`, `RUNLY_WEB_LOCAL_IMAGE`; external: `RUNLY_API_IMAGE`, `RUNLY_WORKER_IMAGE`, `RUNLY_WEB_EXTERNAL_IMAGE`) to `raulbellosom/runlyerp@<digest from the "before" column>` and recreate the services.

Rollback of the registry tags (only if the promotion itself must be undone for every instance): `docker buildx imagetools create -t raulbellosom/runlyerp:<api|web|worker>-latest raulbellosom/runlyerp@<digest from the "before" column>`.

### Manual update: Developer Hub

```bash
cd /opt/runly-developer-hub && git pull && sudo pnpm prod:update
```

The checkout must be at `302c111` or later (that commit holds the adoption of `0.1.0-source.fd0ef263a...` and the synced MCP docs). Before updating, note the deployed revision with `sudo pnpm prod:status`. The updater builds a new immutable release, drains jobs, backs up, migrates and switches atomically. Rollback: `sudo pnpm prod:rollback` (previous release is kept) or `sudo pnpm prod:rollback --to <previous sha> --yes`. The server must have the registry read credential already in place for the `@runly-mx` packages.

Update order: ERP first or Hub first is safe; the Hub only needs the packages, which are already published, and the ERP does not call the Hub for Builder. Neither update was performed here.
