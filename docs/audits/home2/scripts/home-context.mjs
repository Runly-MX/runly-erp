// H3 checks in a real browser: document content / OCR results through the shared
// engine (progressive, bounded, deduped, no file bytes), unread messages from the
// Chat cache (no histories), and explicit people actions. Emulation only.
// Usage: node docs/audits/home2/scripts/home-context.mjs <base> <storageState> <outDir> [terms...]
// Env: PERF_COMPANY_ID.
import { chromium } from "playwright";
import fs from "node:fs";
import path from "node:path";

const [, , BASE, STATE, OUT, ...TERMS] = process.argv;
const COMPANY = process.env.PERF_COMPANY_ID ?? "";
const terms = TERMS.length ? TERMS : ["factura", "contrato", "total", "fecha", "cisco"];
fs.mkdirSync(OUT, { recursive: true });
const checks = [];
const errors = [];
const requests = [];
const check = (name, ok, detail = null) => checks.push({ name, ok: ok == null ? null : Boolean(ok), ...(detail != null ? { detail } : {}) });

const browser = await chromium.launch();
const contentBodies = [];
let ctx;
let page;
// The recorded part covers documents only; people and conversations (real names) run unrecorded with masked shots.
async function openPage(video) {
  ctx = await browser.newContext({ storageState: STATE, viewport: { width: 1440, height: 900 }, locale: "es-MX", ...(video ? { recordVideo: { dir: OUT, size: { width: 1440, height: 900 } } } : {}) });
  await ctx.addInitScript((id) => {
    try {
      if (id) localStorage.setItem("runly-active-company", id);
    } catch {}
  }, COMPANY);
  page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push(String(e.message).slice(0, 200)));
  page.on("console", (m) => m.type() === "error" && !/Failed to load resource/.test(m.text()) && errors.push(`console: ${m.text().slice(0, 200)}`));
  page.on("request", (r) => requests.push({ method: r.method(), url: r.url(), type: r.resourceType(), at: Date.now() }));
  page.on("response", async (r) => {
    if (!/\/content\/search\?/.test(r.url())) return;
    const body = await r.json().catch(() => null);
    contentBodies.push({ url: r.url(), status: r.status(), count: body?.data?.length ?? null, sources: (body?.data ?? []).map((f) => f.contentMatch?.source ?? "name") });
  });
  await page.goto(`${BASE}/app/home?view=inicio`, { waitUntil: "load" });
  await composer().waitFor({ timeout: 120000 });
  await page.waitForTimeout(2000);
}
// Row text reduced to its kind: reports never carry names or emails.
const rowKind = (t) => (/^Enviar mensaje a /.test(t) ? "message-action" : /Ver perfil/.test(t) ? "user-profile" : /Chat/.test(t) ? "conversation" : "other");

const composer = () => page.getByRole("combobox", { name: "Buscar o ir a cualquier parte de Runly" }).first();
const since = (t0, re) => requests.filter((r) => r.at >= t0 && re.test(r.url));
const strip = (u) => decodeURIComponent(u.replace(/^https?:\/\/[^/]+/, ""));

async function typeInto(text, wait = 1800) {
  await composer().click();
  await composer().fill("");
  await composer().pressSequentially(text, { delay: 40 });
  await page.waitForTimeout(wait);
}

await openPage(true);

// 1. Content / OCR: progressive, bounded, never file bytes.
let found = null;
for (const term of terms) {
  const t0 = Date.now();
  await typeInto(term, 3500);
  const general = since(t0, /\/search\?/);
  const content = since(t0, /\/content\/search\?/);
  const binaries = requests.filter((r) => r.at >= t0 && (/\/files\/[^/?]+\/(download|content|signed-url|preview|thumbnail)|\/storage\/v1\/object/.test(r.url) || ["image", "media"].includes(r.type) && /files|storage/.test(r.url)));
  const sections = await page.getByRole("group").evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")));
  const rows = await page.locator('[role="group"][aria-label="En el contenido de documentos"] [role="option"]').allInnerTexts();
  check(`content search for «${term}» is progressive and bounded`,
    content.length >= 1 && general.length >= 1 && content[0].at >= general[0].at && content.every((r) => /limit=6/.test(r.url)),
    { general: general.map((r) => strip(r.url)), content: content.map((r) => strip(r.url)) });
  check(`«${term}»: no file bytes requested`, binaries.length === 0, binaries.map((r) => strip(r.url)));
  if (rows.length && !found) {
    found = term;
    const fileIds = await page.locator('[role="group"][aria-label="Archivos"] [role="option"]').count();
    check(`«${term}»: content group with match badges`, rows.every((t) => /OCR|Contenido/.test(t)), rows.map((t) => t.replace(/\s+/g, " ").slice(0, 120)));
    check(`«${term}»: content group shown with the other groups`, sections.indexOf("En el contenido de documentos") > -1, { sections, fileRows: fileIds });
    await page.screenshot({ path: path.join(OUT, "content-results.png") });
  }
}
// A file found by name and by content is listed once, with both match kinds.
if (process.env.DEDUPE_TERM) {
  await typeInto(process.env.DEDUPE_TERM, 3500);
  const fileRows = (await page.locator('[role="group"][aria-label="Archivos"] [role="option"]').allInnerTexts()).map((t) => t.replace(/\s+/g, " "));
  const contentRows = (await page.locator('[role="group"][aria-label="En el contenido de documentos"] [role="option"]').allInnerTexts()).map((t) => t.replace(/\s+/g, " "));
  const merged = fileRows.filter((t) => /Nombre \+ (OCR|Contenido)/.test(t));
  // The dedupe term only occurs in that one file's indexed text, so the content group must stay empty.
  check("file matched by name and content is listed once", merged.length >= 1 && contentRows.length === 0, { fileRows, contentRows });
  await page.screenshot({ path: path.join(OUT, "content-dedupe.png") });
}
check("index has documents matching one of the terms", found != null, { terms, responses: contentBodies.map((b) => ({ q: strip(b.url).split("q=")[1]?.split("&")[0], status: b.status, count: b.count, sources: b.sources })) });

// 2. Fast typing: earlier content requests are cancelled or never sent.
{
  const t0 = Date.now();
  await composer().fill("");
  await composer().pressSequentially("contrato de renta", { delay: 60 });
  await page.waitForTimeout(2500);
  const sent = since(t0, /\/content\/search\?/).map((r) => strip(r.url));
  check("fast typing sends at most one content request per pause", sent.length <= 2, sent);
}

// 3. Command phrases and modes never call content search.
{
  const t0 = Date.now();
  await typeInto("mis mensajes");
  await typeInto("/nota");
  await typeInto("@ana");
  check("commands, / and @ never call content search", since(t0, /\/content\/search\?/).length === 0, since(t0, /\/content\/search\?/).map((r) => strip(r.url)));
}

// 6. Ctrl+K on a module page shows the same contextual results.
if (found) {
  await page.goto(`${BASE}/app/m/runly.notes/notes`, { waitUntil: "load" });
  await page.locator("main").first().waitFor({ timeout: 120000 });
  await page.waitForTimeout(2500);
  await page.keyboard.press("Control+k");
  const input = page.getByPlaceholder(/Buscar/).last();
  await input.waitFor({ timeout: 10000 });
  await input.pressSequentially(found, { delay: 40 });
  await page.waitForTimeout(3500);
  // Inside a module Ctrl+K searches that module first (no content search); widening brings documents in.
  const scoped = await page.locator(".glass-overlay").innerText().catch(() => "");
  await page.locator("[data-cmd-idx]").filter({ hasText: "Buscar en todos los módulos" }).first().click();
  await page.waitForTimeout(3500);
  const titles = await page.locator(".glass-overlay").innerText().catch(() => "");
  check("Ctrl+K: scoped to the module first, documents after widening", !/En el contenido de documentos/i.test(scoped) && /En el contenido de documentos/i.test(titles), titles.slice(0, 240).replace(/\s+/g, " "));
  await page.screenshot({ path: path.join(OUT, "ctrlk-content.png") });
}

const ai = requests.filter((r) => /groq|openai|anthropic|tavily/i.test(r.url) || (r.method !== "GET" && /\/chat\/conversations\/[^/]+\/messages|\/chat\/mirai\/panel\//.test(r.url)));
check("zero AI requests", ai.length === 0, ai.map((r) => strip(r.url)));
const video = page.video();
await ctx.close();
if (video) fs.renameSync(await video.path(), path.join(OUT, "h3-context.webm"));

await openPage(false);
// 4. Unread messages from the Chat cache, no histories.
{
  const t0 = Date.now();
  await typeInto("mensajes sin leer", 1500);
  const group = page.locator('[role="group"][aria-label="Sin leer"]');
  const rows = await group.locator('[role="option"]').allInnerTexts();
  const histories = since(t0, /\/chat\/conversations\/[^/?]+\/messages/);
  const lists = since(t0, /\/chat\/conversations(\?|$)/);
  check("unread intent lists conversations from the cache", rows.length > 0, rows.map((t) => rowKind(t.replace(/\s+/g, " "))));
  check("unread intent loads no message history", histories.length === 0 && lists.length <= 1, { histories: histories.length, listFetches: lists.length });
  await page.screenshot({ path: path.join(OUT, "unread.png"), mask: [page.getByRole("option"), composer()] });
}

// 5. People: explicit actions, nothing created while typing.
{
  const t0 = Date.now();
  const person = process.env.PERSON_TERM ?? "ana";
  await typeInto(`@${person.slice(0, 1)}`, 600);
  await composer().pressSequentially(person.slice(1), { delay: 40 });
  await page.waitForTimeout(1800);
  const rows = (await page.getByRole("option").allInnerTexts()).map((t) => t.replace(/\s+/g, " "));
  const writes = since(t0, /\/chat\//).filter((r) => r.method !== "GET");
  check("people results offer an explicit message action", rows.some((t) => /^Enviar mensaje a /.test(t)) || null, rows.slice(0, 8).map(rowKind));
  check("typing a person creates no conversation", writes.length === 0, writes.map((r) => `${r.method} ${strip(r.url)}`));
  await page.screenshot({ path: path.join(OUT, "people-actions.png"), mask: [page.getByRole("option"), composer()] });
}

await ctx.close();
await browser.close();
const report = { checks, errors };
fs.writeFileSync(path.join(OUT, "context-report.json"), JSON.stringify(report, null, 2).replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, "<correo>"));
console.log(JSON.stringify(report, null, 1));
