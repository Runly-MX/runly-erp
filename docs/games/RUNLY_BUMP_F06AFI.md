# Runly Bump F06-AFI: Audio Final Integration, Premium Release Candidate and Founder readiness

Status: closed in browser emulation, 2026-12-10. Local commits on `main`, not pushed. Nothing published, deployed or
activated. **Founder Preview stays off.** F06-AFI is a complementary phase: the official roadmap is not renumbered,
and Survival Together, Bump Ball and Crystal Rescue are not started.

Scope:
- lab isolation after the F06-AVI incident (subphase A);
- the A09 soundtrack: three loops driven by game state, with crossfade and ducking (subphase B);
- one protected output for music and effects, with a hard 0.75 ceiling (subphase C);
- certification and regressions on the final build (subphase D);
- the Founder release-candidate dossier (subphase E).

How to read the results. Every result is labelled with one of these result types:
- decode verified;
- automated playback (headless browser, muted output);
- captured output (the limiter output recorded inside the page);
- offline simulation (OfflineAudioContext);
- Windows WebKit build (not Safari);
- mobile emulation.

**Not done in this phase:**
- no human listening;
- no physical phone;
- no real Safari.

None of these results is a listening approval or a device certification.

## 1. Packages

| Package | Use | Evidence |
|---|---|---|
| `runly-bump-premium-master-integration-v1-rc1.zip` | source | see the evidence list below |
| `runly-bump-premium-master-backup-v1-rc1.zip` | backup only | not imported, not extracted into the repo |

Evidence for the source package, re-verified 2026-12-10:
- SHA-256 `de39ad759e892298a45ea47223b6fc8caa5a98baa78326dee82ff05894526f4e`, as stated in the brief;
- the ZIP CRC test reports no errors (127 entries);
- `checksums.sha256` validates the whole package;
- `SOURCE.sha256` lists 54 delta files.

Both files stay in Downloads, unmoved and unmodified.

`scripts/bump-premium-import.mjs --check` compared all 54 delta files with the committed assets and all 54 match:
- **48 earlier files**: A04 brand, RC2.1 characters, the E09 effects set, A05-A08 premium art, the 3 VFX and the 14 SFX.
  They are byte-identical to what F06-BI and F06-AVI committed, so nothing artistic changed.
- **6 new files**: the A09 loops, imported byte for byte with
  `--only='^audio/[a-z]+-loop\.' --package=runly-bump-premium-master-integration-v1-rc1 --source=runly-bump-original-soundtrack-runtime-v1-rc1.zip`.

What was imported:
- the loops are pinned in `assets/games/bump/audio/SOURCE.sha256`, with provenance in `audio/PROVENANCE.json`;
- the pin test covers `brand`, `fx`, `audio` and `audio/sfx`;
- the reference contracts are copied to `docs/games/contracts/bump-a09/`.

The lab HTML of the package is reference only: it is not in public assets.

| Track | Use | BPM | Loop | Samples at 48 kHz | OGG bytes | M4A bytes |
|---|---|---|---|---|---|---|
| Jelly World (`menu-loop`) | menu, setup, statistics, settings, lab | 96 | 80 s | 3,840,000 | 806,524 | 995,931 |
| Jelly Friends (`lobby-loop`) | multiplayer lobby | 120 | 64 s | 3,072,000 | 709,312 | 792,477 |
| Crystal Rush (`match-loop`) | match, rounds, sudden death | 128 | 60 s | 2,880,000 | 695,014 | 751,180 |

## 2. Subphase A: lab isolation

### The incident

In F06-AVI, some lab runs reached the shared development API on port 4010 instead of the private pair.

Root cause:
- `VITE_RUNLY_API_URL` works when set at build time (verified). However, any build run without it silently takes the
  `.env` value.
- The preview's `runtime-config.js` was `{}`.
- `runtimeConfig.js` also falls back to `localhost:4010` when nothing is configured.

So a port check alone could not detect the mismatch.

A second finding: the E2E user "MirAI Claude" is Runly Admin in both "Racoon Devs" and "Runly Pruebas E2E". A fresh
browser opens Racoon Devs:
- F04, F05, capture and socket-stress already pinned the company;
- F03, the lab, the F06-AVI verification, perf, transfer and the WebKit bench did not.

### Built

**Lab identity** (`apps/api/src/lib/lab-identity.js`, `/health`):
- only when `RUNLY_LAB_ID` is set (never in production), `/health` reports `lab: { id, db }`;
- `db` is a fingerprint of host, port and database name (sha256, 16 hex digits), never the URL.

**Identity file**: `node scripts/bump-lab.mjs prepare` writes `.e2e/bump-lab/identity.json` with lab id, API, web,
database fingerprint, the E2E company and the auxiliary auth origin. It refuses:
- ports 4010 and 5173;
- the `.env` API URL;
- empty or ambiguous values.

`config` writes the preview's `runtime-config.js` and `check` runs the preflight.

**Shared preflight** (`scripts/lib/bump-lab.mjs`), run before any sign-in or room creation:
1. the identity is valid;
2. `E2E_API` and `E2E_WEB` match it, if set;
3. the served `runtime-config.js` is not empty and points at the lab API with the lab id;
4. `/health` answers with the same lab id and database fingerprint.

Any mismatch stops the run before auth.

**Browser guard** (`createGuard().wrap(browser)`, every context of every script):
- HTTP to any origin other than the lab web, the lab API, the auth origin and Google Fonts (GET and HEAD only) is
  aborted and recorded;
- foreign WebSockets are closed;
- API requests whose `X-Runly-Company-Id` is not the E2E company are aborted;
- `runly-active-company` is pinned to the E2E company before any page script runs;
- any violation fails the run.

**Wired scripts**:
- verifications: `verify-runly-bump-{f03,f04,f05,lab,f06avi,f06afi}`;
- labs: `bump-f06avi-perf`, `bump-f06-capture`, `bump-f06bi-transfer`, `bump-f06bi-webkit-bench`,
  `bump-f06-socket-stress`, `bump-f06afi-ceiling`;
- `bump-f06-proxy-lab` uses the API half of the check.

**Negative self-test** (`scripts/bump-lab-selftest.mjs`): 36/36. It uses fake web, API and decoy servers. The cases are:
- the incident itself (empty runtime config);
- every identity, config and `/health` mismatch;
- the forbidden ports and `.env` URL;
- foreign HTTP, foreign WebSocket, a foreign company header, font POST, and the company pin.

### What the incident did and did not write

**Proven by code:**
- Solo play writes nothing server-side: results live in `localStorage`.
- Rooms and tickets live only in API memory.
- `gameMatchResult` is written only when an online match completes. During the incident the F04 lobby failed with
  WebSocket 403, so no online match completed.
- Settings and opt-in writes happen only in F05, which was pinned to the E2E company.

**Not proven: absence of evidence, not evidence of absence.**
- The 4010 process's memory and logs were not inspected, by instruction.
- Every sign-in creates a Supabase auth session. That is a write in every lab run, incident included.
- The unpinned labs ran in the Racoon Devs context and made reads there. The F06-AVI perf lobby phase created one
  in-memory room there and left it at once.

## 3. Subphase B: A09 music

**Director** (`musicDirector.js`, pure):

| State | Track |
|---|---|
| Menu, setup, statistics, settings, lab | Jelly World |
| Multiplayer lobby (`together`) | Jelly Friends |
| Countdown | keeps the previous track |
| Playing, round end, sudden death | Crystal Rush |
| Results | Crystal Rush for `RESULTS_HOLD_MS` = 2600 ms, then the origin (lobby online, menu solo) |
| Rematch inside the hold | Crystal Rush, no restart |
| Closed, sound off, music level 0 | silence |
| Tab hidden | context suspended (resumes where it was) |
| Solo pause | context suspended (resumes where it was) |
| Reconnection | no change (same screen and phase) |
| Company change | every source stops and decoded tracks are freed (`audio.reset()`) |

**Player** (`music.js`):
- explicit loop bounds: `loopStart` 0 and `loopEnd = min(80 | 64 | 60 s, buffer duration)`, so the 512 AAC padding
  samples are never played;
- 750 ms equal-power crossfade (sin/cos curves);
- at most two sources: a track still fading out is killed in 20 ms before a new one starts;
- sequence tokens drop stale loads, so rapid switches and closing during a fade-in are cancellable;
- a failed load fades to silence and records the failure.

**Memory:**
- phones (`deviceMemory` ≤ 4 or a coarse pointer) keep only the live and wanted tracks;
- desktop keeps one recent track as well, two decoded at most;
- the compressed bytes of each loop are kept (2.2-2.5 MB for all three), so a phone that frees a decoded track never
  downloads it again. This was found and fixed in this phase (section 6).

**Ducking:**

| Setting | Value |
|---|---|
| Gain | 0.38 (−8.4 dB) |
| Attack | 35 ms |
| Release | 260 ms |
| Overlapping ducks | the deepest wins and the release waits for the last one |
| Cues | `warning`, `sudden`, `fallMe`, `win`, `matchWin`, `go` |
| Added latency | none (it acts on the music only) |

**Preferences:**
- the shared Runly Games preferences, with no new keys and unchanged defaults;
- the reference mix is applied as fixed bus trims under the user's levels: master 80 % → limiter input, effects
  0.8 × effects level, music 0.42 × music level;
- no AudioContext and no fetch before a gesture, while muted, or at music level 0.

## 4. Subphase C: the ceiling

**Investigation** (`scripts/bump-f06afi-ceiling.mjs`, offline simulation, 12 s, 22 bursts, 96 events, 48 kHz):

| Chain | Sample peak | True peak | Samples over 0.78 | Clipped |
|---|---|---|---|---|
| A. F06-AVI compressor | 0.8933 (−0.98 dBFS) | −0.98 dBTP | 1,338 | 0 |
| B. Same chain, attack 0 | identical to A | | | |
| C. No protection | 1.5251 (+3.67 dBFS) | +3.67 dBTP | 7,824 | 1,750 |
| D. New limiter, effects | 0.7500 (−2.50 dBFS) | −2.48 dBTP | 0 | 0 |
| E. New limiter, effects and music | 0.7500 | −2.48 dBTP | 0 | 0 |

Cause of the 0.83-0.89 peaks:
- A DynamicsCompressor has no lookahead, a finite ratio and smoothed detection. The overs land 13-281 ms after each
  onset (median 46.5 ms), and attack 0 changes nothing.
- In F06-AVI the music bus and the synth fallback also bypassed it.

A compressor does not guarantee a hard limit, and the old chain is not presented as one.

**New output** (`limiterWorklet.js`, AudioWorklet `runly-peak-limiter`): music and effects both feed one master, then
the limiter, then the destination. Per sample, the required gain is `min(1, 0.75 / peak)`. The limiter then applies:
- a sliding minimum over 5 ms of lookahead (240 samples at 48 kHz);
- a moving average over the same window;
- an instant attack and an 85 ms release;
- stereo-linked gain;
- output delayed by the lookahead.

The result is a hard sample ceiling of 0.75 with exactly 5 ms of added latency. Unit tests: `limiter.test.js` (5).

Without AudioWorklet, the fallback is a compressor followed by a 0.75 hard clip. It still never exceeds the ceiling,
but it can distort, and the stats then report `limiter: "fallback"`.

**Voice policy, unchanged:**
- 8 logical voices, at most 5 non-critical;
- 8 ms fade on preemption;
- 2 music sources.

The stats measure the following separately:
- logical and physical voices;
- tails;
- music sources;
- total nodes;
- rejected cues (by reason), preempted and cut;
- priority cues rejected, preempted and cut.

## 5. Subphase D: certification (`scripts/verify-runly-bump-f06afi.mjs`)

### Chromium journey, solo with 8 participants

Desktop 1280×800, automated playback and captured output.

**Start and menu:**
- Runly start: no Bump file, no music and no AudioContext.
- Menu: Jelly World. The worklet limiter is active, and the OGG decodes to exactly 3,840,000 frames (no extra frames).
- Reported latency: lookahead 5 ms, base 10 ms, output 40 ms (headless Chromium values).

**Menu to lobby and rapid switches:**
- Menu → lobby crossfade: at most 2 sources.
- 9 rapid back-and-forth switches: 11 transitions, at most 2 sources, 1 at rest, and the final screen's track wins.
- One format fetched, and each track fetched once.

**Match:**
- The countdown keeps Jelly World, and play switches to Crystal Rush.
- Combat ducked the music on priority cues (3 ducks).
- Voices during combat: 4 logical, 3 non-critical.
- Sudden death: reached naturally on build `c5735dd8f`. On the final build it was not reached within 90 s, so the
  cues were injected and labelled (see the captured-output table).
- Results: Crystal Rush held, then Jelly World returned. Rematch: Crystal Rush once play starts.

**Stress burst** (300 cues posted at once, priority ones included):
- logical voices peaked at 8, physical at 12 (with tails), non-critical at 5;
- 0 priority cues preempted or cut;
- 132 repeats of the same priority cue were dropped by its own cooldown;
- music sources stayed at 1.

**Limiter, worklet stats over the whole run:**
- input peak 1.88;
- **output peak 0.7500, 0 samples over the ceiling, 0 clipped**;
- minimum gain 0.398.

**Hidden tab, close and reopen:**
- Hidden tab: context suspended. Visible again, solo stays paused and suspended until "Reanudar", then runs.
- Close and reopen ×3: no handle and no loop left after each close.
- Bump created 4 AudioContexts and closed 3 (one live). Runly's shared sound singleton (`callSounds`) is created once
  and is not Bump's.

### Online (Chromium)

Automated playback: a private room on the lab API, 1 person and 3 bots (4 participants).
- The lobby plays Jelly Friends, and the countdown keeps it.
- Play switches to Crystal Rush.
- At match end, the music returns to Jelly Friends after the hold.
- At most 2 sources; limiter within the ceiling.
- 9/9 checks.

### Preferences

Muted, music level 0 and volume 0, automated playback:
- no music fetched and nothing playing;
- muted: no AudioContext at all;
- 7/7 checks.

### Loops

Decode verified plus offline simulation. Chromium and Firefox, OGG and M4A, at 48 and 44.1 kHz: 24 decodes, two full
cycles each.
- At 48 kHz every file decodes to exactly its nominal length. Both decoders already trim the M4A padding.
- **At 44.1 kHz, Chromium's resampler returns one frame less** than nominal for every track (3,527,999 instead of
  3,528,000, for example). Firefox does not.
  - The player clamps `loopEnd` to the buffer, so the cycle is 22.7 µs short: a period error, not a gap.
  - The seam step at the wrap stays below the track's own p99.9 sample step in every case, and the wrap restarts at
    sample 0.
- 48/48 checks.
- Clicks are not declared inaudible: that needs human listening.

### Firefox

Automated playback.
- OGG case: menu → lobby crossfade, only OGG fetched.
- Forced M4A case (OGG refused): only M4A fetched, decoded at 3,840,000 and 3,072,000 frames, with no extra frames.
- Both cases: worklet limiter, at most 2 sources, ceiling held.

### WebKit (Windows build, iPhone 13 emulation)

- This build has no Web Audio: no music is fetched and the game opens and runs.
- **Safari is not certified.**

### Captured output

The limiter output was recorded in the page as 16-bit, 48 kHz WAV: `.e2e/shots/runly-bump-f06afi/audio/`, and in the
review ZIP. Analysed in Node with sample peak, 4× oversampled true peak (checked against a known sine: 0.707 sample
peak measures 1.014 true peak) and clipped samples.

Final build (regression run, `regression/audio/`):

| Capture | Length | Sample peak | True peak | RMS | Clipped |
|---|---|---|---|---|---|
| 1. Menu to lobby | 4.5 s | −11.6 dBFS | −11.6 dBTP | −25.9 dBFS | 0 |
| 2. Countdown to combat | 6.3 s | −3.0 dBFS | −3.0 dBTP | −21.6 dBFS | 0 |
| 3. Combat, 8 players | 6.0 s | −5.2 dBFS | −5.2 dBTP | −22.8 dBFS | 0 |
| 4. Warnings and the sudden cue, **injected** | 4.0 s | −6.0 dBFS | −6.0 dBTP | −19.7 dBFS | 0 |
| 5. Result and return to menu | 5.5 s | −12.9 dBFS | −12.9 dBTP | −25.5 dBFS | 0 |

On this run the arena did not reach sudden death within 90 s, so the lab played `warning`, `sudden`, `warning`,
`fallMe` and `warning` over Crystal Rush itself, and the file name says "injected".

Sudden death reached naturally was captured on build `c5735dd8f`, which has the same audio graph as the final build.
The later fix only keeps the compressed loop bytes. That capture is `audio/4-sudden-death-and-warnings.wav`: 5.0 s,
−5.7 dBFS and −5.7 dBTP, 0 clipped. Another run of that build peaked at exactly 0.75 (−2.5 dBTP).

Every capture stayed at or under −1 dBTP with 0 clipped samples. The limiter's own stats over the final-build journey:
input peak 1.93, output 0.7500, 0 samples over the ceiling, minimum gain 0.390.

The match in the capture run ended in a defeat for the person, so capture 5 is labelled "result", not "victory". The
`win` and `matchWin` cues are covered by the stress burst and the unit tests.

Participant counts:
- 8: this journey;
- 4: the online case;
- 2: F03 and F06-AVI (1 bot), and F04 (two people).

## 6. Performance

Chromium, Pixel 7 emulation (tight memory mode), empty cache, private pair, `scripts/bump-f06avi-perf.mjs --ab`.

| Phase | Bump transfer | Music | Music decoded | CPU | Frames |
|---|---|---|---|---|---|
| Runly start | 0 KB (0 Bump files) | none | 0 | 909 ms | |
| Catalog | 117 KB | none | 0 | 384 ms | |
| Menu | 1,958 KB | Jelly World OGG 788 KB | 29.3 MiB | 223 ms / 5 s | 60 fps, p95 16.7 ms |
| Lobby | 722 KB | Jelly Friends OGG 693 KB | 23.4 MiB (menu freed) | 250 ms | |
| Match | 1,531 KB | Crystal Rush OGG 679 KB | 22.0 MiB | 2,137 ms | 60 fps, p95 16.7 ms |
| Round end, match end, close | 48 / 5 / 0 KB | none again | 22.0 MiB, then 0 | | |

- **Defect found and fixed:** before the fix, the phone mode downloaded `menu-loop` three times (788 KB each), because
  freeing the decoded track also dropped the bytes and the preview serves `no-cache`. Now each loop is downloaded once
  per open: 2.16 MB of music for the whole journey.
- One decoded track at a time on phones: never all three (30.7 + 24.6 + 23.0 MB).
- A/B with music at 0: match CPU 2,564 ms against 2,137 ms with music. That difference is inside the run-to-run swing
  (the premium-blocked run: 1,834 ms). Frame times are identical (p95 16.7-16.8 ms). So there is no measurable music
  cost on this unthrottled CPU.
- JS heap: 21.4 MB before opening, 23.9 MB at match end, 23.5 MB after close; 0 canvases after close.
- Decode times: 157-188 ms (OGG, Chromium); 256-329 ms (M4A, Firefox); up to 560 ms at 44.1 kHz (Firefox).
- WebKit, iPhone 13 emulation: same transfers without music (no Web Audio in this build). Software raster bound:
  menu 7.3 fps, match 20.5 fps. Emulation only, comparable with F06-AVI.
- Phones and real CPU cost: **pending physical tests**.

## 7. Visual audit

Captures were reviewed on the final build:
- the menu over the backdrop;
- 8-player combat;
- results with the sudden-death chip;
- the together screen;
- settings with the shared music and effects levels.

No integration defect was found, so nothing changed visually:
- no new images;
- no artistic asset touched;
- A7 (jelly texture) stays pinned and optional.

The results panel stays on screen while Jelly World returns after the hold. That is intended: the music signals the
origin context and the person still chooses rematch, setup or exit.

## 8. Regressions on the final build

All runs are on the same final build (`dist` after commit `9f75d62d9`), private pair API 4090 / web 5290, in sequence,
one full pass. See `.e2e/shots/runly-bump-f06afi/regression/summary.txt`.

| Suite | Result | Notes |
|---|---|---|
| `bump-lab-selftest.mjs` | 36/36 | isolation negative tests |
| `verify-runly-bump-f03.mjs` | 345/345 | 12 phone cases, Chromium and WebKit, 2/4/8 participants |
| `verify-runly-bump-f04.mjs` | 41/41 | two people online, invitation by code and link, network drop |
| `verify-runly-bump-f05.mjs` | 44/44 | see the run note below |
| `verify-runly-bump-lab.mjs` | 139/139 | engine lab, Chromium, Firefox, WebKit |
| `verify-runly-bump-f06avi.mjs` | 251/251 | premium layer, 11 cases, three engines |
| `verify-runly-bump-f06afi.mjs` | 117/117 | this phase, all steps in one run |
| `bump-f06-capture.mjs` | 118 captures, 0 missed | |
| `bump-f06bi-transfer.mjs` | completed | the figures match section 6 |
| `bump-f06bi-webkit-bench.mjs` | completed | framing on 24.3 fps against off 23.9 fps (emulation) |
| `bump-f06-socket-stress.mjs` | 13/14, then 14/14 on rerun | intermittent, see the second note below |

Run note, F05, capture and socket stress. The first pass of these three stopped before any check, because the runner
started them without the E2E environment their headers require (`node --env-file=.env`). They were run again in the
documented way on the same build:
- F05: 44/44.
- Capture: 0 missed.
- Socket stress: 13/14. Its one failure is described in the next note.

That is a harness error in the runner, not a product failure.

Intermittent, socket stress, WebKit phone. One console error was recorded: "Fetch API cannot load …/health due to
access control checks". The facts:
- `/health` returns the correct CORS headers for the lab origin (checked with curl).
- The lab guard recorded no violation.
- The rerun passed 14/14.

Probable cause, not proven: WebKit words any failed or aborted cross-origin fetch this way. Here the fetch is Runly's
online detector (`packages/offline`) probing `/health`, which the test interrupts with a navigation. It is not specific
to Bump. It is kept open as a low-severity observation: a console message, with no user-visible effect seen.

Unit tests (`node --test`), 141/141:
- Bump: audio, mix, music, limiter, assets and pins;
- the shared simulation;
- Orbit engine and suit;
- shared games;
- API games server and social;
- `lab-identity`;
- MirAI game, game view and assets (Saltos).

`pnpm lint`: clean. `pnpm build:web`: built.

`verify-mirai-orbit.mjs` is MirAI's script, not the Orbit game. It is not lab-guarded, so it was not run (it would
target the default servers).

## 9. Founder release candidate

### Formal status

**Runly Bump Premium RC (F06-AFI): technical candidate, NOT APPROVED for Founder Preview.**

- Done:
  - every emulated and automated gate in sections 5-8 passes;
  - the art is unchanged and pinned;
  - the audio output is protected by a hard ceiling;
  - the lab can no longer reach foreign servers.
- Not done:
  - human listening;
  - physical Android and iPhone;
  - real Safari;
  - the VPS WebSocket proxy;
  - the owner's approval.
- Passing emulated tests does not authorize publication. **Founder Preview: off.** Enabling it is the owner's decision
  after the checklists below.

### Checklists

**Publication:**
- [ ] Owner approves the preview companies and their admins.
- [ ] Image built from a commit containing F06-AFI (`9f75d62d9` or later). No image was published in this phase.
- [ ] `RUNLY_GAMES_BUMP_ACCESS=preview` and `RUNLY_GAMES_PREVIEW_COMPANIES=<ids>`; `RUNLY_GAMES_REALTIME` on;
      `RUNLY_APP_URL` set.
- [ ] `RUNLY_LAB_ID` is **not** set on any real instance (it only adds `lab` to `/health`, but it belongs to labs).

**WebSocket proxy (VPS):** see the procedure below. Lab evidence from F06 is still valid (`bump-f06-proxy-lab.mjs`
8/8); it was not rerun here.

**Migrations:**
- [x] No new migration in F06-AFI. The F06 migration certification is unchanged (`bump-f06-migrations-lab.mjs` 21/21,
      2026-12-09).
- [ ] `prisma migrate deploy` runs at update time on each instance.

**Performance:**
- [x] Emulated budgets met: 0 Bump bytes at Runly start; music 2.16 MB per journey; one decoded track on phones;
      60 fps in Chromium emulation. Verified: 2026-12-10 (section 6).
- [ ] Physical phones: FPS, p95, warm-up after 3 matches, battery and heat (procedure below).
- [ ] Pilot limits unchanged: `RUNLY_GAMES_MAX_ROOMS=20`, 5 rooms per company, 200 sockets, a single process. **20-room
      pilot limit.**

**Audio:**
- [x] Ceiling: limiter output ≤ 0.75 in every run; captures ≤ −1 dBTP with 0 clipped samples. Verified: 2026-12-10
      (sections 4-5).
- [x] Loops: exact lengths, padding excluded, seams continuous in offline simulation. Verified: 2026-12-10.
- [ ] **Human listening** on headphones and on a phone speaker:
  - each loop through two cycles (seam);
  - each crossfade;
  - ducking depth;
  - the warnings over Crystal Rush;
  - limiter pumping in 8-player combat.
- [ ] Real Safari (iOS) decode and the M4A path.

**Physical tests:** the procedure below, on at least one Android and one iPhone.

**Rollback:**
- `RUNLY_GAMES_BUMP_ACCESS=off` (instant);
- `RUNLY_GAMES_REALTIME=off`;
- the previous image (no schema change in F06-AFI);
- removing the proxy include.

The music can be silenced per person with the shared music level. There is no server switch for the music alone.

### Risks

| Risk | Impact | Mitigation |
|---|---|---|
| No human listening yet | a seam click, harsh limiting or a crossfade dip could ship | listening checklist before preview |
| Safari/iOS untested | iOS may refuse OGG or delay audio | M4A path verified in Firefox; physical iPhone test required |
| Chromium −1 frame at 44.1 kHz | 22.7 µs short cycle | inaudible by expectation, not by listening; listening checklist |
| Limiter fallback on browsers without AudioWorklet | hard clip may distort at peaks | stats report `fallback`; modern targets have AudioWorklet |
| 5 ms output latency | effects 5 ms later | measured; below perception thresholds for this game, to confirm on phones |
| Phone CPU unknown | decode spikes (150-560 ms off main thread) | physical test, warm-up after 3 matches |
| E2E user in two companies | lab writes in the real company | company pinned by the guard; any non-E2E company header aborts the run |

### Physical test procedure (Android and iPhone)

Use the private reach described in `docs/games/PHYSICAL_TEST_GUIDE.md` §1, never a public URL. Turn on Labs in the
test company only. Record each item as pass, fail or note, with device, OS and browser.

1. **Setup.** Phone charged above 50 %, power saving off. Note battery % and the phone's temperature by touch.
2. **Open.** Runly start, then `/jugar`, then Runly Bump. The menu appears, and Jelly World starts after the first
   tap: not before it.
3. **Volume.**
   - The shared sound control at 0 is silent.
   - Mute is silent.
   - Music level 0: effects only.
   - Effects level 0: music only.
   - The phone's hardware volume works.
4. **Loops.** Leave the menu for 3 minutes (more than two cycles). Listen for clicks, gaps or jumps at about 1:20 and
   2:40.
5. **Crossfade.** Menu → "Jugar con compañeros" → back, 5 times. There must be no silence gap, no double music and no
   stuck track.
6. **Match with 8 players** (7 bots, 3 rounds).
   - FPS: the Labs panel shows `fps` and `p95`. Note them in round 1 and round 3.
   - Warnings and sudden death are heard over the music.
   - The music dips and recovers smoothly.
   - No distortion in crowded moments.
7. **Warm-up.** Play 3 matches in a row. Note fps and p95 in the third, plus battery % and heat.
8. **Results.** The victory or defeat cue is heard before the music changes. Rematch inside 2 s keeps Crystal Rush.
9. **Interruptions.**
   - Lock the screen and come back.
   - Switch apps and come back.
   - Receive a notification.
   - Solo stays paused and silent until "Reanudar".
10. **Reconnection** (two phones, online room): turn on airplane mode for 5 s on one phone. The match continues and the
    music does not restart.
11. **Orientation and touch.** Portrait and landscape: controls reachable, text legible, no element under the notch or
    the home bar.
12. **Close and reopen** 3 times: the music stops on close, and the app stays responsive.
13. Note anything that sounds wrong with the time it happened. Screen recordings with sound are welcome.

### VPS WebSocket proxy validation (do not run from this phase)

Run on the VPS by the owner, after the image with F06-AFI is deployed:
1. `sudo node infra/installer/games-proxy.mjs install` (prints the snippet path).
2. Add `include /etc/nginx/snippets/runly-games-ws-<prefix>.conf;` to the site's TLS `server` block.
3. `sudo nginx -t`. It must print "syntax is ok" and "test is successful".
4. `sudo systemctl reload nginx`.
5. `node infra/installer/games-proxy.mjs status`. It must print ok.
6. `node infra/installer/games-proxy.mjs probe`. It must print 101 (WebSocket upgrade).
7. `node scripts/diagnose-games-ws.mjs --api https://<host>/api`. It must print `[ok]`.
8. From a browser in a preview company, create a room. The chip shows "Conectado".
9. Rollback: remove the include, run `nginx -t`, reload, then `node infra/installer/games-proxy.mjs remove`.

## 10. Deliverables

| # | Deliverable | Where |
|---|---|---|
| 1 | Package audit | §1 |
| 2 | A09 files imported byte for byte, pinned, with provenance | `assets/games/bump/audio/`, §1 |
| 3 | Lab isolation: identity, preflight, guard, negative tests | §2 |
| 4 | Incident evidence (proven and not proven) | §2 |
| 5 | Music controller by game state | `musicDirector.js`, §3 |
| 6 | Loops, crossfade and ducking | `music.js`, §3, §5 |
| 7 | Ceiling investigation and protected output | `limiterWorklet.js`, `bump-f06afi-ceiling.mjs`, §4 |
| 8 | Voice metrics and stress | §4, §5 |
| 9 | Preferences, unchanged and shared | §3, §5 |
| 10 | Performance with music | §6 |
| 11 | Certification lab with captured output | `verify-runly-bump-f06afi.mjs`, §5 |
| 12 | Visual audit | §7 |
| 13 | Full regressions | §8 |
| 14 | Inventory and provenance | `RUNLY_BUMP_ART_INVENTORY.md` §9, `audio/PROVENANCE.json` |
| 15 | Founder checklists and risks | §9 |
| 16 | Physical test and VPS proxy procedures | §9 |
| 17 | Formal candidate status and review ZIP | §9, `runly-bump-f06afi-review.zip` |

## 11. Commits

| Commit | Content |
|---|---|
| `cbc0d7846` | A09 loops imported byte for byte, pins, provenance, contracts |
| `86ea9c9ce` | Lab isolation: identity in `/health`, preflight, guard, self-test 36/36 |
| `2f31f7996` | Music director, player, ducking, AudioWorklet limiter, one protected output |
| `f4f4e1161` | Ceiling investigation; sudden-death dataset key |
| `c5735dd8f` | Certification lab; labs audio handle for the whole open game |
| `9f75d62d9` | Fix: compressed loops kept, no re-download on phones; perf lab measures music |
| (this commit) | This report, inventory and provenance update |

Commits from other sessions (Edge F03-E) are interleaved on `main` and are not part of this phase.
