# Runly POS visual identity: three directions

Visual prototypes with fictitious data. They are not connected to the engine and no production UI uses them.

| Open | What it is |
| --- | --- |
| `public/index.html` | Review gallery (Spanish): concepts, comparison, tokens, integration proposal, engine gaps |
| `public/lab.html` | Interactive lab: concept, theme, device, offline, simulated scanner |

`app.js`, `app.css` and `shots/` are generated and git-ignored. Regenerate from the repository root (needs `pnpm install`):

```bash
node design/pos-identity/build.mjs
node design/pos-identity/capture.mjs
node design/pos-identity/check.mjs
node design/pos-identity/package.mjs   # runly-pos-identity-review.zip (git-ignored)
node --test design/pos-identity/src/engine.test.mjs
```

- `src/base.css`: tokens (same names for the three concepts, light and dark) and components.
- `src/air.css`, `src/studio.css`, `src/flow.css`: layout of the same markup per concept.
- `src/engine.js`: demo arithmetic only. Authority stays in the Rust runtime and the API.
- `public/app.html` carries the same CSP as `apps/local-runtime/src-tauri/tauri.conf.json`.
- Fonts are OFL and bundled (`public/fonts`). Product pictures are drawn in `src/art.jsx`.

`REQUISITOS.md` holds the integration requirements the owner confirmed (payment methods, split payments, local product photos, customers).

Status: no direction approved. Preliminary preference: Air clarity, Studio productivity, Flow finish. Implementation needs its own approved spec.
