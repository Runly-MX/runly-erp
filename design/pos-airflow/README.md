# Runly POS AirFlow: hybrid visual proposal

One design system (Air structure, Studio productivity, Flow finish) in light and dark, with two sale modes: `visual` and `counter`. Visual prototype with fictitious data: not connected to any engine, no production UI uses it.

| Open | What it is |
| --- | --- |
| `public/index.html` | Review gallery (Spanish) |
| `public/lab.html` | Interactive lab: mode, theme, device, offline, pictures, own photos, simulated scanner |
| `INTEGRACION.md` | Short integration spec and engine gaps (Spanish) |

`app.js`, `app.css` and `shots/` are generated and git-ignored. From the repository root (needs `pnpm install`):

```bash
node design/pos-airflow/build.mjs
node design/pos-airflow/capture.mjs
node design/pos-airflow/check.mjs
node --test design/pos-airflow/src/engine.test.mjs
```

- `src/tokens.css`, `src/components.css`, `src/layout.css`: tokens, shared pieces, screens per size.
- `src/engine.js`: demo arithmetic only. Authority stays in the Rust runtime and the API.
- `public/photos`: product pictures rendered locally by `render.mjs`. Fictitious products, no third-party images.
- Font: SN Pro (OFL), bundled.
- `public/app.html` carries the same CSP as the Tauri runtime.
