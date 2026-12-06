# Temporary recognition jobs (Home 2.2 U4b)

Verified: 2026-12-05 against an isolated local PostgreSQL 18 (disposable container) and the real worker image
(`raulbellosom/runlyerp:content-worker-48d80bbe3092`): upload over HTTP, claim, download, ONNX OCR, result, cleanup.

## Decision

Reuse the existing worker, queue lock, policy, limits and endpoints. A temporary job is **not** a `file_asset`: it lives in
`runly_content.temp_job` / `temp_page` (additive migration `20270127000000_content_temp_jobs`, nothing existing is altered),
so it can never appear in Archivos, the permanent search or the historical backfill. The worker is unchanged: it claims,
downloads, checkpoints and answers through the same `/content/worker/jobs/:id/*` endpoints and the service picks the table
by job id.

## Lifecycle

| Step | Behavior |
|---|---|
| Upload | `POST /content/temp` (multipart, header `X-Work-Session`). The type is decided by magic bytes (PNG, JPEG, WebP, HEIC/AVIF, TIFF, PDF), at most 10 MB and the policy's `maxFileBytes`. The row is created `uploading` before the object is stored. |
| Refusals | OCR off, paused, outside its schedule or not allowed for the type answer 409 with a `code` (`OCR_DISABLED`, `OCR_PAUSED`, `OCR_SCHEDULE`, `OCR_POLICY`). There is no fallback to any AI provider. |
| Queue | Interactive jobs are claimed before historical indexing but use at most half of the worker slots; with one slot they alternate with the permanent queue. Per person 3 active (8 kept), per company 10 active; company concurrency and the daily processing budget count both tables. |
| Progress | `GET /content/temp/:id` (state, progress, units, then pages). |
| Cancel / discard | `POST .../cancel`, `DELETE /content/temp/:id`, `DELETE /content/temp` (the whole work session: logout, company switch). |
| End | The stored original is removed as soon as the job ends. The text stays for 45 minutes (`expires_at`), then rows and pages are deleted. |
| Cleanup | A sweep (on create, cancel, complete and once a minute from the worker claim) removes expired rows and finished originals, object first and row after, so a failed removal is retried and no unknown object remains. |
| Save | Optional and explicit, by the person: the browser uploads the file it still holds to Archivos through the normal Files flow. |

## Isolation

Every request is checked against company, person and work session; another person, tab, session or company gets 404. The
worker only reaches a job with its lease, and a lease is refused when the job was cancelled or expired, or when the policy
was turned off or paused meanwhile. The routes need `files.assets.read`, like the rest of Content Intelligence.

## Limits (known)

Searching inside the recognized text happens in the browser over the returned pages (no permanent index). Word boxes are
stored but not returned to the browser yet. A job whose worker disappears is retried after its lease expires.
