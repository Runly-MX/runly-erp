#!/usr/bin/env node
// Read-only check that the public proxy forwards the Runly Bump WebSocket (F05 spec §8). It opens one socket to
// <api>/games/ws with the web Origin, sends a deliberately invalid ticket and expects the game server to answer with
// close 4401: that proves Upgrade/Connection pass through nginx, TLS terminates, the origin is allowed and
// RUNLY_GAMES_REALTIME is on. Nothing is created or changed on the server.
//   node scripts/diagnose-games-ws.mjs --api https://runly.example.com/api [--origin https://runly.example.com]
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { authMessage } from "../apps/shared/games/bump/net/protocol.js";

const AUTH_TIMEOUT_MS = 8000;

export function classify(r) {
  if (r.closeCode === 4401) return { ok: true, message: "El proxy reenvía el WebSocket y el servidor de juegos respondió (ticket rechazado, como se esperaba)." };
  if (r.status === 403) return { ok: false, message: "403 en el upgrade: el origen no está en GAMES_WS_ALLOWED_ORIGINS (o se exige TLS y la petición llegó sin X-Forwarded-Proto https)." };
  if (r.status === 404) return { ok: false, message: "404 en el upgrade: RUNLY_GAMES_REALTIME está desactivado o la ruta no llega a la API (revisa el prefijo /api/ del proxy)." };
  if (r.status === 200 || r.status === 400 || r.status === 426) return { ok: false, message: `HTTP ${r.status} en lugar de 101: el proxy no reenvía Upgrade/Connection. Aplica el bloque de docs/DEPLOY_VPS_DEV.md (paso 6).` };
  if (r.status === 502 || r.status === 504) return { ok: false, message: `HTTP ${r.status}: el proxy no alcanza la API.` };
  if (r.status) return { ok: false, message: `HTTP ${r.status} inesperado en el upgrade.` };
  if (r.closeCode) return { ok: false, message: `El socket se abrió pero cerró con ${r.closeCode}: algo entre el cliente y la API corta la conexión.` };
  return { ok: false, message: `Sin respuesta del servidor de juegos: ${r.error ?? "tiempo agotado"}.` };
}

function probe(WebSocket, url, origin) {
  return new Promise((resolve) => {
    const done = (r) => { clearTimeout(timer); try { ws.terminate(); } catch { /* already closed */ } resolve(r); };
    const ws = new WebSocket(url, { headers: { Origin: origin }, handshakeTimeout: AUTH_TIMEOUT_MS });
    const timer = setTimeout(() => done({}), AUTH_TIMEOUT_MS + 2000);
    ws.on("unexpected-response", (_req, res) => done({ status: res.statusCode }));
    ws.on("open", () => ws.send(authMessage("diagnostico-ticket-invalido-sin-firma")));
    ws.on("close", (code) => done({ closeCode: code }));
    ws.on("error", (err) => done({ error: err.message }));
  });
}

async function main() {
  const args = process.argv.slice(2), opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };
  const api = opt("--api")?.replace(/\/+$/, "");
  if (!api) { console.log("Uso: node scripts/diagnose-games-ws.mjs --api https://runly.example.com/api [--origin https://runly.example.com]"); process.exit(2); }
  const origin = opt("--origin") ?? new URL(api).origin;
  const url = `${api.replace(/^http/, "ws")}/games/ws`;
  const WebSocket = createRequire(new URL("../apps/api/package.json", import.meta.url))("ws");
  console.log(`Runly Bump WebSocket: ${url} (origen ${origin})`);
  const r = await probe(WebSocket, url, origin);
  const verdict = classify(r);
  console.log(`  [${verdict.ok ? "ok" : "FAIL"}] ${verdict.message}`);
  if (verdict.ok && url.startsWith("ws://") && !/localhost|127\.0\.0\.1/.test(url)) console.log("  [warn] Conexión sin TLS: en producción usa https (wss).");
  process.exit(verdict.ok ? 0 : 1);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) main();
