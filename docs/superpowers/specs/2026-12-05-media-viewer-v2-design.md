# Media Viewer V2: stability, gestures, OCR selection and responsive text panel

Status: implemented and browser-verified 2026-12-05. Scope: the shared `AdvancedFileViewer` (`@runly/ui`) and its
runly.files host (`FilesContentViewer`). The OCR engine, models, decoders, recognition profiles and indexing are
unchanged.

## 1. Reported defects and reproduced root causes

Reproduced in Chromium (Playwright, desktop 1440 px and phone 390 px with touch) before any change, with a generated
label image and a synthetic recognition result routed for it (`.e2e/viewer-v2-repro.mjs`, `.e2e/viewer-v2-toast.mjs`).

| Report | Reproduced | Root cause |
|---|---|---|
| Copying OCR text gets confused with copying the image | Yes: with one OCR word selected, Ctrl+C left `image/png` in the clipboard and showed two toasts ("Imagen copiada" and "Texto copiado") | Two capture-phase `keydown` listeners on `window`: the viewer's "copy image" shortcut and the host's OCR copy. `stopPropagation()` does not stop another listener on the same target, so both ran; the image write (it fetches the file first) finished last and won. |
| Closing the copy toast closes the viewer | Yes, desktop and phone: clicking or tapping a toast (its close button or its body) closed the viewer | The sonner `Toaster` lives outside the Radix dialog. Any pointer down there is an "interaction outside" and Radix dismissed the dialog; the guard only covered an active pinch/pan. |
| Gestures close or "restart" the viewer with OCR on | Yes, phone: in text mode a vertical drag on the image (not on a word) closed the viewer; a horizontal one changed file | The touch gesture hook kept swipe-down-to-close, swipe-between-files, long-press sheet and tap-to-hide-chrome active while selecting text. At zoom <= 1 (for example after pinching back out) any one-finger move became a swipe. |
| Zoom seems to reload the page | Not reproduced as a document reload in Chromium (0 main-frame navigations, same `<img>` node across wheel zoom, drag and release outside). Contributing causes fixed | (a) The swipes above at zoom 1 swap the file or close the viewer, which reads as a reset. (b) The open file was tracked by list index: a files-list refetch that reorders or extends the list swapped the file under the viewer. (c) A session token refresh recreated the image-variant resolver, which re-signed and swapped the open image. (d) A transient refetch error of the recognition result dropped the display-copy decision, so a HEIC preview could fall back to an undisplayable source. (e) Pull-to-refresh and page pinch over the chrome (top bar, panel) were not blocked while the viewer was open. |
| The OCR modal takes too much space | Yes | A floating glass card over the image (bottom on phones, right on desktop) that hid part of the photo and mixed actions, hints and text. |

Not verifiable here: a real iOS Safari tab reload under memory pressure when the full-resolution original replaces the
display copy on zoom. Mitigation shipped: the redundant `will-change: transform` on the `<img>` (an extra composited
layer of the full bitmap) was removed. Physical iPhone verification remains pending.

## 2. Architecture after the change

- `AdvancedFileViewer` keeps one transform state (`useViewerImageTransform`) separate from queries and from the dialog
  lifecycle. Opening/closing the panel, toasts, refetches and new published versions do not reset zoom, pan or rotation;
  the fit scale follows the new available size and the zoom multiplier is kept.
- Dialog: `onInteractOutside` always prevented (the viewer covers the screen, so "outside" is another layer: toasts,
  menus, the end of a drag). It closes with its X, Escape or swipe down (explore mode only). Escape closes the side panel
  first; the host clears an OCR selection before that.
- While open: `document.documentElement.style.overscrollBehavior = "none"` (no pull-to-refresh), and a non-passive
  `wheel` listener on the dialog prevents ctrl+wheel page zoom. Both are removed on close.
- Text panel (`ViewerTextPanel.jsx`): in flow beside or below the surface, never over it.
  - Sidebar when width >= 900 px or a landscape phone (width >= 640 and wider than 1.5x the height): 360 px default,
    300-560 px (max 45% of the viewport), resizable by pointer or arrow keys on a `separator`, width remembered in
    `localStorage`, independent scroll.
  - Bottom sheet otherwise: compact (72 px), mid (42%) and expanded (88%), `flex-basis` so the image refits above it.
    Only the handle drags it (`touch-action: none` there); the text scrolls with `overscroll-behavior: contain` and never
    moves the sheet. Release logic in `lib/viewer-sheet-snap.js` (tested). The filmstrip hides while the sheet is open.
  - Header: "Explorar / Seleccionar texto" switch (`aria-pressed`, Lucide `Hand` / `TextSelect`) and close.
- Modes (`textMode` prop: `{ active, onChange, selectionCount, copySelection, copyAll }`): the panel opens in select mode
  and closing it returns to explore. In select mode one finger never swipes, closes, opens the actions sheet or hides the
  chrome; pinch and pan-when-zoomed keep working; a second finger cancels a pending word press.
- Contextual copy: in select mode the viewer's Ctrl/Cmd+C action is "Copiar texto seleccionado" (disabled without a
  selection, so the key falls back to the native copy); "Copiar imagen" keeps Ctrl+C only in explore mode and is always
  available as its own button and menu item. A native text selection (panel text) always gets the native copy. The host
  writes once and shows the success toast only after `navigator.clipboard.writeText` resolved; toasts share one id.
- Selection sync: the panel renders recognized words as spans grouped by line. Selecting on the image highlights the
  span; clicking a span selects the region on the image; search navigation scrolls the panel to the active match and
  highlights it on the image without moving the image. Touch long press on a word selects its line.
- Overlay: unchanged geometry (SVG `viewBox` in the OCR canvas space inside the transformed box), so zoom, pan, rotation,
  panel open/close and viewport changes keep it aligned. It is memoized so pan/zoom frames do not re-render it.
- runly.files: the explorer tracks the open file by id; the variant resolver reads the token through a ref; only access
  errors (401/403/404, or no data at all) hide the recognition result.

## 3. Verification (2026-12-05)

`node .e2e/viewer-v2-verify.mjs all chromium`: 112/112 checks on the final code (two full runs and one desktop run). One
earlier run failed once at 1440 px on the 30 s refetch check and the script stopped there; it was not reproduced in the
three later runs and its cause was not determined (the dev server is shared with other sessions editing the tree).

- Desktop Chromium 1280x900, 1440x900, 1920x1080: sidebar, select mode on open, Ctrl+C copies exactly the selected
  serial number (`text/plain` only, one toast), closing the toast keeps the viewer, sidebar click selects on the image,
  "Copiar imagen" writes only `image/png`, search highlights the region, wheel zoom to 400% + drag released outside the
  window keeps the viewer and the same `<img>` node, overlay vs image bounding box delta 0.00 px at 400%, sidebar
  toggled 6x keeps the zoom, sidebar resize by keys and drag, 30 s refetch with a new published version keeps viewer,
  zoom and image, Escape closes panel then viewer, 0 main-frame navigations while open, no console errors, open/close
  5x.
- Phone emulation (Chromium, touch) 320x640, 390x844, 430x932 and tablet 820x1180: bottom sheet, no horizontal
  overflow, tap selects a word, swipe down in select mode keeps the viewer, two-finger pinch zooms to 400% in select
  mode, handle tap expands, internal text scroll does not move the sheet, real touch drag (CDP) on the handle settles on
  compact, "Copiar selección" copies the word, tapping the toast keeps the viewer, rotation to landscape switches to the
  sidebar and keeps the viewer and image, 0 navigations, no console errors.
- Unit: `packages/ui/src/lib/__tests__/viewer-sheet-snap.test.js` (2/2), `content-overlay.test.js` (14/14).

Not executed: Playwright WebKit on Windows crashes on the Files screen before the viewer opens (the login page loads),
so there are no WebKit/Safari results; no physical iPhone or Android device; Edge not run separately (same Chromium
engine); dark theme not visually checked (the app theme is its own setting, the panel only uses theme tokens); a real
"Alta precisión" reprocess against the content worker (simulated by a new published version).

## 4. Pending

- Physical iPhone (Safari) and Android (Chrome) pass, including the original-on-zoom memory behaviour.
- "Centrar en la imagen" for a selected sidebar word (explicit pan to a region) was left out.
- Signed URL expiry while the viewer stays open more than the URL lifetime still needs a reopen.

## 5. Publication (2026-12-05)

Code on `main`: `37619d2f6`. Frontend only, so only the web image was rebuilt; API, worker, content worker and the
Installer are unchanged.

`web-latest` before this release was built at 2026-12-06T02:26Z with `build-push.mjs` from the working tree (no
immutable tag; its bundle contains Home U5 from `1cc124d4b`). To keep everything already published and avoid shipping
unpublished work, the image was built with `infra/docker/release-selective.mjs` from release commit `c657f9e19ce4`
(local tag `release/media-viewer-v2-c657f9e19ce4`): `origin/main` at `5d3b4f8e4` plus exactly the change of `37619d2f6`
(identical diff). Between `1cc124d4b` and `5d3b4f8e4` the web side only adds already-pushed, API-independent fixes.

| Image | Immutable tag | Digest (amd64) | Previous `-latest` (rollback) |
|---|---|---|---|
| web | `web-c657f9e19ce4` | `sha256:c9b0325f557ed543838a3fe83df87fd2ea72129dd9662ee30a3010d29c6ed43d` | `sha256:4a362aeca6ca1b8ed1655574cca86890c9627336f1e11ecdd52c9ee7f9313d3e` |

`web-latest` is an index pointing exactly at that digest (verified in the registry). Before publishing, the bundle was
checked for the new viewer and for Home U5; standalone, the container answers like the previous image (500 from the
website gate without the `api` service).

Update: `cd /opt/runly-installer && ./update-local.sh`. Rollback (on the publishing machine), then the same update:

```bash
docker buildx imagetools create -t raulbellosom/runlyerp:web-latest raulbellosom/runlyerp@sha256:4a362aeca6ca1b8ed1655574cca86890c9627336f1e11ecdd52c9ee7f9313d3e
```
