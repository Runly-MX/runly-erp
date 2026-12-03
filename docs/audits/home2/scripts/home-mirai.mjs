// H4 checks: MirAI mode in the Home composer (button, @MirAI prefix, result pick),
// zero requests until an explicit send, the integrated conversation (same thread
// component as the side panel), "Detener" and the Home without MirAI.
// Sends two real questions to the test company's MirAI (one answered, one stopped).
// Usage: node --env-file=.env docs/audits/home2/scripts/home-mirai.mjs <base> <storageState> <outDir>
// Env: PERF_COMPANY_ID, DIRECT_URL or DATABASE_URL (reads chat_mirai_run for provider latency).
import { chromium } from "playwright";
import pg from "pg";
import fs from "node:fs";
import path from "node:path";

const [, , BASE, STATE, OUT] = process.argv;
const COMPANY = process.env.PERF_COMPANY_ID ?? "";
fs.mkdirSync(OUT, { recursive: true });
const checks = [];
const errors = [];
const check = (name, ok, detail) => { checks.push({ name, ok: Boolean(ok), ...(detail !== undefined ? { detail } : {}) }); console.log(`${ok ? "PASS" : "FAIL"} ${name}`); };

// Requests that reach a model, or create MirAI state.
const MODEL = (m, u) => m === "POST" && (/\/chat\/conversations\/[^/]+\/messages$/.test(u) || /\/chat\/mirai\/(panel|tts)/.test(u));
const THREAD_CREATE = (m, u) => m === "POST" && /\/chat\/mirai\/threads$/.test(u);

const browser = await chromium.launch();
async function open({ width = 1440, height = 900, mobile = false, dark = false, miraiOff = false, video = false } = {}) {
  const ctx = await browser.newContext({
    storageState: STATE, viewport: { width, height }, isMobile: mobile, hasTouch: mobile, locale: "es-MX",
    ...(video ? { recordVideo: { dir: OUT, size: { width, height } } } : {}),
  });
  await ctx.addInitScript(([id, d]) => {
    if (id) localStorage.setItem("runly-active-company", id);
    localStorage.setItem("runly-theme", JSON.stringify({ state: { isDark: d }, version: 0 }));
  }, [COMPANY, dark]);
  if (miraiOff) {
    // The Home as it is when the instance has no GROQ_API_KEY (status available:false).
    await ctx.route("**/chat/mirai/status", (r) => r.fulfill({ json: { data: { available: false, web: false } } }));
  }
  const page = await ctx.newPage();
  const log = [];
  page.on("request", (r) => log.push({ m: r.method(), u: r.url().split("?")[0], t: Date.now() }));
  page.on("pageerror", (e) => errors.push(String(e.message).slice(0, 200)));
  await page.goto(`${BASE}/app/home?view=inicio`, { waitUntil: "load" });
  await page.locator("[data-home-view]").waitFor({ timeout: 120000 });
  await page.waitForTimeout(2500);
  return { ctx, page, log };
}
// The reply has landed once the thinking indicator stays gone for a second.
async function waitAnswered(page, timeoutMs = 90000) {
  const end = Date.now() + timeoutMs;
  let quiet = 0;
  while (Date.now() < end && quiet < 2) {
    await page.waitForTimeout(500);
    quiet = (await page.getByLabel("MirAI está escribiendo").count()) === 0 ? quiet + 1 : 0;
  }
}
const composer = (page) => page.getByRole("combobox", { name: /Buscar o ir/ }).first();
const count = (log, since, fn) => log.filter((x) => x.t >= since && fn(x.m, x.u)).length;

// ---- 1. Activation paths (desktop) -------------------------------------
{
  const { ctx, page, log } = await open();
  const box = composer(page);
  const t0 = Date.now();
  await page.getByRole("button", { name: "Preguntar a MirAI" }).first().click();
  await page.waitForTimeout(400);
  check("button enters MirAI mode (chip, placeholder)", (await page.getByRole("button", { name: "Salir del modo MirAI" }).count()) === 1 && (await box.getAttribute("placeholder")) === "Pregunta a MirAI...");
  await box.pressSequentially("hola equipo", { delay: 20 });
  await page.screenshot({ path: path.join(OUT, "mirai-mode-1440.png") });
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);
  check("leaving the mode keeps the text", (await box.inputValue()) === "hola equipo" && (await page.getByRole("button", { name: "Salir del modo MirAI" }).count()) === 0);
  await box.fill("");
  await box.pressSequentially("@MirAI resume mis pendientes", { delay: 20 });
  await page.waitForTimeout(300);
  check("leading @MirAI becomes a removable chip", (await page.getByRole("button", { name: "Salir del modo MirAI" }).count()) === 1 && (await box.inputValue()) === "resume mis pendientes");
  await page.getByRole("button", { name: "Salir del modo MirAI" }).click();
  await box.fill("");
  await box.pressSequentially("busca mirai en chat", { delay: 20 });
  await page.waitForTimeout(800);
  check("the word MirAI mid-text does not switch modes", (await page.getByRole("button", { name: "Salir del modo MirAI" }).count()) === 0);
  await box.fill("");
  await box.pressSequentially("@mir", { delay: 30 });
  await page.waitForTimeout(800);
  const option = page.getByRole("option").filter({ hasText: "MirAI" }).first();
  if (await option.count()) await option.click();
  await page.waitForTimeout(300);
  check("choosing MirAI in the results enters the mode", (await page.getByRole("button", { name: "Salir del modo MirAI" }).count()) === 1);
  check("activation sent no model request and created no thread", count(log, t0, MODEL) === 0 && count(log, t0, THREAD_CREATE) === 0, { model: count(log, t0, MODEL), threads: count(log, t0, THREAD_CREATE) });
  await ctx.close();
}

// ---- 2. Conversation, answer and "Detener" (desktop, recorded) ----------
const timings = {};
let conversationId = null;
{
  const { ctx, page, log } = await open({ video: true });
  const box = composer(page);
  await page.getByRole("button", { name: "Preguntar a MirAI" }).first().click();
  await box.pressSequentially("¿Qué puedes hacer por mí en Runly? Responde en dos líneas.", { delay: 10 });
  const tSend = Date.now();
  const posted = page.waitForResponse((r) => MODEL(r.request().method(), r.url().split("?")[0]), { timeout: 60000 });
  await page.keyboard.press("Enter");
  const section = page.getByRole("region", { name: "Conversación con MirAI" });
  await section.waitFor({ timeout: 30000 });
  timings.conversationShownMs = Date.now() - tSend;
  check("greeting cedes to the integrated conversation", (await page.getByText("¿Qué quieres hacer hoy?").count()) === 0);
  await page.getByLabel("MirAI está escribiendo").first().waitFor({ timeout: 15000 }).then(() => { timings.thinkingShownMs = Date.now() - tSend; }).catch(() => {});
  await page.screenshot({ path: path.join(OUT, "mirai-thinking-1440.png") });
  await posted;
  timings.messagePostedMs = Date.now() - tSend;
  const created = log.find((x) => x.t >= tSend && THREAD_CREATE(x.m, x.u));
  const sent = log.find((x) => x.t >= tSend && MODEL(x.m, x.u));
  conversationId = sent?.u.match(/conversations\/([^/]+)\/messages/)?.[1] ?? null;
  check("one thread created and one message sent on explicit send", Boolean(created) && log.filter((x) => x.t >= tSend && MODEL(x.m, x.u)).length === 1);
  // The answer replaces the typing dots.
  await waitAnswered(page);
  timings.firstReplyMs = Date.now() - tSend - 1000; // minus the quiet second waitAnswered needs
  await page.waitForTimeout(800);
  await page.screenshot({ path: path.join(OUT, "mirai-answer-1440.png") });
  const bubbles = await section.locator(".rounded-2xl").allInnerTexts();
  check("the answer arrives in the Home conversation", bubbles.some((b) => b.trim().length > 20 && !/¿Qué puedes hacer por mí/.test(b)), { bubbles: bubbles.length });

  // Continue, then stop.
  const textarea = section.getByPlaceholder(/Escribe a MirAI/);
  await textarea.fill("Escribe una lista larga de 30 ideas para organizar un almacén, con detalle.");
  const tAsk2 = Date.now();
  await textarea.press("Enter");
  const stop = section.getByRole("button", { name: "Detener respuesta" });
  await stop.waitFor({ timeout: 15000 });
  await page.waitForTimeout(1200);
  const tStop = Date.now();
  const cancelResp = page.waitForResponse((r) => /\/cancel$/.test(r.url()), { timeout: 15000 });
  await stop.click();
  const resp = await cancelResp;
  const body = await resp.json().catch(() => null);
  timings.cancelAckMs = Date.now() - tStop;
  await section.getByText("Detuviste la respuesta").waitFor({ timeout: 30000 }).catch(() => {});
  timings.cancelSettledMs = Date.now() - tStop;
  timings.secondQuestionToStopMs = tStop - tAsk2;
  check("Detener reaches the backend and stops the turn", resp.status() === 200 && body?.data?.cancelled === true, { status: resp.status(), body: body?.data });
  check("the thread shows the stop note, not a partial answer", (await section.getByText("Detuviste la respuesta").count()) === 1);
  await page.screenshot({ path: path.join(OUT, "mirai-stopped-1440.png") });
  await section.getByRole("button", { name: "Inicio" }).click();
  await page.waitForTimeout(800);
  check("back to the normal Home", (await page.getByText("¿Qué quieres hacer hoy?").count()) === 1);
  await ctx.close();
}

// ---- 3. Phone: mode in the dock capsule ----------------------------------
for (const dark of [false, true]) {
  const { ctx, page, log } = await open({ width: 390, height: 844, mobile: true, dark });
  const t0 = Date.now();
  await page.getByRole("button", { name: "Preguntar a MirAI" }).first().click();
  await composer(page).pressSequentially("resume mis pendientes", { delay: 15 });
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(OUT, `mirai-mode-390-${dark ? "dark" : "light"}.png`) });
  check(`phone ${dark ? "dark" : "light"}: dock composer in MirAI mode, nothing sent`, (await page.getByRole("button", { name: "Enviar a MirAI" }).count()) === 1 && count(log, t0, MODEL) === 0);
  if (dark) {
    // One phone conversation: the thread takes the Inicio, the dock keeps only the views.
    await page.getByRole("button", { name: "Enviar a MirAI" }).click();
    const section = page.getByRole("region", { name: "Conversación con MirAI" });
    await section.waitFor({ timeout: 30000 });
    const typing = page.getByLabel("MirAI está escribiendo").first();
    check("phone: the thinking state shows right after sending", await typing.waitFor({ timeout: 10000 }).then(() => true, () => false));
    await waitAnswered(page);
    await page.waitForTimeout(800);
    await page.screenshot({ path: path.join(OUT, "mirai-answer-390-dark.png") });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    check("phone conversation fits (dock composer hidden, no overflow)", (await composer(page).count()) === 0 && !overflow);
  }
  await ctx.close();
}

// ---- 4. Without MirAI (no GROQ_API_KEY) -----------------------------------
{
  const { ctx, page, log } = await open({ miraiOff: true });
  const box = composer(page);
  check("without MirAI: no MirAI button", (await page.getByRole("button", { name: "Preguntar a MirAI" }).count()) === 0);
  await box.click();
  await box.pressSequentially("@MirAI hola", { delay: 20 });
  await page.waitForTimeout(500);
  check("without MirAI: @MirAI stays plain text", (await page.getByRole("button", { name: "Salir del modo MirAI" }).count()) === 0);
  await box.fill("");
  await box.pressSequentially("inventario", { delay: 20 });
  await page.getByRole("option").first().waitFor({ timeout: 15000 });
  check("without MirAI: search still works, no model calls", (await page.getByRole("option").count()) > 0 && count(log, 0, MODEL) === 0);
  await ctx.close();
}
await browser.close();

// ---- Provider latency from the audit rows ------------------------------
let runs = [];
if (conversationId && (process.env.DIRECT_URL || process.env.DATABASE_URL)) {
  const pool = new pg.Pool({ connectionString: process.env.DIRECT_URL || process.env.DATABASE_URL, max: 1 });
  const { rows } = await pool.query(
    "SELECT route, router_ms, latency_ms, iterations, error FROM chat_mirai_run WHERE conversation_id = $1 ORDER BY created_at",
    [conversationId],
  );
  runs = rows;
  await pool.end();
}
check("audit rows: one answered turn and one cancelled turn", runs.length === 2 && runs[1]?.error === "cancelled", runs);

const report = { checks, passed: checks.filter((c) => c.ok).length, total: checks.length, timings, runs, errors };
fs.writeFileSync(path.join(OUT, "mirai-report.json"), JSON.stringify(report, null, 2));
console.log(JSON.stringify({ passed: report.passed, total: report.total, timings, runs, errors }, null, 1));
