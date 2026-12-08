# Runly Games V1: release handoff (2026-12-08)

For the Intelligence Quality session, which owns the joint release. Games development is closed.

## State of the registry (read this first)

`api-latest` and `web-latest` already contain Games: they point to CX19 `96d9e5dc1753`, promoted at 08:41 UTC
(record in `RUNLY_HOME_CONVERSATIONAL_EXPERIENCE.md`, "CX19 publication"). `4fac9a828` is an ancestor of that commit and
`apps/desktop/src/games`, `MiraiGameHost.jsx` and `packages/` are identical between both. Any VPS that runs
`./update-local.sh` now gets Games. That record also publishes all shared packages (run 48021981882), which supersedes
the Games decision not to publish any. The Games session promoted and deployed nothing.

## Games candidate (kept, not promoted)

SHA `4fac9a828e73e30289cbb0ebd499956859fc4e7b`. Superseded by `96d9e5dc1753` unless the joint release says otherwise.
Promoting it now would remove CX19 from `latest`.

| Image | Digest | Size |
|---|---|---|
| `raulbellosom/runlyerp:api-4fac9a828e73` | `sha256:5cba686bcb39aa8f4ebd6b40772e6e49d3ebd96df45861946e80eca9a7330921` | 1.82 GB |
| `raulbellosom/runlyerp:web-4fac9a828e73` | `sha256:71894b081d83e3f9c81c699136b279d05ea1c848aa4692ae62b6a1468ce1921c` | 304 MB |

Never publish the local isolated candidate `904adce2f4d3`.

## Required commits and dependencies

- Games: `59b789378` `c65569a19` `9fc0ad399` `171efc87b` `8231973c0` `6ab1ec396`; G9 tests and docs `b6ba675ef` `80b6e53bd` `4fac9a828`.
- `@runly/ui`: `2d42fd0c6` (overlay Back entry) is required; test in `27d9b0c66`.
- No migrations, no installer change, no API code, no worker. Games ships only in the web image.

## Evidence on `4fac9a828e73`

- CI green: Quality Gates, Security Gates, UUID Policy, Supabase Schema Ownership.
- Web files extracted from the image, served by a minimal static server, API from the working tree on a private port:
  `verify-mirai-orbit` all pass, `verify-mirai-game-u6` (Saltos) all pass, `verify-mirai-orbit-mobile` 12/12 Chromium and
  12/12 WebKit (emulation).
- Docker Scout: 0 critical; high api 4, web 2, same set as `2406a4dcabca`. Applicability not reviewed.

These results cover the Games code of `96d9e5dc1753` too (unchanged), but not its images, which this session did not test.

## Startup metrics: 603 versus 16 are different measures

- 16 files (795.1 KB): eager JS/CSS of the build, a static bundle size (`MIRAI_ORBIT.md`).
- 603 requests: every network request the browser made during a logged-in Home reload plus a 5 s wait
  (`verify-mirai-orbit`: API, lazy chunks, images and so on). Only the game filter result matters: zero matches.
- A third count, 13 files, was this session's own static-import walk from `index.html` (a cruder method): no game file in it,
  and only `AuthenticatedShell` references the game chunks, through `import()`.

Do not compare these numbers with each other. No breakdown of the 603 was recorded.

## Pending for the definitive candidate

- [ ] Real nginx of the web image together with its API (it fails with 500 without the `api` host).
- [ ] Home loads no Games resource, on the definitive web image.
- [ ] Focused Orbit and Saltos regressions on the definitive web image.
- [ ] Applicability review of the known high vulnerabilities.
- [ ] Physical tests on a pilot instance with HTTPS (`PHYSICAL_TEST_GUIDE.md`); no Tailscale.
- [ ] CI green on the selected SHA (already green for `96d9e5dc1753`).

Safari is not certified. The six failing checks of the Windows WebKit lab (`verify-mirai-sounds-u6`: no Web Audio in that
build) stay documented in `MIRAI_ORBIT.md`.

## Rollback

Records: `.artifacts/releases/<sha12>.json` (git-ignored, on the release machine).

To `2406a4dcabca` (before Games and CX), then `./update-local.sh` on the affected instance:

```
docker buildx imagetools create -t raulbellosom/runlyerp:api-latest raulbellosom/runlyerp@sha256:14e7a9913b5c3514dc4dcb8df31b6ebb7bdd59ce7347a9395f4cdc43bd0dd58d
docker buildx imagetools create -t raulbellosom/runlyerp:web-latest raulbellosom/runlyerp@sha256:0394ab9abdc8834df3d799b2cff9137ad4aa7f990bc2fc9cf4db005ce376233a
```

## Final validation of the active candidate (2026-12-08)

Verdict: **fit for a pilot instance**. This section supersedes "Pending for the definitive candidate" except the physical tests.

- Active: SHA `96d9e5dc175360919ce5db1903263ecafa178fa0` (both images carry it as revision label);
  `api-latest` = `sha256:ad4f521759d24013cc2175c24428538d12eb01262eb1b73e46ed45267903406a`,
  `web-latest` = `sha256:5f7cd4e8e093e78d4ed72a6446232e110985c7e42fb1245dce221a9ace244a29`. CI green on that SHA.
- Shared packages `0.1.0-source.96d9e5dc1753` (run 48021981882).
- Both images run together on a private Docker network (real nginx, `RUNLY_SKIP_DB_INIT=1`, test database): no nginx errors or 5xx.
- `verify-mirai-orbit` 25/25 (no Games file at Home startup), `verify-mirai-orbit-mobile` 12/12 Chromium and WebKit.
- `verify-mirai-game-u6` (Saltos), three runs: one all pass, two failed only to reach the crumbling platform (the autoplay
  took the wrong lane). Game code identical to `4fac9a828`. Treated as test flakiness, not a blocker.
- High vulnerabilities, none blocking: cross-spawn CVE-2026-137197 is Windows-only (images are Linux); DOMPurify
  CVE-2026-144292 needs `SAFE_FOR_TEMPLATES` (not set) and a template engine; busybox CVE-2026-140044 is in the OpenRC
  httpd service (not installed); musl CVE-2026-107891 needs `regcomp` on an untrusted pattern (Node and nginx do not use
  it for user input; reasoned, not proven). Fix with the next routine base image rebuild.
- Still pending: physical tests on the HTTPS pilot. Safari and Android are not certified.
