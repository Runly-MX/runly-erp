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
