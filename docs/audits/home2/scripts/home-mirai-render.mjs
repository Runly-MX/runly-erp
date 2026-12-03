// H7.1: MirAI answers with a Markdown table, a record chip and hostile content at every width
// in light and dark, with mocked thread messages (no provider is called). Checks: no page
// overflow, the table scrolls inside its own wrapper, the chip renders, nothing hostile runs.
// Usage: node docs/audits/home2/scripts/home-mirai-render.mjs <base> <storageState> <outDir>   (env PERF_COMPANY_ID)
import { chromium } from "playwright";
import fs from "node:fs";
import path from "node:path";

const [, , BASE, STATE, OUT] = process.argv;
fs.mkdirSync(OUT, { recursive: true });
const md = "Aqui tienes:\n\n## Resumen\n\n| Activo | Estado | Ubicacion muy larga para forzar desplazamiento horizontal |\n|---|---|---|\n| #[inventory_item:0198a8f2-1111-7000-8000-000000000001:LAP-01] | Activo | Oficina central, piso 3, ala norte |\n| LAP-02 | Baja | Bodega |\n\n- uno\n- dos\n\n[ok](https://example.com) [mal](javascript:alert(1)) <script>window.__xss=1</script> <img src=x onerror=\"window.__xss=2\"> ![p](https://evil.test/p.png)";
const results = [];
const errors = [];
const browser = await chromium.launch();
for (const dark of [false, true]) {
  for (const width of [320, 360, 390, 430, 768, 1024, 1440, 1920]) {
    const mobile = width < 768;
    const ctx = await browser.newContext({ storageState: STATE, viewport: { width, height: mobile ? 800 : 900 }, isMobile: mobile, hasTouch: mobile, locale: "es-MX" });
    await ctx.addInitScript(([id, d]) => { localStorage.setItem("runly-active-company", id); localStorage.setItem("runly-theme", JSON.stringify({ state: { isDark: d }, version: 0 })); }, [process.env.PERF_COMPANY_ID ?? "", dark]);
    const page = await ctx.newPage();
    page.on("pageerror", (e) => errors.push(`${width}${dark ? "d" : ""}: ${String(e.message).slice(0, 160)}`));
    let sends = 0;
    await page.route(/\/chat\/conversations\/[^/]+\/messages(\?.*)?$/, (r) => {
      if (r.request().method() === "POST") { sends += 1; return r.fulfill({ json: { data: { id: "u1" } } }); }
      const now = new Date().toISOString();
      return r.fulfill({ json: { data: [
        { id: "u1", body: "tabla", sender_type: "user", sender_id: "x", created_at: now, conversation_id: "c", message_type: "text" },
        { id: "a1", body: md, sender_type: "assistant", created_at: now, conversation_id: "c", message_type: "text" },
      ], hasMore: false } });
    });
    await page.goto(`${BASE}/app/home?view=inicio`, { waitUntil: "load" });
    const box = page.getByRole("combobox", { name: /Buscar o ir a cualquier/ }).first();
    await box.waitFor({ timeout: 120000 });
    await box.click();
    await box.pressSequentially("@MirAI tabla");
    await page.waitForTimeout(500);
    await box.press("Enter");
    await page.locator("table").first().waitFor({ timeout: 40000 });
    const r = await page.evaluate(() => {
      const t = document.querySelector("table");
      const w = t.parentElement;
      const bubble = w.closest("[class*='rounded-2xl']");
      const br = bubble?.getBoundingClientRect();
      return {
        xss: window.__xss ?? null,
        scripts: document.querySelectorAll("[data-home-view] script").length,
        evilImgs: document.querySelectorAll("img[src*='evil']").length,
        jsLinks: [...document.querySelectorAll("a")].filter((a) => /^javascript:/i.test(a.getAttribute("href") || "")).length,
        chip: Boolean(document.querySelector("table button")),
        rawToken: document.body.innerText.includes("#[inventory_item"),
        pageOverflow: document.documentElement.scrollWidth > innerWidth + 1,
        tableScrolls: w.scrollWidth > w.clientWidth,
        bubbleInside: br ? br.left >= -1 && br.right <= innerWidth + 1 : null,
      };
    });
    const ok = !r.xss && !r.scripts && !r.evilImgs && !r.jsLinks && r.chip && !r.rawToken && !r.pageOverflow && r.bubbleInside !== false;
    results.push({ width, dark, ok, ...r });
    console.log(`${ok ? "PASS" : "FAIL"} ${width}${dark ? " dark" : " light"} ${JSON.stringify(r)}`);
    if (width === 390 || width === 1440) await page.screenshot({ path: path.join(OUT, `mirai-table-${width}-${dark ? "dark" : "light"}.png`) });
    await ctx.close();
  }
}
await browser.close();
fs.writeFileSync(path.join(OUT, "mirai-render-report.json"), JSON.stringify({ results, errors }, null, 2));
console.log(results.every((x) => x.ok) && !errors.length ? "ALL PASS" : "HAS FAILURES", errors);
