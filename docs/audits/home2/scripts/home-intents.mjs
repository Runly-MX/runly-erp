// H2 checks of the deterministic intent engine in a real browser (Home composer
// and Ctrl+K share it): phrases, "/" commands, "@" mentions with the module chip,
// @MirAI reserved, free-text drafts, the search plan sent to GET /search, and that
// no AI endpoint is called. Desktop and phone emulation only (no physical device).
// Usage: node docs/audits/home2/scripts/home-intents.mjs <base> <storageState> <outDir>
// Env: PERF_COMPANY_ID.
import { chromium } from "playwright";
import fs from "node:fs";
import path from "node:path";

const [, , BASE, STATE, OUT] = process.argv;
const COMPANY = process.env.PERF_COMPANY_ID ?? "";
fs.mkdirSync(OUT, { recursive: true });
const checks = [];
const errors = [];
const requests = [];
const check = (name, ok, detail = null) => checks.push({ name, ok: Boolean(ok), ...(detail != null ? { detail } : {}) });

const browser = await chromium.launch();

async function open({ width = 1440, height = 900, mobile = false, dark = false, video = false } = {}) {
  const ctx = await browser.newContext({
    storageState: STATE,
    viewport: { width, height },
    isMobile: mobile,
    hasTouch: mobile,
    locale: "es-MX",
    ...(video ? { recordVideo: { dir: OUT, size: { width, height } } } : {}),
  });
  await ctx.addInitScript(([id, isDark]) => {
    try {
      if (id) localStorage.setItem("runly-active-company", id);
      localStorage.setItem("runly-theme", JSON.stringify({ state: { isDark }, version: 0 }));
    } catch {}
  }, [COMPANY, dark]);
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push(String(e.message).slice(0, 200)));
  page.on("console", (m) => m.type() === "error" && !/Failed to load resource/.test(m.text()) && errors.push(`console: ${m.text().slice(0, 200)}`));
  page.on("request", (r) => requests.push({ method: r.method(), url: r.url(), at: Date.now() }));
  return { ctx, page };
}

const composer = (page) => page.getByRole("combobox", { name: "Buscar o ir a cualquier parte de Runly" }).first();
const options = (page) => page.getByRole("option");
const firstOption = async (page) => (await options(page).first().innerText({ timeout: 15000 }).catch(() => "")).replace(/\s+/g, " ").trim();
// Requests that reach a model: a message to a conversation (MirAI answers those), the MirAI panel turn, TTS.
const MODEL_PATHS = /\/chat\/conversations\/[^/]+\/messages|\/chat\/mirai\/panel\/|\/chat\/mirai\/tts|\/help\/ask/;
const since = (t0, re) => requests.filter((r) => r.at >= t0 && re.test(r.url));

async function typeInto(page, text) {
  const box = composer(page);
  await box.click();
  await box.fill("");
  await box.pressSequentially(text, { delay: 35 });
  await page.waitForTimeout(700);
}

async function home(page) {
  await page.goto(`${BASE}/app/home?view=inicio`, { waitUntil: "load" });
  await composer(page).waitFor({ timeout: 120000 });
  await page.waitForTimeout(1500);
}

// ---- desktop, light -------------------------------------------------------------
const { ctx, page } = await open({ video: true });
await home(page);
const startUrl = page.url();

const phrases = [
  ["Mis mensajes", /Abrir mensajes/],
  ["Mis chats", /Abrir mensajes/],
  ["Mensages", /Abrir mensajes/],
  ["Abrir conversaciones", /Abrir mensajes/],
  ["Mis tareas", /Ver mis tareas/],
  ["Tareas pendientes", /Ver mis tareas/],
  ["Crear nota", /Crear nota/],
  ["Nueva nota", /Crear nota/],
  ["Buscar equipo", /Buscar en Inventario/],
  ["Consultar inventario", /Consultar inventario/],
  ["Agendar reunión", /Programar reunión/],
  ["Ver calendario", /Ver calendario/],
];
const latencies = [];
for (const [phrase, expected] of phrases) {
  const t0 = Date.now();
  await typeInto(page, phrase);
  const first = await firstOption(page);
  const searches = since(t0, /\/search\?/);
  check(`intent: ${phrase}`, expected.test(first), { first, searchRequests: searches.length });
  // Time from the last keystroke to the first row on screen: one extra character.
  const t1 = await page.evaluate(() => performance.now());
  await composer(page).press("End");
  await composer(page).type(" ");
  await page.waitForFunction(() => document.querySelector('[role="option"]'), null, { timeout: 5000 }).catch(() => {});
  latencies.push(Math.round((await page.evaluate(() => performance.now())) - t1));
}
check("typing never navigates", page.url() === startUrl, page.url());
await page.screenshot({ path: path.join(OUT, "intent-phrase.png") });

{
  const t0 = Date.now();
  await typeInto(page, "Mis mensajes");
  await page.waitForTimeout(600);
  check("command phrase skips the provider fan-out", since(t0, /\/search\?/).length === 0, since(t0, /\/search\?/).map((r) => r.url.split("?")[1]));
}
{
  const t0 = Date.now();
  await typeInto(page, "buscar equipo cisco");
  await page.waitForTimeout(800);
  const urls = since(t0, /\/search\?/).map((r) => decodeURIComponent(r.url.split("?")[1]));
  check("scope intent searches only Inventario for the leftover words", urls.length > 0 && urls.every((u) => /module=runly\.inventory/.test(u) && /q=cisco/.test(u)), urls);
}

// "/" commands
await typeInto(page, "/");
const slashTitles = await options(page).allInnerTexts();
check("/ lists the commands", slashTitles.some((t) => /Crear nota/.test(t)) && slashTitles.some((t) => /Crear tarea/.test(t)), slashTitles.length);
await page.screenshot({ path: path.join(OUT, "slash-commands.png") });
await typeInto(page, "/tar");
check("/tar -> Crear tarea", /Crear tarea/.test(await firstOption(page)));
await typeInto(page, "/nota comprar toner");
check("/nota with text keeps the text", /Crear nota «comprar toner»/.test(await firstOption(page)), await firstOption(page));

// "@" mentions: module chip
{
  await typeInto(page, "@inv");
  check("@inv suggests Inventario", /Buscar en Inventario/.test(await firstOption(page)), await firstOption(page));
  await composer(page).press("Enter");
  await page.waitForTimeout(400);
  const chip = page.getByRole("button", { name: /Quitar filtro/ });
  check("Enter pins the Inventario chip", (await chip.count()) > 0 && (await composer(page).inputValue()) === "");
  const t0 = Date.now();
  await composer(page).pressSequentially("cisco", { delay: 35 });
  await page.waitForTimeout(900);
  const urls = since(t0, /\/search\?/).map((r) => decodeURIComponent(r.url.split("?")[1]));
  check("chip scopes the search with module=", urls.length > 0 && urls.every((u) => /module=runly\.inventory/.test(u)), urls);
  await page.screenshot({ path: path.join(OUT, "mention-chip.png") });
  await composer(page).fill("");
  await composer(page).press("Backspace");
  await page.waitForTimeout(300);
  check("Backspace on an empty input removes the chip", (await chip.count()) === 0);
}
{
  const t0 = Date.now();
  await typeInto(page, "@Inventario cisco");
  await page.waitForTimeout(900);
  const urls = since(t0, /\/search\?/).map((r) => decodeURIComponent(r.url.split("?")[1]));
  check("@Inventario Cisco searches Inventario only", urls.some((u) => /module=runly\.inventory/.test(u) && /q=cisco/.test(u)), urls.slice(-2));
}
{
  const t0 = Date.now();
  await typeInto(page, "@ana");
  await page.waitForTimeout(900);
  const urls = since(t0, /\/search\?/).map((r) => decodeURIComponent(r.url.split("?")[1]));
  check("@ana asks only the people providers", urls.length > 0 && urls.every((u) => /sources=contacts,users,employees/.test(u)), urls.slice(-1));
}

// Free text -> drafts; the task draft opens the real form prefilled, never saves.
{
  await typeInto(page, "revisar contrato de renta con ana");
  const titles = (await options(page).allInnerTexts()).map((t) => t.replace(/\s+/g, " "));
  check("free text offers note / task drafts", titles.some((t) => /Crear nota «revisar/.test(t)) && titles.some((t) => /Crear tarea «revisar/.test(t)), titles.filter((t) => /Crear|MirAI/.test(t)));
  await page.screenshot({ path: path.join(OUT, "drafts.png") });
  const t0 = Date.now();
  await options(page).filter({ hasText: "Crear tarea «revisar" }).first().click();
  const dialog = page.getByRole("dialog");
  const opened = await dialog.waitFor({ timeout: 60000 }).then(() => true, () => false);
  const value = opened ? await dialog.locator("input").first().inputValue().catch(() => "") : "";
  check("task draft opens the real form with the text", opened && value === "revisar contrato de renta con ana", { opened, value, url: page.url().replace(BASE, "") });
  await page.screenshot({ path: path.join(OUT, "task-draft.png") });
  await page.keyboard.press("Escape");
  await page.waitForTimeout(500);
  const writes = since(t0, /\/projects\//).filter((r) => r.method !== "GET");
  check("closing the draft writes nothing", writes.length === 0, writes.map((r) => `${r.method} ${r.url.split("?")[0].replace(/^https?:\/\/[^/]+/, "")}`));
}

// @MirAI reserved: opens the panel, sends nothing.
{
  await home(page);
  const t0 = Date.now();
  await typeInto(page, "@mirai");
  const first = await firstOption(page);
  if (/MirAI/.test(first)) {
    await composer(page).press("Enter");
    await page.waitForTimeout(2500);
    await page.screenshot({ path: path.join(OUT, "mirai-open.png") });
    // The panel itself ensures its thread on open (POST /chat/mirai/threads, idempotent SQL, no model call);
    // what must not happen is a message: that is the only path that reaches the model.
    const sent = since(t0, MODEL_PATHS).filter((r) => r.method !== "GET");
    const opened = await page.getByText(/MirAI/).count();
    check("@MirAI opens the panel and sends nothing", sent.length === 0 && opened > 0, since(t0, /\/chat\//).filter((r) => r.method !== "GET").map((r) => `${r.method} ${r.url.split("?")[0].replace(/^https?:\/\/[^/]+/, "")}`));
  } else {
    check("@MirAI opens the panel and sends nothing", null, `MirAI not available on this instance (first row: ${first})`);
  }
}
{
  await home(page);
  const t0 = Date.now();
  await typeInto(page, "cuantos equipos tengo asignados");
  const ask = options(page).filter({ hasText: "Preguntar a MirAI" });
  if (await ask.count()) {
    await ask.first().click();
    await page.waitForTimeout(2500);
    // H4: on the Home the composer itself switches to MirAI mode keeping the text;
    // elsewhere (Ctrl+K) the side panel opens prefilled. Either way nothing is sent.
    const prefilled = await page.evaluate(() => [...document.querySelectorAll("textarea")].some((t) => t.value === "cuantos equipos tengo asignados"));
    const homeMode = (await page.getByRole("button", { name: "Salir del modo MirAI" }).count()) === 1
      && (await composer(page).inputValue()) === "cuantos equipos tengo asignados";
    const sent = since(t0, MODEL_PATHS).filter((r) => r.method !== "GET");
    check("MirAI draft prefills the composer without sending", (prefilled || homeMode) && sent.length === 0, { prefilled, homeMode, sent: sent.length });
    await page.screenshot({ path: path.join(OUT, "mirai-draft.png") });
  } else {
    check("MirAI draft prefills the composer without sending", null, "MirAI not available on this instance");
  }
}

// Ctrl+K on a module page runs the same engine.
{
  await page.goto(`${BASE}/app/m/runly.notes/notes`, { waitUntil: "load" });
  await page.locator("main").first().waitFor({ timeout: 120000 });
  await page.waitForTimeout(2500);
  await page.keyboard.press("Control+k");
  const input = page.getByPlaceholder(/Buscar/).last();
  await input.waitFor({ timeout: 10000 });
  await input.pressSequentially("tareas pendientes", { delay: 35 });
  await page.waitForTimeout(700);
  const text = (await page.locator("[data-cmd-idx]").first().innerText().catch(() => "")).replace(/\s+/g, " ");
  check("Ctrl+K resolves the same intent", /Ver mis tareas/.test(text), text);
  await page.screenshot({ path: path.join(OUT, "ctrlk-intent.png") });
  await page.keyboard.press("Escape");
}

const ai = requests.filter((r) => /groq|openai|anthropic|tavily/i.test(r.url) || (r.method !== "GET" && MODEL_PATHS.test(r.url)));
check("zero AI requests during the run", ai.length === 0, ai.map((r) => `${r.method} ${r.url.replace(/^https?:\/\/[^/]+/, "").split("?")[0]}`));
const video = page.video();
await ctx.close();
if (video) fs.renameSync(await video.path(), path.join(OUT, "h2-intents.webm"));

// ---- widths and dark ------------------------------------------------------------
for (const [w, h, mobile, dark] of [[320, 640, true, false], [390, 844, true, true], [768, 1024, true, false], [1920, 1080, false, true]]) {
  const v = await open({ width: w, height: h, mobile, dark });
  await home(v.page);
  await typeInto(v.page, "revisar contrato de renta con ana");
  await v.page.screenshot({ path: path.join(OUT, `drafts-${w}${dark ? "-dark" : ""}.png`) });
  await typeInto(v.page, "@inv");
  await composer(v.page).press("Enter");
  await composer(v.page).pressSequentially("cisco", { delay: 30 });
  await v.page.waitForTimeout(900);
  const overflow = await v.page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  check(`${w}px${dark ? " dark" : ""}: chip + results without horizontal overflow`, !overflow);
  await v.page.screenshot({ path: path.join(OUT, `chip-${w}${dark ? "-dark" : ""}.png`) });
  await v.ctx.close();
}

await browser.close();
latencies.sort((a, b) => a - b);
const report = { checks, errors, keystrokeToRowMs: { p50: latencies[Math.floor(latencies.length / 2)], p95: latencies[Math.floor(latencies.length * 0.95)], max: latencies.at(-1) } };
fs.writeFileSync(path.join(OUT, "intents-report.json"), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 1));
