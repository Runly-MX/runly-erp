# Runly Bump F06-AVI: Premium Audiovisual Integration A05-A08

Status: closed in browser emulation, 2026-12-09. Local commits on `main`, not pushed. Founder Preview stays off.

Scope:
- the A05-A08 runtime files of the Premium Integration RC1 package;
- the cover, backdrops and parallax;
- the shadow and the markers;
- three effects;
- the 14 effect sounds with a realtime mix;
- the A09 music integration points.

F06-BI improvements are kept. Characters (Art RC2.1), arena (Crystal Islands), physics and the server are unchanged.

## 1. Package verification

| Package | Size | SHA-256 | CRC | Role |
|---|---|---|---|---|
| `runly-bump-premium-integration-a04-a08-rc1.zip` | 3,979,467 B | `59f1b3b7a2c1bee0ab85c8806c747baf49b72e8dbfa00f210e5b9654ca780bb7` | pass | source of the delta |
| `runly-bump-premium-master-backup-a04-a08-rc1.zip` | 77,906,034 B | `ee4565bbae1898035b4954c6cef70f31c470d2094f67f3e638a49c83b06361a3` | pass | backup only, not imported |

Both originals are untouched in Downloads; extraction went to a scratch folder.

What was checked in the integration package:
- `checksums.sha256` (91 entries, the whole package except itself) verifies.
- `SOURCE.sha256` pins the 48 delta files. Every delta file matches `SOURCE.sha256` and `manifest.json` in size and
  SHA-256 (`scripts/bump-premium-import.mjs --check`: 48 match).
- The manifest audits 14 source ZIPs (A04 runtime and assets, plus the runtime and assets of every A05-A08 collection).
  All pass CRC and their own checksum files.
- No unsafe paths.
- `START-HERE.md` read and followed. It says:
  - A04 is already integrated and must not be re-imported;
  - A09 (music) and the Founder Edition cover are still pending;
  - the mix policy is a reference, not a realtime implementation;
  - the 120 KB effects budget is per format.

The 48 files come from six runtime ZIPs:
- sound collection: 28;
- A07 effects: 6;
- A06 UI: 4;
- A05 parallax: 4;
- A05 menu: 4;
- A05 cover: 2.

## 2. Integrated files

`scripts/bump-premium-import.mjs --src=<extracted package>` copied the 48 files byte for byte into
`apps/desktop/src/assets/games/bump/{brand,fx,audio/sfx}`:
- nothing was re-encoded, resized or recompressed;
- each folder gets a `SOURCE.sha256` and a `PROVENANCE.json` (source ZIP, path, SHA-256);
- `brand/SOURCE.sha256` keeps the 11 F06-BI lines;
- `.gitattributes` keeps SVG bytes unchanged on checkout (`-text`), so `markers.svg` stays equal to its pin;
- a unit test rejects any file in those folders that is not pinned.

The full table (dimensions, weights, budgets, consumers) is in `RUNLY_BUMP_ART_INVENTORY.md`, section 7.

## 3. Cover and backdrops

**Cover (A1).**
- The catalog card uses `srcset` (low 640w, high 1280w) and `sizes="(min-width: 640px) 360px, 92vw"`, so the browser
  picks the tier by displayed width and DPR.
- Only one tier is fetched: desktop DPR 1 gets the low tier, phones get high.
- The cover art has no logo, and the card adds none, so no brand mark is duplicated.
- The "Labs" tag stays.
- If the image fails, the F06-BI CSS composition comes back (`data-provisional`).

**Backdrops (A2).**
- `backdropChoice(w, h, dpr, quality)` picks the orientation from the viewport aspect. It picks the tier from the
  physical pixels needed, with DPR capped by the graphics quality.
- The image is drawn with `object-fit: cover`, never stretched.
- Two scrims keep text readable:
  - menu: radial navy, 0.42 to 0.08;
  - setup, together, lobby, statistics and settings: linear navy, 0.62 to 0.78.
- Small text over the art gets a soft text shadow.
- A failed image leaves the previous navy gradient.

## 4. Parallax (A2b)

- The front layer drifts at most 12 CSS px: keyframes (8,-6), (0,-9), (-8,-5) over 18 s.
- Its box overscans by 12 px on every side, so no edge ever shows. Tailwind preflight's `img { max-width: 100% }` had
  capped the width and left a 10 px strip in portrait; fixed with `max-width: none`.
- Opacity is 0.65 on landscape and 0.45 on portrait.
- It never takes input (`pointer-events: none`).
- With reduced motion it is not rendered and not fetched.
- The CSS animation pauses with the page when the tab is hidden.

**Cost**, Chromium, Pixel 7, 5 s in the menu, with the premium layers and with them blocked:

| | Premium | Blocked |
|---|---|---|
| Frames | 60 fps, p95 16.7 ms | same |
| Main-thread CPU | 254 ms | 219 ms |

The 35 ms per 5 s is the backdrop decode plus compositing. WebKit (software raster in emulation) ran the menu at about
7 fps in both runs: 6.9 premium, 7.9 blocked. That is the emulator's raster ceiling (see F06-BI, section 5), not a
parallax cost.

Decision: the parallax stays on in the light quality too, because no measurement showed harm. The light tier already
gets the low files. This should be re-checked on a physical low-end phone.

## 5. Premium UI

**Shadow (A3).**
- The sprite replaces the canvas ellipse; it never adds a second one.
- It is anchored at the feet and scaled with the 2.5D ground compression.
- Collisions and physics are untouched.
- The ellipse remains as the fallback.

**Markers (A5).**
- The SVG's 8 symbols keep the shapes of `render/identity.js`. The game paints each with its slot colour and writes the
  number in navy `#141b39`.
- Each symbol is rasterised once per slot at 128 px.
- The local player's marker keeps the double white ring: a white halo is added to the sprite, plus the existing ring.
- Labels keep their grouping and de-collision.
- The DOM accessibility layer is unchanged.
- Canvas shapes remain as the fallback.

**Texture (A7).** Optional, pinned and not used; reasons in the inventory, section 7.

## 6. Effects

Effects are timed in real time (`performance.now()`), not by simulation ticks. They are driven only by confirmed events.
Each event is deduplicated by a key: tick or `k`, type, actors, round. At most 256 keys are kept, for 10 s. At most 24
effects are active.

| Effect | Frames | Timing | Trigger | Reduced motion | Notes |
|---|---|---|---|---|---|
| A4 impact | 6 | 100 ms, one shot | `hit`, `clash` | not drawn, not fetched | frozen at the contact midpoint |
| A4b brace | 6 | 120 ms per loop | Brace held | static indicator only; strip not fetched | the 0.57 compression is in the art; the competitive indicator stays, the shimmer draws under it |
| A6 celebration | 8 | 800 ms, one shot | round winner | not drawn, not fetched | fetched at the first round end; on `matchEnd` it is skipped when the match winner equals that round's winner, so a match that ends with its last round plays one celebration (D6) |

- The low graphics tier draws none of the three, as F06-BI already did for its code effects.
- Physics, the network protocol and the server are untouched.

## 7. The 14 sounds

- All 14 cues are used as delivered: OGG (Opus) and M4A (AAC-LC). Nothing was recompressed or edited.
- One format per browser:
  1. `canPlayType` picks OGG Opus first, then M4A.
  2. The first cue (`go`) is decoded as a probe. If decoding fails, the other format is tried.
  3. If both fail, the previous synthesized cues play.
- The verification checks that only one format is fetched (14 files): OGG 52,185 B, M4A 78,347 B.
- Firefox with OGG forced off took M4A and decoded it in 184 ms.
- Decode time for the whole set:
  - Chromium: 17-72 ms of decode, 83-177 ms wall clock;
  - Firefox: about 500 ms of decode, 209 ms wall clock.
- Decoded memory: 963,840 B for all 14 cues.
- Loading: sounds load when a match starts with sound on, never at Runly start.
- Shared preferences (general, effects and music levels of Runly Games) and the mute toggle are kept.
- With sound off nothing is fetched.
- Saltos and Orbit audio are untouched; the F03 regression covers them.

## 8. Mix policy

**Policy.** The values come from `mix-policy.json` of the sound collection, in `audioMix.js`:
- 8 voices, at most 5 non-critical, so 3 are reserved for critical and results cues;
- per group: remote 2, combat 3, local 3, critical 4, results 2;
- per-cue priority, gain and cooldown;
- `warning`, `sudden`, `fallMe` and `matchWin` have the highest priorities.

**Realtime admission.** The collection's offline planner was rewritten for live events:
- a cue is admitted, rejected (cooldown, group full or capacity), or admitted by fading out lower-priority voices over
  8 ms;
- tails are bounded (`maxTails` 4);
- the same event key never plays twice, so a remote event that arrives twice makes one sound.

**Output.**
- The effects bus goes through a limiter (DynamicsCompressor, threshold -5 dB, ratio 20, knee 0, attack 1 ms).
- The bus is pre-scaled to cancel the compressor's automatic makeup gain.
- Music (A09) has its own bus, ducked by critical and results cues.

**Measured** in browser runs, with output muted on the test machine:

| Case | Admitted | Rejected | Preempted | Max voices (physical) | Limiter peak |
|---|---|---|---|---|---|
| Chromium desktop, 8 players | 33 | 5 (cooldown) | 1 | 4 (4) | 0.83 |
| Chromium portrait, 8 players | 63 | 5 (cooldown) | 1 | 4 (4) | 0.80 |
| Chromium perf match, 8 players | 49 | 5 (cooldown) | 1 | 5 (5) | 0.55 |
| Chromium landscape, 2 players | 7 | 0 | 0 | 2 (2) | 0.62 |
| Firefox desktop, 4 players | 29 | 0 | 0 | 2 (2) | 0.57 |

Peaks:
- They range from 0.55 to 0.83 (-5.2 to -1.6 dBFS). Nothing clipped.
- They sometimes exceed the policy's 0.78 ceiling, by up to 0.5 dB. The compressor's 1 ms attack lets the first
  transient of a loud stack through.
- This was left as measured and not tuned blind. Lowering the threshold would quiet every cue, and that needs a human
  listening check.

## 9. A09 preparation (no music files)

`audio.setMusic(track)` is wired:
- `menu-loop` on menu screens, `lobby-loop` in the lobby, `match-loop` in a match, `null` when muted;
- lazy fetch and decode;
- a sample-exact Web Audio loop;
- a 600 ms crossfade;
- at most two decoded buffers;
- ducking under critical cues;
- the shared "Música" level.

With no file, `audioUrl()` returns `null` and nothing happens. No provisional music was added. File requirements are
in the inventory, section 8.

## 10. Performance compared with F06-BI

Chromium, Pixel 7 emulation, empty cache, private pair (API 4090, preview 5290), `scripts/bump-f06avi-perf.mjs --ab`.

| Phase | F06-BI transfer | F06-AVI transfer | F06-AVI Bump files | CPU | Frames |
|---|---|---|---|---|---|
| Runly start | 3,054 KB, 0 Bump | 3,054 KB, **0 Bump** | none | 717 ms | |
| Catalog | 74 KB | 144 KB | cover high (116.6 KB) | 283 ms | |
| Bump menu | 1,058 KB | 1,169 KB | adds backdrop portrait low and front (104 KB) | 254 ms / 5 s | 60 fps, p50 16.7, p95 16.7, p99 16.8 ms |
| Lobby (private room) | n/a | 2 KB | API only | 245 ms | |
| Match start | 654 KB | 767 KB | adds shadow, brace, impact, markers (57 KB) and 14 OGG cues (52 KB) | 2,395 ms | 60 fps, p95 16.7, p99 16.8 ms |
| First round end | n/a | 48 KB | celebration low (47.6 KB) | | |
| Match end | n/a | 6 KB | crown | | |
| Close | 1 KB | 0 KB | none | 171 ms | |

The A/B run blocks the premium images; the sounds still load:

| | Premium | Blocked |
|---|---|---|
| Match CPU | 2,395 ms | 1,868 ms |
| Match frames | p95 16.7 ms | p95 16.7 ms |
| Render p95 | 16.8 ms | 16.7 ms |

So the effects, markers and shadow cost about 0.5 s of main-thread time over the measured match on an unthrottled
desktop CPU, with no frame-time change. The measured window is longer than one round.

Memory:

| | F06-BI | F06-AVI |
|---|---|---|
| Decoded images, menu | n/a | 12.9 MB |
| Decoded images, match | n/a | 5.7 MB |
| Decoded audio | n/a | 0.96 MB |
| JS heap before opening | 21.0 MB | 21.0 MB |
| JS heap at match end | 22.9 MB | 23.5 MB |
| JS heap after close | 22.6 MB | 23.2 MB |
| Canvases after close | 0 | 0 |

WebKit, iPhone 13 emulation:
- Same transfers as Chromium.
- Frames are bound by software raster:
  - menu: 6.9 fps premium, 7.9 fps blocked;
  - match: 17.7 fps premium, 18.7 fps blocked, p95 66 ms in both.
- About 1 fps of difference, inside the 3 fps run-to-run swing recorded in F06-BI.
- Emulation only.

## 11. Captures

All captures are browser emulation, not physical devices.
- `.e2e/shots/runly-bump-f06avi/verify` holds catalog card, menu, setup, match, round end and results for each case:
  - Chromium desktop, light and dark;
  - Chromium phone, portrait and landscape;
  - WebKit phone, portrait and landscape;
  - Firefox desktop, OGG and M4A;
  - reduced motion;
  - premium layers blocked;
  - light quality.
- `.e2e/shots/runly-bump-f06avi/compare` holds before/after sheets: the same build with the premium layers blocked
  (F06-BI look) beside F06-AVI, for catalog, menu, setup, match, round end and results.

Not produced: video recordings of the effects. The strips are short (100-800 ms) and stills show single frames only.

## 12. Validation and regressions

Verified: 2026-12-09 (private API 4090 + preview 5290, browser emulation; audio output muted on the test machine; no
physical device).

| Check | Result |
|---|---|
| F06-AVI verification: 12 cases, three engines, 2/4/8 players, both themes, both qualities, reduced motion, blocked premium files, forced M4A | 251/251 before the reduced-motion change; on the final build 250/251, the one failure a check race fixed and rerun 3x (24/24) |
| F03: solo matches, 12 phone cases and desktop, Chromium and WebKit, Saltos and Orbit regressions | 340/340 |
| F04: two real users, online rooms, reconnect | 41/41 |
| F05: invitations, lobby rules, statistics, settings | 44/44 |
| Lab, three engines | 139/139 |
| Unit tests: Bump (vfx, audio mix, pinning), Orbit, shared games, shared Bump logic | 96/96 |
| Unit tests: MirAI sounds and assets, games server and social | 21/21 |
| ESLint, whole repository | clean |
| `pnpm build:web` | OK |

Fallbacks verified with every premium file blocked:
- the cover falls back to the composition;
- the backdrop falls back to the gradient;
- the sounds fall back to synthesis;
- the match, round end, results and rematch all work;
- there are no page errors.

Every case also checks:
- no Bump file at Runly start;
- the simulation follows real time (ratio 1.00);
- one game loop;
- after close: no loop, no canvas, no audio.

**WebKit audio.** Playwright WebKit on Windows has no `AudioContext`. In WebKit the check is that no sound file is
fetched and the match is unaffected. Safari's real audio path is not verified.

**Test-target incident (investigated, fixed).**
- The first round of browser runs talked to the shared dev API (4010) instead of the private one. The cause:
  `build:web` bakes the API URL from the root `.env`, and the preview build's `runtime-config.js` was empty.
- Those runs only read data, created in-memory rooms and requested tickets whose sockets were refused. No data was
  written.
- Fix: the private preview's `dist/runtime-config.js` sets `RUNLY_API_URL` to 4090.
- Both F06-AVI scripts now abort if the preview talks to any API other than 4090.
- Every figure in this report comes from the reruns against 4090.

**Flaky check.** One earlier `firefox-m4a` run timed out loading the Runly home page. It happened during the 4010
period. It has not recurred in four runs against 4090. It was a slow login, not a game failure.

**Race found and fixed.** In the last full run, the 2-player landscape case failed "no celebration yet": 250/251. The
snapshot of fetched effect strips was taken after a 2.5 s window, and a 2-player round can end inside it. The
celebration had been fetched correctly, at its round end. The snapshot is now taken when play starts. The case then
passed three runs in a row (24/24 each). The other 227 checks of that run passed on the final build.

## 13. Inventory

`RUNLY_BUMP_ART_INVENTORY.md`:
- section 7 lists the delivered files, sizes, budgets and consumers, the phase regrouping, the per-format audio budget
  and the A7 decision;
- section 8 lists what remains (A09 music, A10 final master and themed cover) and the A09 requirements.

## 14. Commits

| Commit | Change |
|---|---|
| `a1fc37ad5` | Import of the 48 delta files, per-folder pins and provenance, unit test |
| `77e49d9a4` | `.gitattributes`: Bump SVG bytes unchanged on checkout |
| `4efd71b35` | Runtime: cover, backdrops, parallax, markers, shadow, effects, realtime mix, A09 hooks |
| `6df551e9c` | F06-AVI browser verification script |
| `9a98e6a5e` | Per-phase performance script, private-API guard |
| `d69cedc35` | Reduced motion skips the undrawn effect strips; verify snapshot at play start |
| `4089da9fb` | Inventory sections 7-8 and this report |

## 15. Result types and pending work

| Area | Status |
|---|---|
| Automated validation | done (section 12) |
| Visual review | done by the engineer on emulated captures. Presented for review, not declared approved. |
| Audio | technically verified: format, decode, voices, peaks, dedupe, fallback. **No human listening.** Test output was muted, so no audible approval is claimed. |
| Physical certification | none: no physical iPhone or Android, no real Safari audio |

Pending:
- human listening of the 14 cues in the mix, including the 0.78 ceiling question (section 8);
- physical phones: parallax and effects cost, marker crispness at real DPR, Safari audio;
- A09 music and the A10 themed cover and final master;
- VPS WebSocket proxy (unchanged since F06-P);
- **Founder Preview: off.** Enabling it is the owner's decision, after the checks above. No push, publication or
  deployment was made.
