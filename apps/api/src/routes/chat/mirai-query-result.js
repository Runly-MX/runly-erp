// show_query_result: MirAI answers "ver los equipos en mantenimiento" with a result card
// (a short table, a number or a grouped list) and a button to open the full list, instead
// of pasting data into text. It runs the same deterministic Home query engine the Home
// input uses (declared sources only, module permission, area scope and company checked by
// the engine), so the model can never read more than the person could query. The card is
// stored in the reply's `metadata.resultBlocks`; the model only gets a short summary.
const MAX_BLOCKS = 2;
const MAX_ROWS = 8;
const MAX_COLUMNS = 4;

export const SHOW_QUERY_RESULT_DEF = {
  type: "function",
  function: {
    name: "show_query_result",
    description: "Muestra al usuario una tarjeta con el resultado de una consulta sobre sus registros (lista corta, total o agrupado) y un boton para abrir la lista completa. Usala cuando pidan ver, listar, contar o resumir equipos de inventario, vehiculos, compras, tareas u otros registros consultables; no pegues los datos en texto. module/entity de la fuente: runly.inventory/item (equipos), runly.fleet/vehicle (vehiculos), runly.fleet/service (servicios), runly.purchases/order|invoice (ordenes y facturas de compra), runly.projects/task (tareas), runly.calendar/event (eventos), runly.files/file (archivos); si no existe devuelve error. filters usa claves cerradas de la fuente; palabras sueltas como marca, ubicacion o condicion van en terms (ej. [\"camaras\", \"bodega\"]).",
    parameters: {
      type: "object",
      properties: {
        module: { type: "string" },
        entity: { type: "string" },
        op: { type: "string", enum: ["list", "count", "group"] },
        filters: { type: "object", additionalProperties: { type: ["string", "boolean"] } },
        terms: { type: "array", items: { type: "string" }, maxItems: 6 },
        groupBy: { type: "string" },
        period: { type: "string", enum: ["today", "tomorrow", "week", "next7", "month", "last30", "year"] },
      },
      required: ["module", "entity", "op"],
    },
  },
};

function blockOf(response) {
  const { source, result, chips = [], plan } = response;
  const columns = (source.columns ?? []).slice(0, MAX_COLUMNS);
  const block = {
    v: 1,
    title: `${source.label}${chips.length ? `: ${chips.map((c) => c.label).join(" · ")}` : ""}`,
    source: { label: source.label, icon: source.icon, path: source.path, record: source.record ?? null, noun: source.noun, countLabel: source.countLabel, columns },
    kind: result.kind,
    total: result.total ?? null,
    more: Boolean(result.more),
  };
  if (result.kind === "list") block.rows = result.rows.slice(0, MAX_ROWS).map((r) => ({ id: r.id, ...Object.fromEntries(columns.map((c) => [c.key, r[c.key] ?? null])) }));
  else if (result.groups) {
    block.dimension = result.dimensionLabel ?? null;
    block.groups = result.groups.slice(0, MAX_ROWS).map((g) => ({ label: g.label, count: g.count }));
    block.more = result.groups.length > MAX_ROWS || block.more;
  }
  block.op = plan?.op ?? null;
  return block;
}

// getService: () => Promise<HomeQueryService> (the catalog that follows Builder installs).
export function createShowQueryResultTool({ getService }) {
  async function run(args, ctx) {
    if ((ctx.resultBlocks ?? []).length >= MAX_BLOCKS) return { error: `Ya hay ${MAX_BLOCKS} tarjetas en esta respuesta.` };
    const plan = { v: 1, module: String(args?.module ?? ""), entity: String(args?.entity ?? ""), op: args?.op, filters: args?.filters ?? {}, limit: MAX_ROWS };
    if (Array.isArray(args?.terms) && args.terms.length) plan.terms = args.terms.map(String).slice(0, 6);
    if (args?.groupBy) plan.groupBy = String(args.groupBy);
    if (args?.period) plan.period = args.period;
    try {
      const service = await getService();
      const out = await service.run(plan, { actorAuthUserId: ctx.actorAuthUserId, companyId: ctx.companyId, actorProfileId: ctx.actorProfileId });
      if (out.status === "needs_input") {
        return { necesita_aclarar: true, ambiguas: (out.ambiguities ?? []).map((a) => ({ palabra: a.term, opciones: a.options.map((o) => `${o.dimension}: ${o.label}`) })), sin_coincidencia: out.unmatched ?? [], note: "Pregunta al usuario cual quiere antes de volver a llamar." };
      }
      const block = blockOf(out);
      ctx.resultBlocks = [...(ctx.resultBlocks ?? []), block];
      return { mostrada: true, total: block.total, filas: (block.rows ?? []).slice(0, 5).map((r) => Object.values(r).slice(1).filter(Boolean).join(" | ")), grupos: block.groups?.slice(0, 5), note: "La tarjeta ya se muestra al usuario con el boton para abrir la lista; responde en una frase, sin repetir la tabla." };
    } catch (err) {
      return { error: String(err?.message ?? "No se pudo consultar.").slice(0, 200) };
    }
  }
  return { def: SHOW_QUERY_RESULT_DEF, run };
}
