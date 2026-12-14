// Reconciliation results of a MirAI conversation: paged/filtered reads for the card and downloadable CSV/XLSX.
// Paths live under /conversations/:id/ so the chat router's conversation membership and company checks apply first.
// The service revalidates the reader's access to every source (files, Inventory, Purchases) on each request.
export function registerMiraiDocumentRoutes({ internal, requirePermission, docs, resolveProfileId, handleError }) {
  const ctxOf = async (c) => ({ actorAuthUserId: c.get("authUserId"), companyId: c.get("companyId"), conversationId: c.req.param("id"), actorProfileId: await resolveProfileId(c.get("authUserId")) });
  const num = (v, d, max) => Math.min(Math.max(Number.parseInt(v ?? "", 10) || d, 0), max);
  internal.get("/conversations/:id/mirai-documents/:alias", requirePermission("chat.conversations.create"), async (c) => {
    try {
      const q = c.req.query();
      return c.json({ data: await docs.result(await ctxOf(c), { resultId: c.req.param("alias"), view: q.view || "full", q: (q.q || "").slice(0, 120), offset: num(q.offset, 0, 100000), limit: num(q.limit, 10, 50) || 10 }) });
    } catch (err) { return handleError(c, err, "No se pudo leer el resultado."); }
  });
  // A file attached in Home for MirAI to analyze (explicit action): read here with the deterministic readers, kept as a structured source of this
  // conversation for its TTL; the original is not stored and nothing goes to an AI provider.
  internal.post("/conversations/:id/mirai-documents/attach", requirePermission("chat.conversations.create"), async (c) => {
    try {
      if (Number(c.req.header("content-length") ?? 0) > 11 * 1024 * 1024) return c.json({ error: "El archivo supera 10 MB." }, 413);
      const form = await c.req.formData(), file = form.get("file");
      if (!file || typeof file === "string") return c.json({ error: "Adjunta un archivo." }, 400);
      let sheets = null; try { const raw = form.get("sheets"); sheets = raw ? JSON.parse(String(raw)) : null; } catch { return c.json({ error: "sheets no es válido." }, 400); }
      if (sheets && (!Array.isArray(sheets) || sheets.length > 10)) return c.json({ error: "sheets no es válido." }, 400);
      const out = await docs.attachTemp({ ...(await ctxOf(c)), surface: "home" }, { buffer: Buffer.from(await file.arrayBuffer()), name: file.name, mime: file.type || null, sheets });
      return c.json({ data: out }, 201);
    } catch (err) { return handleError(c, err, "No se pudo adjuntar el archivo."); }
  });
  internal.delete("/conversations/:id/mirai-documents/:alias", requirePermission("chat.conversations.create"), async (c) => {
    try { return c.json({ data: await docs.release(await ctxOf(c), { id: c.req.param("alias"), force: true }) }); } catch (err) { return handleError(c, err, "No se pudo liberar el documento."); }
  });
  internal.get("/conversations/:id/mirai-documents/:alias/export", requirePermission("chat.conversations.create"), async (c) => {
    try {
      const q = c.req.query(), format = q.format === "csv" ? "csv" : "xlsx";
      const out = await docs.exportResult(await ctxOf(c), { resultId: c.req.param("alias"), view: q.view || "full", format });
      c.header("Content-Type", out.contentType);
      c.header("Content-Disposition", `attachment; filename="reconciliacion-${c.req.param("alias")}.${out.ext}"`);
      c.header("Cache-Control", "no-store");
      return c.body(out.body);
    } catch (err) { return handleError(c, err, "No se pudo exportar el resultado."); }
  });
}
