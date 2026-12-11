# Runly Bump: start the physical tests

Steps for the owner to run personally. Everything runs on this PC, in a disposable lab: its own Postgres, Supabase,
API and web, with three lab accounts in one lab company. It never touches 4010, 5173, the development database or any
real company. Stopping it deletes everything it created.

## 0. One-time preparation

1. Docker Desktop is running.
2. Tailscale is installed and signed in, on the PC and on each phone, all on the same tailnet.
3. In the Tailscale admin console, under DNS, **MagicDNS** and **HTTPS Certificates** are both enabled.

Phones need HTTPS. A plain `http://192.168.x.x` address is not a secure context, so the browser refuses audio
worklets and `crypto.randomUUID`, and Runly does not work. `tailscale serve` provides a valid certificate, reachable only
by devices in your tailnet. Nothing is opened to the internet and the Windows firewall is not changed.

## 1. Start the lab

In a terminal at the repository root:

```bash
node scripts/bump-device-lab.mjs start
```

- The first start builds the web and takes 3 to 6 minutes. Add `--no-build` to reuse the last build.
- It ends with `[laboratorio] listo` and the addresses.
- Leave that window open. The lab runs only while it is open.
- Users and passwords are in `.e2e/device-lab/ACCESO.txt`. Do not include them in screenshots.

On this PC, open `http://localhost:5480`.

## 2. Reach it from the phones

Run these three commands yourself. They serve only to your tailnet and run in the background until you remove them.

```bash
tailscale serve --bg --https=443 http://127.0.0.1:5480
tailscale serve --bg --https=8443 http://127.0.0.1:5481
tailscale serve --bg --https=10000 http://127.0.0.1:5482
tailscale serve status
```

The lab prints the phone address (`https://<pc-name>.<tailnet>.ts.net`). On each phone:

1. Open `https://<pc-name>.<tailnet>.ts.net:8443/health`. It must show JSON containing `"lab"`. If it does not, stop
   and report what it shows.
2. Open `https://<pc-name>.<tailnet>.ts.net`.

If the lab was started before Tailscale was ready, stop it and start it again: it reads the tailnet name at start.

## 3. Play

1. Sign in with `jugador1@bump-lab.test` on one device and `jugador2@bump-lab.test` on the other. `jugador3` is for a
   third device.
2. Open the Runly Bump link listed in `ACCESO.txt` (`.../app/home?juego=bump&sala=ZZZZZZZZ`). MirAI is off in the
   lab; since F07-PRE the palette command "Abrir Runly Games" and `/jugar` still open the catalog (frozen candidate
   `75a0a24ca` does not have that fix: use the link). The link opens Bump on "Jugar con compañeros"; use the back
   arrow ("Volver al menú") for the main menu. The first tap starts the sound.
3. **Solo:** "Jugar solo", choose bots and rounds, then play.
4. **Multiplayer:** on the first device, choose "Jugar con compañeros", create a room, and invite Jugador 2. On the
   second device, accept the invitation. Then play.
5. Follow the cases in `docs/games/RUNLY_BUMP_F06FRC.md` (section 7 for Android, section 8 for iPhone, section 9 for
   listening, section 10 for graphics and touch).

## 4. Record measurements

- The activity button (top right, only in this lab) opens the diagnostics panel.
- "Observaciones" holds your notes: fluidity, heat, visuals, touch, warnings, music, clicks, identifying your
  character, and problems seen.
- "Descargar JSON" saves a session file on the device. It keeps the automatic measurements and your notes apart, and it
  contains no passwords, tokens, cookies or ids.
- Export once per case. On iPhone, the file goes to Files > Downloads. "Copiar" copies the same JSON.

## 5. Stop everything

1. In the lab window, press Ctrl+C. Or, from another terminal:

   ```bash
   node scripts/bump-device-lab.mjs stop
   ```

   This removes the lab containers, volumes, processes and accounts.
2. Remove the phone access:

   ```bash
   tailscale serve --https=443 off
   tailscale serve --https=8443 off
   tailscale serve --https=10000 off
   tailscale serve status
   ```

   The last command must print `No serve config`, unless you had other entries of your own.

## Appendix: run exactly the frozen candidate

The candidate is local tag `bump-last-standing-rc-75a0a24ca` (commit `75a0a24ca`). main keeps moving, so run the lab
from a worktree of the tag. Procedure in `docs/games/RUNLY_BUMP_F07PRE.md` section 1.
