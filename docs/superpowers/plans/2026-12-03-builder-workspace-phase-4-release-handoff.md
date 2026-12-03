# Builder Workspace: Phase 4 release handoff for Codex

Date: 2026-12-03. Master document: `docs/superpowers/specs/RUNLY_BUILDER_WORKSPACE_EXPERIENCE.md`.

Nothing here was pushed, published or deployed. Publishing artifacts and authorizing a deployment are separate decisions.

## Candidate

- Candidate SHA: the commit that adds this document on local `main` (record it with `git log -1 --format=%H -- docs/superpowers/plans/2026-12-03-builder-workspace-phase-4-release-handoff.md`). Local `main` also contains commits from other sessions (Community catalog trust, CUSTOM preview runtime context, a merge commit); they are not part of Builder Workspace and must be reviewed by their owners before a push.
- Builder Workspace commits, oldest first:
  - Master plan and Phase 1: 36c1eeaa6, bbe5505b1, 40fc39999, dadc03e7d
  - Phase 2: 15da77ccf, 75685135a, a2d885033, 54f1170b7, f42fc60d5, 848cad9fb, 121896b16, 733688946
  - Phase 3: 71426d1a9, 53c761913, 47ef19789, 51e4df6f0, b5d2f7d02
  - Phase 4: 89bbd96a2, 0806d9a72, 107204417, c93ae79fd, 33c05f436, 2e3b6aa4a, 7c904e007, plus the documentation commits that follow

## Shared packages

- Changed by Builder Workspace: `@runly/module-compiler` only (`src/layout.js`, `src/__tests__/layout.test.js`, regenerated `developer-docs.json`). New diagnostic `LAYOUT_EMPTY_SECTION`.
- No change to `module-engine`, `ui`, `sdk`, `core`, `preview-runtime`, `studio-interchange` or `website-blocks` for this work. Other sessions may have changed some of them since the Hub pin: run the repository release flow (`scripts/shared-package-release.mjs`, `pnpm release:shared`, protected Actions job) over the full set in `shared-packages.release.json` so versions stay `<base>-source.<sha>` consistent.
- Toolchain set for the Hub: the full eight-package set, published together from the candidate SHA.

## Hub and documentation

- Hub adoption: bump the Hub pin to the new source SHA and run the Hub toolchain audit (`scripts/audit-rme3-toolchain-gap.mjs`). A Hub on the previous compiler accepts an empty form section at validation and fails at publish; with the new compiler it reports `LAYOUT_EMPTY_SECTION`.
- `docs/developers` changed (ciclo-de-vida, automatizaciones, solucion-problemas) and `developer-docs.json` is regenerated and tested.
- Not run here, for Codex, in order: `node scripts/sync-help-content.mjs` in `runly-web`, then `node scripts/sync-mcp-docs.mjs ../runly-web` in `runly-developer-hub`. Never edit the generated copies by hand.

## Server and data

- No migrations, no new environment variables, no new container images beyond the standard ERP image rebuild.
- API contract changes, all additive: `installation` on `GET /module-builder/projects/:id`; `serviceGrants` on `publish-impact`; `grantable` on capability registry entries; publish reinstalls a module uninstalled since the last publish, even when the definition did not change.

## Verified here

- Real Chromium, production web build and production-mode API, isolated stack, company "Activos y mantenimiento": 9 harness suites, 67 checks, all passing (details in the master document). Server suites 133 pass, 0 fail, 3 skipped. Compiler and engine 358 pass. Lib 97 pass. Lint exit 0. Developer-docs test passes.
- Real UI import by a lab platform owner, restored afterwards; authorization is not carried by a ZIP.
- Performance equal to Phase 1 within noise (editor open +0.1 %, JS +0.3 %).

## Not verified, needed before relying on it

- Tests against the real published ERP and Hub images (not built here).
- Physical-device QA (touch, phone browsers).
- Import in a development-mode API: autoRepair quarantines imported code; only a production-mode API was tested.
- Full repository `node --test` suite (only the targeted suites above ran; earlier sessions recorded a foreign failure outside this work).

## Limitations

- Diagram positions are stored per browser.
- Soft uninstall keeps service grants; only hard purge revokes them.
- First entry to each section takes about 350 ms (lazy chunk plus Suspense fallback).
- Acceptance harness scripts live in git-ignored `.e2e/builder-ws/` and depend on fixture order.

## Update conditions

- Publish the eight packages together before adopting in the Hub.
- Update ERP and Hub in the usual order after packages exist; existing projects open unchanged and nothing is migrated automatically. An old definition with an empty form section will now show a validation error until the section is filled or deleted.

## Rollback

- ERP and Hub: redeploy the previous image digests. Packages are immutable: pin the Hub back to the previous source SHA.
- The only behavior with lasting data effect is reinstall-on-publish; rollback leaves modules as installed.

## Classification

APTO PARA PUBLICACIÓN CON CONDICIONES: artifacts may be published from the candidate once the real-image tests and doc syncs above are done. This is not a deployment authorization and production is not declared approved.
