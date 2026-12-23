# runly.files: public upload links to a folder

Status: approved by owner direction (2026-12-23, autonomous decision policy).

## Goal

Let anyone, without a Runly account, upload files into a folder through a link that works for a limited time
("file request"). Typical use: a client or a crew sends photos of a job into a project folder.

## Design

- Reuses the folder public links (`module_public_link`, moduleKey `runly.files`, resource `folder.share`). Two new
  modes next to `view` and `download`:
  - `upload`: any file type the normal upload accepts.
  - `upload_images`: photos and videos only (`image/*`, `video/*`, or a `.heic/.heif/.tif(f)` name).
- An upload link must expire: default 7 days, at most 30. `maxUses` is the number of files it accepts: default 200,
  at most 1000. Every accepted file counts one use; opening the page counts nothing.
- No migration: the existing columns (mode, expiresAt, maxUses, useCount, revokedAt) are enough.
- `GET /public/folders/:token` for an upload link returns only the folder name, company, expiry, remaining files,
  the accepted kind and the size limit. It never lists the folder's contents.
- `POST /public/folders/:token/upload` (multipart: `file`, optional `name` of the sender, max 80 chars):
  - per IP and token rate limit, separate from the read limiter;
  - a `Content-Length` over the limit is refused before reading the body;
  - one use is reserved atomically before storing and given back if storing fails;
  - the folder must exist and must not be in the trash (nor under a trashed folder);
  - the file goes through the same `storeAsset` path as a normal upload (10 MB cap, allowed types, checksum, folder
    scope rules, `files.file.created` event). It is owned by the person who created the link
    (`uploadedById`), with `metadata.publicUpload = { linkId, senderName }`.
- Storage abuse bound per link: maxUses x 10 MB (at most 10 GB at the cap); the owner can revoke at any time.
- Public page `/app/p/files/folders/:token` shows an upload page for these modes: drop zone / file picker, optional
  name, per-file progress and errors, remaining count and expiry.
- Link creation: the existing folder "Enlaces públicos" panel offers the new modes.

## Out of scope

Notifications to the owner per upload, per-link custom size limits, captcha, uploads into subfolders chosen by the
sender, files larger than the normal 10 MB cap.

## Verification

Route tests: upload link hides contents, upload stores into the folder and counts one use, image-only mode refuses a
PDF, an exhausted or trashed-folder link refuses. Lint, web build.
