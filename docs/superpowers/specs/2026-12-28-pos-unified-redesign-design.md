# Runly POS: unified redesign, register setup and connection certification

Status: APPROVED by the owner on 2026-12-28. Plan: `docs/superpowers/plans/2026-12-28-pos-unified-redesign.md`.

## Problem

Findings of 2026-12-28 (code reading, a visual audit, a live run of the three modes on a disposable instance, and a read-only look at an installed rc.6 register).

Web POS
- W1 `ChargeDialog.jsx` uses `typed`/`setTyped` without declaring them: the charge keypad does nothing. Present since `e86869c4c`.
- W2 Three navigation lists with different entries and filters: `PosNav`, the ERP sidebar and `posShellNav.js`. The top bar exists only in Caja, Comandero and Cocina, so opening Órdenes, Analítica or Administración swaps the whole layout and the accent.
- W3 The standalone shell applies no mode or appointments filter. In the ERP, unknown modes (loading, error, no outlets) show restaurant entries to a shop.
- W4 Company mode and outlet mode can disagree and no screen shows it.
- W5 Restaurant URLs in Tienda give a false "no outlets" message; `/reservas` never finishes loading.
- W6 "Órdenes" is the history of every sale; its rows already say "Venta".
- W7 Full-width solid tabs (Cotizaciones/Apartados, Clientes, Analítica, ticket designer), oversized tiles, and phone problems: hidden navigation, Conciliación hides name and amount, the chat button covers totals.
- W8 Three colours for one module: `color` F5411E, `accentColor` 007A7A and blue 2563EB as the effective default.
- W9 Emptying a draft leaves a $0.00 sale; failed context load takes about 25 s and shows a "may have been saved" message.

- W10 Identidad > Dispositivos offline stacks devices, folio series, stock quotas (asking for a product UUID), local servers and the receipt form on one page, without accents. Owner feedback: people are afraid to use it.

Local register
- L1 No screen calls `identity_renew`: when the authorization expires the register stops and offers no way out.
- L2 `identity_provision` ignores a failed `enroll`: an invalid PIN links the register with no usable operator and no warning.
- L8 Revoking and linking the same register again keeps the previous device's folio ranges (`folio_lease_need` looks only at the terminal and the remaining count), but the instance accepts a folio only from the device that received its range (`pos-commerce-import-service.js`, `LEASE_INVALID`, severity GRAVE). By code reading, every sale after the relink goes to reconciliation. Seen on the installed rc.6: 500 folios kept, no new range requested; no sale was made.
- L9 Giving a register a device series stops it from opening on the web, and neither the series dialog nor the wizard says so.
- L10 Messages can read as a scolding ("Ningún cajero puede entrar en esta caja") and give no next action. Owner feedback.
- L11 The theme cannot be changed from the linking and sign-in screens.
- L3 The address must be the API base (`https://host/api`). A pasted site address fails with a misleading credentials message.
- L4 The wizard has no Back, no summary, no reset, no export or import. Changing operators or PINs means revoking and linking again.
- L6 "Huella del servidor (Edge)" is asked of everyone, although only an outlet with its own local server needs it; owner feedback: not understood.
- L7 The register has no help for a non-technical person (how to connect again, what an expired authorization means).
- L5 Wizard texts lack accents and name a menu that does not exist ("Folios y cupos").

## Design

### Navigation
- One rail for every POS section, in the ERP and in the standalone shell, taken from the AirFlow register: 92 px, icon over label, on the left. Bottom bar on phones. It replaces the ERP sidebar and the Caja top bar inside the POS.
- Main entries: Caja; Mesas and Cocina only for restaurant service; Ventas; Clientes; Cotizaciones. Under "Más": Reservas, Citas, Conciliación, Analítica, Administración, Volver a Runly.
- One pure function builds the list from the manifest, permissions, mode and appointments flag. It is the only filter, used by both shells.
- The mode comes from the active outlet, or from all enabled outlets until one is chosen. Unknown mode hides restaurant entries and offers a retry.
- A restaurant URL without that service shows one explanation with a way back. Administración shows each outlet's mode and flags a mismatch.
- "Órdenes" becomes "Ventas". Routes and permission keys do not change.

### Devices, folios and receipt (web)
- "Dispositivos offline" becomes "Cajas conectadas": one card per register with its state in plain words (Lista, Falta serie, Permiso por vencer, Revocada) and one next action. Technical detail opens on demand.
- A guided "Conectar una caja" covers outlet, register and folio series, and ends with what to do on the computer or phone.
- Folio series and stock quotas belong to each register's detail. Products are picked by name, photo or barcode, never by UUID.
- Local servers (Edge) are a separate advanced section, visible only to who administers them.
- The receipt gets its own screen: live preview first, fields grouped as Negocio, Mensajes and Formato, and one entry to the ticket designer. It is reached from Punto de venta > Administración.
- One main task per screen is the rule for every section in this plan.

### Visual identity
- AirFlow tokens and pieces for all sections, Administración included. This replaces, for the POS only, the earlier rule that its admin tabs keep the ERP look. Its radii (12-14 px controls) are a recorded POS exception to the general `rounded-md` rule.
- Superseded by the owner on 2026-12-28: the plum accent was withdrawn. Blue `#2563EB` for icon and selection, turquoise `#087F70` for charging, as the register had; green, amber and red only express state. A company's own accent keeps working.
- View switches use the existing `SegmentedControl` with `variant="subtle"`, at content width, on the row of search and filters. Administración uses a section list on desktop and a dropdown on phones.
- `@runly/ui` stays the component source. No new dependency.

### Register setup and configuration
- Wizard: Connect, Company and register, Operators, Review, Link. Back on every step keeps what was typed; the password stays in memory only.
- The address accepts what a person pastes (`https://host`, `https://host/app/...`, `https://host/api`), resolves the API base over HTTPS and shows it. Certificate validation does not change.
- PINs are validated before linking; a failed enrolment is reported by name and blocks "ready".
- "Renovar autorización" in the readiness screen, in Conexión, and as a notice before expiry.
- Tone: say calmly what is happening, then what to do, with a button that does it. No blame, no alarm red unless data or money is at risk.
- Theme switch (light, dark, system) visible on the linking and sign-in screens.
- The Edge fingerprint moves behind "Mi sucursal tiene un servidor local", with a one-line explanation.
- Help works offline, in plain Spanish with pictures: connect, connect again, renew, no internet, forgotten PIN, unsent sales, printer. Every blocking message links to its topic. It is written once and shared with the web help.
- New Configuración screen: connection, operators and PIN, devices, appearance, export and import, reset.
- Changing a PIN of an already authorized operator is local and needs a supervisor. Adding operators needs an administrator session and a server change.
- Reset is refused while any operation is undelivered or a cash session is open. It asks for confirmation, revokes the device when online, and otherwise says that revocation in the ERP is pending.
- Export: address, printers, scanner, scale and display settings, appearance. Never PINs, keys, authorization or sales. Import validates version, types and ranges, previews the changes, and never links by itself.

## Out of scope
New sales features, restaurant domain changes, payment terminals, production signing, and the B3-19 firewall mitigation (still required before a real pilot, not for testing).

## Acceptance
- The same user, outlet and mode see the same entries in the ERP and the standalone shell; Tienda never shows restaurant entries, also while loading or after an error.
- No POS destination changes the shell. Every destination is reachable at 390, 768, 1366 and 1920 px, in both themes, with keyboard only, at AA contrast.
- A person can link, correct, renew, change a PIN, export, import and reset a register by clicks only, on Windows and Android.
- No reset, relink or import loses an undelivered sale.
