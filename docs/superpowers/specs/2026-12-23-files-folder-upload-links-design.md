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

## Revision 2026-12-23: direct upload, larger files

The single multipart `POST /public/folders/:token/upload` (bytes through the API, 10 MB) is replaced by:

- `POST .../upload/start { name, type, size, senderName }`: validates the link, size and type, reserves one use and
  returns a ticket plus a Storage signed upload URL (rewritten to the public Supabase domain).
- The browser PUTs the file to that URL with progress.
- `POST .../upload/complete { ticket }`: checks the stored object exists with the declared size, then creates the
  FileAsset (folder scope rules, owner = link creator, `files.file.created`). A ticket not completed in 2 hours gives
  its use back and its object is removed. Tickets live in the API process (single API container).
- The per-file cap is `FILES_PUBLIC_UPLOAD_MAX_MB` (default 50), bounded in practice by Storage's `FILE_SIZE_LIMIT`
  (`RUNLY_STORAGE_FILE_SIZE_LIMIT` on installer instances) and the proxy body limit in front of Supabase.
