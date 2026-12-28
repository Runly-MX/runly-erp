# Plan: unified POS redesign, register setup and connection certification

Status: APPROVED by the owner on 2026-12-28, to run without step-by-step check-ins. Push, images, publication and deploys still wait for the owner. Spec: `docs/superpowers/specs/2026-12-28-pos-unified-redesign-design.md`.

## Roles
| Role | Who |
|---|---|
| Orchestrator: decisions, risky code (Rust, server), integration, verification of every finding | Main session |
| Visual instruction, live testing by clicks, screenshots | Sonnet agents |
| Reading long documents, logs and code maps | Haiku agents |
| Password entry, physical devices, deploys | Owner |

Work on `main`, one verified commit per block, one heavy operation at a time, no push or deploy without authorization.

## P1. Fixes that block use
- [x] Declare the missing keypad state in `ChargeDialog.jsx`; test keypad, quick amounts and typing (W1). Verified: 2026-12-28 (qa/fix.mjs 11/11 by clicks, runly.pos tests)
- [x] Renewal screen wired to `identity_renew`, including the revoked answer and a notice before expiry (L1). Verified: 2026-12-28 (setup-lab S9, https-lab H11, pos-lab E1)
- [x] Validate PINs before linking; return and show failed enrolments (L2). Verified: 2026-12-28 (setup-lab S5, S8)
- [x] Reproduce L8 in the lab first (link, revoke, relink, sell, sync), then request a new range for the new device and never sell from the previous device's ranges. Cover registers already in that state and unsent sales made before the revocation. Verified: 2026-12-28 (relink-lab R1-R7, two-registers-lab T1-T3)
- [x] Friendlier messages with a next action on linking, sign-in and readiness (L10); theme switch there (L11). Verified: 2026-12-28 (setup-lab S2-S3, first-time-user walk)
- [x] Warn before creating a device series that the register will no longer open on the web (L9). Verified: 2026-12-28 (first-time-user walk of "Conectar una caja")
- [x] Resolve the API base from a pasted address; distinct messages for wrong address, credentials, certificate and network (L3). Verified: 2026-12-28 (setup-lab S3-S4, https-lab certificate cases)
- [x] Correct wizard texts (L5); hide the Edge fingerprint behind its option (L6). Verified: 2026-12-28 (setup-lab S1, edge-lab 23/23)
- Gate: unit tests, `cargo test`, and the full flow by clicks in the lab build on Windows and the Android emulator.

## P2. Navigation and mode coherence (web)
- [x] One navigation function with tests for mode x role x appointments x unknown/error (W2, W3). Verified: 2026-12-28 (posNavigation tests)
- [x] Rail and bottom bar in the ERP and the standalone shell; remove `PosNav` and the duplicate list. Verified: 2026-12-28 (QA at 390, 768, 1440 and 1920)
- [x] Guard for restaurant URLs; `/reservas` ends in an explanation; fast context error (W5, W9). Verified: 2026-12-28 (qa/fix.mjs, QA screenshots)
- [x] Outlet mode visible in Administración, with mismatch notice (W4). "Ventas" label (W6). Verified: 2026-12-28 (QA screenshots of Administración)
- Gate: Sonnet repeats the 2026-12-28 matrix; both shells must match.

## P3. Visual redesign (web first, then local)
- [ ] (built without waiting, the owner asked to continue alone; their OK on the look is still pending) Sonnet prepares Caja, Ventas and Administración on desktop and phone from the AirFlow pieces, using the installed design skills. The orchestrator picks; the owner sees these three before the rest is built.
- [x] Tokens, single accent and new icon (W8). Verified: 2026-12-28 (QA in both themes; dark accent #B93CC6 with white text 4.64:1. The installed register keeps the Runly "R" as its icon)
- [x] Caja and charge; Ventas, Clientes, Cotizaciones y apartados; Conciliación and Analítica; Mesas, Cocina, Reservas, Citas; Administración (split `PosSettingsScreen.jsx`, 945 lines, first). Verified: 2026-12-28 (QA by a Sonnet agent, its findings fixed and photographed again)
- [x] "Cajas conectadas", guided connection and receipt screen, replacing the current Dispositivos offline page (W10). Verified: 2026-12-28 (devices tests, first-time-user walk)
- [x] Phone fixes: Conciliación row, chat button, reachable navigation (W7). Empty drafts leave the list (W9). Verified: 2026-12-28 (qa/fix.mjs on 390x844)
- [x] Same accent and icon in the local register, plus the local flaws found: toast over tiles, unlabelled icons, delete beside plus. Verified: 2026-12-28 (register photographed in both themes, shell-lab 14/14)
- Gate: a Sonnet agent with no prior context connects a register following only the screens; any step it cannot explain is redesigned.
- Gate: gallery at four widths and two themes, contrast measured, keyboard pass.

## P4. Register configuration
- [x] Wizard with Back and Review (L4). Verified: 2026-12-28 (setup-lab S4b, S6, S15)
- [x] Configuración screen: connection, PIN change, renewal, devices, appearance. Verified: 2026-12-28 (setup-lab S8, S9, S12)
- [x] Export and import with a versioned, validated file. Verified: 2026-12-28 (setup-lab S12, S13, S16)
- [x] Offline help and links from every blocking message (L7). Verified: 2026-12-28 (setup-lab S11, first-time-user walk)
- [x] Reset with its guards. Server change for operators on an existing device. Verified: 2026-12-28 (setup-lab S14, S16, instance-lab I6, cargo test 193)
- Gate: tests for every refusal (pending sales, open session, bad file) and the P5 loss cases.

## P5. Connection campaign
Lab: own data folder, never `mx.runly.pos`; never run `https-lab.mjs` on a machine without that folder while someone may install the product (it deletes the folder on exit).

| # | Case, by clicks | Pass when |
|---|---|---|
| 1 | Address forms, wrong password, bad certificate, no network | Right message, nothing written |
| 2 | Link, close halfway at each step, reopen | Resumes or restarts cleanly, one device on the server |
| 3 | Invalid, repeated and mismatched PIN | Refused before linking |
| 4 | Open till, sell, refund, close, online and offline | Totals match in the ERP |
| 5 | Offline sales, restart, reconnect | Each sale arrives exactly once |
| 6 | Authorization about to expire, expired, renewed | Notice, stop, renewed without relinking |
| 7 | Revoke with unsent sales, recover, relink | No sale lost or duplicated |
| 8 | Change of company or instance with unsent sales | Refused, nothing deleted |
| 9 | Export, reset, import, relink | Settings return, no secrets in the file |
| 10 | Two registers of one outlet; lab beside the installed product | No crossed folios or data |

- [ ] Windows lab build (Sonnet), Android emulator (Sonnet), logs digested by Haiku, failures reproduced by the orchestrator.
- [ ] Installed product against the real instance: started 2026-12-28 with rc.6; the owner types the password, the orchestrator runs cases 4 and 5. Repeated with rc.7.
- [ ] Owner: phone, printer, scanner. Once, at the end: B3-19 with the separate Windows account.

## Delivery
rc.7 after P1 (Windows and Android) and web images for the keypad fix, so testing is not held by the redesign; rc.8 after P4. The owner authorizes push, images and publication each time.
