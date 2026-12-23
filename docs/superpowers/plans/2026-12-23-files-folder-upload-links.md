# Plan: public upload links to a folder

Spec: docs/superpowers/specs/2026-12-23-files-folder-upload-links-design.md

1. API: allow `upload` / `upload_images` folder link modes with required expiry (<= 30 days) and default/capped
   maxUses (folders.createLink, validators).
2. API: `filesService.storePublicUpload({ link, file, senderName })` over `storeAsset`.
3. API: upload info branch in `GET /public/folders/:token`; new `POST /public/folders/:token/upload`.
4. Tests for the public routes.
5. Web: new modes in the folder links panel; upload page in PublicFolderScreen.
6. Lint, tests, build, commit.
