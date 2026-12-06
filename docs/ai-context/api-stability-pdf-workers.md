# API stability: PDF worker crash (2026-12-05)

## Symptom

The development API (`pnpm dev:api`) stopped answering twice in one afternoon, with no error in the log. `scripts/dev-watch.mjs`
prints `api exited; waiting for changes` and does **not** relaunch on a crash, only when a source file changes, so the API stays
down until someone restarts it.

## Cause

Not a JavaScript error: the process exited with **`0xC0000005` (3221225477), a Windows access violation**.
`pdfjs-dist` (5.4.x) `require`s the optional native addon `@napi-rs/canvas` when it is imported in Node, even for text-only
reading. Every PDF read runs in a new `worker_thread`, so the addon was loaded and torn down once per read. Tearing a worker
thread down with that addon loaded intermittently crashes the whole process, and each load leaks native memory.

Measured on this machine (two-column PDF of the test corpus, real `readDocument`):

| | Crash | Memory |
| --- | --- | --- |
| Before | segmentation fault / `0xC0000005` within 25 to 50 reads, every time | 296 to 959 MB after about 110 reads (about +16 MB per read standalone) |
| After | none in 300 standalone reads and 120 through the full API | flat, about 100 MB standalone; +0.2 to +0.7 MB per read through the API |

It is **not** a regression of Home 2.2: the code before U4a (`git show cefd196d2^:apps/api/src/services/ai/attachment-pdf-worker.js`)
crashes the same way. U4a only made it likelier, because the Home now reads PDFs routinely and the browser checks read several in a row.

Ruled out: the temporary-recognition sweep (it catches its own errors), the in-flight limits (3 per person, 30 s timeout), the
spreadsheet worker (30 reads: flat, no crash) and the API's own `uncaughtException` handler (it logs before exiting; nothing was logged).

## Fix

`apps/api/src/lib/pdfjs-text-only.js` imports pdfjs with the addon blocked (and the three globals pdfjs wants to polyfill stubbed)
just for the import. All three workers that read PDF text use it: `services/ai/attachment-pdf-worker.js`,
`services/ledger-import-pdf-worker.js` and `services/document-templates/pdf-text-items-worker.js` (which already had a private copy
of the same idea, commit `0b16b9a8b`). Nothing in these workers renders pages.

Regression test: `services/ai/__tests__/pdf-worker-stability.test.js` reads 60 PDFs in a child process and fails on a non-zero
exit (the old worker exits with 3221225477) or on more than 400 MB resident. Any new worker that imports `pdfjs-dist` directly
brings the crash back: import it through `loadPdfjsTextOnly()`.

## Related findings (not fixed here)

- ~~A client that aborts `/home/attachments/inspect` does not stop the server work.~~ Resolved in U6 (`22bcce880`): the request signal reaches the worker threads and the per-user slot is freed only on the worker's real `exit`; tests in `home-attachments-abort.test.js`.
- `/sync/pull` answered 500 once in the browser during the same period. With the current code and database it answers 200
  (single and 40 parallel requests, all three modules). The route logs `[GET /sync/pull] <message>` before returning 500; if it
  recurs, that line in the API terminal names the cause. It belongs to the offline work (F01-B/C touched `routes/sync.js` on
  2026-12-04); nothing in this project reaches it.

## Linux validation (U6, 2026-12-06)

Lab in Docker on `node:22-alpine` (the API image's musl base; not a publication image), real `readDocument` worker code, test corpus PDFs, `maxPages: 5`:

| Run | Reads | Failed | RSS samples (MB) |
| --- | --- | --- | --- |
| Fixed code, sequential | 300 | 0 | 88, 89, 90, 85, 85, 91 (flat) |
| Fixed code, 3 in parallel | 300 | 0 | 116, 123, 90, 106, 126, 92 (returns to baseline) |
| Code before the fix (`prefix` variant) | did not finish within the 170 s limit | n/a | n/a |

No sustained memory growth on Linux with the fix. The Windows crash (`0xC0000005`) is specific to the native addon teardown there; it was not reproduced on musl even without the fix, so the Linux run validates the fix does not regress, not that Linux ever crashed.
