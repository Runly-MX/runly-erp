# Home conversational experience: motion and performance (CX13 / CX14)

Scope: the change from the initial Home (greeting, widgets, composer) to the conversational Home when the first question is sent. Complements `RUNLY_HOME_3_CONVERSATIONAL_C0.md`.

## Root cause (measured, not assumed)

Measured on the running stack, desktop Chromium 1440x900, light mode, turn request delayed 1500 ms, deterministic query turn (no model, no paid call). Probe: `.e2e/home-cx13-motion.mjs` (frame sampler, long tasks, layout shift, composer position and focus per frame).

| Symptom | Cause | Evidence (before) |
|---|---|---|
| Composer disappeared and an empty skeleton showed | `HomeConversationView` was a `lazy()` chunk fetched on the first send; the Inicio was unmounted at once and the Suspense fallback had no composer | composer absent for about 330 ms; fallback visible about 144 ms |
| Blank gap before the user's message | Same: the optimistic message waited for the chunk | message on screen at 345 ms after Enter |
| Hard cut of widgets and greeting | Early `return conversation` in `HomeInicioView` swapped two trees with no exit | no frame between both states |
| Typing broke after sending | Two different composer instances (hero in Inicio, footer in the conversation); the new one never took focus and `runItem` blurred it | focus lost at 28 ms, never recovered |
| Ctrl+K / "/" focus could break after a mode change | The leaving composer's cleanup set `homeFocus` to null after the new one registered | by inspection, fixed defensively |

Ruled out by measurement: API wait (the optimistic turn already showed the message without waiting; the turn request is independent of the shell), layout shift (CLS 0), composer jump (0 px in desktop because search mode already docks it at the bottom), long tasks before the change (none).

## Strategy

- Preload the conversation and history chunks when Home is idle (`requestIdleCallback`, 4 s timeout) and on the first use of the composer (`preloadConversation` in `WorkspaceHome.jsx`). Once the module is in memory the view renders directly, without a Suspense gap; the component type is only switched while no conversation is mounted, so a conversation is never remounted.
- One transformation: `AnimatePresence mode="popLayout"` in `HomeInicioView` fades the Inicio out (140 ms) while the conversation takes its place. The composer is one shared layout element (`layoutId="home-composer"`, `layout="position"`), so it glides instead of being replaced. The conversation header and message area fade in (280 ms, `EASE.out`). Only transform and opacity animate; no width/height/top/margin animation was added.
- Focus: the conversation composer takes focus on mount without opening the results panel (`focusOnMount`, desktop only; phones keep the dock composer, which never remounts and does not pop the keyboard), and keeps it after sending (no blur in `runItem` for that composer).
- Sending inside an existing conversation does not replay anything: the composer node is the same (verified), position and focus stay.
- Reduced motion: `MotionConfig reducedMotion="user"` already wraps Home; transforms are dropped, opacity remains.
- No artificial delay was added. Errors keep the optimistic turn on screen with "Reintentar" (unchanged, same `clientKey`, idempotent).

## Measurements (after)

Production-flavored build served by `vite preview` on a temporary port (same API), same probe. "Before" exists only for the dev server (the previous code could not be built side by side without disturbing the shared checkout), so before/after below compares dev server to dev server.

| Metric | Before (dev) | After (dev) | After (build) |
|---|---|---|---|
| Enter to conversation shell with the user's message | 345 ms | 19 ms | 9-18 ms |
| Time with the empty skeleton | about 144 ms | 0 | 0 |
| Composer missing from the screen | about 330 ms | 0 | 0 |
| Composer vertical jump | 0 px | 0 px | 0 px |
| Layout shift (CLS) | 0 | 0 | 0 |
| Focus after the transition | lost, never recovered | recovered at 194 ms | kept |
| Long task at the first frame | none | 89 ms | 76-97 ms |
| Worst frame | 67 ms | 100 ms | 133 ms |

Other runs (build, after): phone viewport 390x780 shell at 29-38 ms, no long task, worst frame 50 ms, no composer jump; dark mode and reduced motion same shell time (7-33 ms), reduced motion worst frame 50 ms; response latency 0 ms: shell at 11 ms; CPU 4x throttle: shell at 57-97 ms, but a first long task of about 700 ms and worst frame of 0.8-1.1 s.

Frame sequence of the transition: `.e2e/shots/home-cx13/fr-after/frames.jpg` (8 frames from Enter; search panel and Inicio cross-fade into the conversation, composer stays at the bottom). Local only (`.e2e` is git-ignored).

## Honest reading and limitations

- The first-frame cost moved: before, the work was spread behind a 330 ms blank; now the shell appears immediately and the render (about 50-60 ms of React plus layout of the new tree) lands in the first frame. On the dev machine that is one dropped frame; with CPU 4x it is a visible stall of several hundred ms. That is the remaining weak point, caused by mounting the whole conversation tree and its layout in one commit; instant exit instead of the 140 ms fade did not change it, so the glass fade is not the cost. Next candidates (not done): split the first commit so the shell mounts before the history/message tree, and `content-visibility` on the message list.
- The probe itself reads layout every frame, which inflates frame numbers a little. The video recording option inflates them much more (use it for evidence only).
- Not verified: WebKit and Safari (the WebKit run in the harness did not complete, no result), real iPhone keyboard, visual viewport and safe areas, orientation changes, long conversations (100+ turns), generative provider simulator runs, cancelling a query mid-transition and switching company mid-query (code paths unchanged, no new measurement). The Playwright console reports two 404 resource errors in all runs, unrelated to this change (no new errors).
- The build used for measurement still shows React development JSX markers (`jsxDEV`); absolute numbers may be pessimistic compared with a release image.

## Files changed

- `apps/desktop/src/app/home/WorkspaceHome.jsx` (preload, direct render once loaded, `relative` view container)
- `apps/desktop/src/app/home/HomeInicioView.jsx` (AnimatePresence, shared composer layout, exit fade)
- `apps/desktop/src/app/home/conversation/HomeConversationView.jsx` (shared composer layout, fade-in of header and messages, focus on mount)
- `apps/desktop/src/app/home/HomeComposer.jsx` (`focusOnMount`, quiet focus, no blur in the conversation, `homeFocus` cleanup guard)
- Probes (local, git-ignored): `.e2e/home-cx13-motion.mjs`, `.e2e/home-cx13-flow.mjs`

Publication restrictions of the original prompt are unchanged: nothing was pushed or published.
