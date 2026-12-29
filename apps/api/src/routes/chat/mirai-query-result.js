// show_query_result: MirAI answers "ver los equipos en mantenimiento" with a result card
// (a short table, a number or a grouped list) and a button to open the full list, instead
// of pasting data into text. It runs the same deterministic Home query engine the Home
// input uses (declared sources only, module permission, area scope and company checked by
// the engine), so the model can never read more than the person could query. The card is
// stored in the reply's `metadata.resultBlocks` as its plan (v2, see blockOf); the model only gets a short summary.
import { answerIntent } from "@runly/core";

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
        resultSetId:{type:'string',description:'Referencia autorizada de un resultado previo; evita repetir la consulta.'},
        resultAction:{type:'string',enum:['summary','page','filter']},
        page:{type:'integer',minimum:1},
        module: { type: "string" },
        entity: { type: "string" },
        op: { type: "string", enum: ["list", "count", "group"] },
        filters: { type: "object", additionalProperties: { type: ["string", "boolean"] } },
        terms: { type: "array", items: { type: "string" }, maxItems: 6 },
        groupBy: { type: "string" },
        period: { type: "string", enum: ["today", "tomorrow", "week", "next7", "month", "last30", "year"] },
      },
      required: [],
    },
  },
};

// The stored card (v2) is the recipe, never the records: the plan and how to draw it. The browser runs the plan again
// through POST /home/query when it shows the card, so a card read later reflects the person's current permissions,
// area scope and records (Home 3 C1). Rows and counts only travel to the model inside this turn, as its tool result.
function blockOf(response) {
  const { source, chips = [], plan, result } = response;
  return {
    v: 2,
    title: `${source.label}${chips.length ? `: ${chips.map((c) => c.label).join(" · ")}` : ""}`,
    source: { module: source.module ?? plan?.module ?? null, entity: source.entity ?? plan?.entity ?? null, label: source.label, icon: source.icon, path: source.path, record: source.record ?? null, noun: source.noun, countLabel: source.countLabel, columns: (source.columns ?? []).slice(0, MAX_COLUMNS) },
    kind: result.kind,
    op: plan?.op ?? null,
    plan: { ...plan, limit: MAX_ROWS, page: undefined },
  };
}

// What the model reads in this turn (never stored): the first rows or groups as short text.
function digestOf(result, columns) {
  if (result.kind === "list") return { filas: (result.rows ?? []).slice(0, 5).map((r) => columns.map((c) => r[c.key]).filter(Boolean).join(" | ")) };
  if (result.groups) return { grupos: result.groups.slice(0, 5).map((g) => ({ label: g.label, count: g.count })) };
  return {};
}

// getService: () => Promise<HomeQueryService> (the catalog that follows Builder installs).
export function createShowQueryResultTool({ getService }) {
  async function run(args, ctx) {
    if ((ctx.resultBlocks ?? []).length >= MAX_BLOCKS) return { error: `Ya hay ${MAX_BLOCKS} tarjetas en esta respuesta.` };
    // "cuántas laptops tenemos" asks for a number: a model that picked a list gets the total (the card still offers the
    // list). Read from the person's own words, never from the model.
    const op = args?.op === "list" && !args?.groupBy && answerIntent(ctx.userText) === "count" ? "count" : args?.op;
    // Models often write the entity as "runly.inventory/item" or "runly.inventory.item": split it instead of failing on the pattern.
    let mod = String(args?.module ?? ""), ent = String(args?.entity ?? "");
    const qual = ent.match(/^(runly\.[a-z0-9_-]+)[/.:]([a-z][a-z0-9_]*)$/i); if (qual) { if (!mod) mod = qual[1]; ent = qual[2]; }
    const plan = { v: 1, module: mod, entity: ent, op, filters: args?.filters ?? {}, limit: MAX_ROWS };
    if (Array.isArray(args?.terms) && args.terms.length) plan.terms = args.terms.map(String).slice(0, 6);
    if (args?.groupBy) plan.groupBy = String(args.groupBy);
    if (args?.period) plan.period = args.period;
    try {
      const service = await getService();
      if(args?.resultSetId&&service.resultSets){
        if(args.resultAction==='filter'){
          const derived=await service.resultSets.derive(ctx,args.resultSetId,{filters:args.filters,terms:args.terms});
          const block=blockOf(derived.response);Object.assign(block,{v:3,resultSetId:derived.header.resultSetId,conversationId:ctx.conversationId});
          (ctx.resultBlocks??=[]).push(block);(ctx.retainedResults??=[]).push(derived.header);
          (ctx.erpModules??=new Set()).add(derived.header.sourceModule);
          if(derived.header.sourceModule==='runly.purchases')ctx.operation?.dataClasses?.add('financial');
          return derived.model;
        }
        const page=await service.resultSets.read(ctx,args.resultSetId,{page:args.page,limit:5});
        const summary={resultSetId:page.resultSet.resultSetId,module:page.resultSet.sourceModule,entity:page.resultSet.entityType,
          count:page.resultSet.totalCount,availableCount:page.resultSet.availableCount,coverage:page.resultSet.coverage,availableActions:page.resultSet.supportedActions};
        (ctx.erpModules??=new Set()).add(summary.module);
        const retained=blockOf(page);Object.assign(retained,{v:3,resultSetId:args.resultSetId,conversationId:ctx.conversationId});
        (ctx.resultBlocks??=[]).push(retained);(ctx.retainedResults??=[]).push(page.resultSet);
        if(summary.module==='runly.purchases')ctx.operation?.dataClasses?.add('financial');
        if(args.resultAction==='page'){
          const sample=[...(page.result.rows??page.result.groups??[])];
          while(sample.length&&JSON.stringify({...summary,sample}).length>1500)sample.pop();
          return {...summary,sample,sampleReduced:sample.length<(page.result.rows??page.result.groups??[]).length,note:'Muestra limitada y autorizada; los valores no se cortan y el conjunto completo permanece en Runly.'};
        }
        return summary;
      }
      const out = await service.run(plan, { actorAuthUserId: ctx.actorAuthUserId, companyId: ctx.companyId, actorProfileId: ctx.actorProfileId });
      if (out.status === "needs_input") {
        return { necesita_aclarar: true, ambiguas: (out.ambiguities ?? []).map((a) => ({ palabra: a.term, opciones: a.options.map((o) => `${o.dimension}: ${o.label}`) })), sin_coincidencia: out.unmatched ?? [], note: (out.ambiguities ?? []).length ? "Pregunta al usuario cual quiere antes de volver a llamar." : "Esas palabras no coinciden con ningun tipo, estado ni marca. Si es un numero de serie, folio o texto exacto, no repitas esta herramienta: usa find_capabilities y run_capability (busqueda de inventario). Si no, pregunta al usuario." };
      }
      const block = blockOf(out);
      (ctx.erpModules??=new Set()).add(out.source.module);
      if(out.source.module==='runly.purchases')ctx.operation?.dataClasses?.add('financial');
      ctx.resultBlocks = [...(ctx.resultBlocks ?? []), block];
      if(service.resultSets)try{
        const saved=await service.resultSets.create(out.plan,ctx,{response:out,originOperationId:ctx.operation?.id??null});
        block.v=3;block.resultSetId=saved.header.resultSetId;block.conversationId=ctx.conversationId??null;
        (ctx.retainedResults??=[]).push(saved.header);
        return {mostrada:true,...saved.model,note:'El resultado permanece en Runly. Usa la referencia para consultar páginas o continuar; no repitas la consulta.'};
      }catch(err){
        if([403,404].includes(err.status)){ctx.resultBlocks=ctx.resultBlocks.filter(b=>b!==block);return {error:'El resultado ya no está disponible con tus permisos actuales.'};}
        if(err.code!=='unsupported_result_source')return {mostrada:true,total:out.result.total??null,retention:'unavailable',note:'La tarjeta conserva la consulta, pero no fue posible guardar una selección estable. No la uses como lote.'};
      }
      return { mostrada: true, total: out.result.total ?? null, ...digestOf(out.result, block.source.columns), note: "La tarjeta ya se muestra al usuario con el boton para abrir la lista; responde en una frase, sin repetir la tabla." };
    } catch (err) {
      const message = String(err?.message ?? "No se pudo consultar.").slice(0, 200);
      // A model that guesses filter keys (brand, category) loops on a bare error: say where those words go.
      return /Filtros no v/i.test(message) ? { error: message, note: "filters solo acepta las claves propias del tipo de registro (estado, ubicacion, area...). Marca, modelo, categoria o texto libre van en terms, por ejemplo terms:[\"Dell\",\"laptop\"]. No repitas el mismo filtro, y si quitas un filtro no digas que se aplico.", ...(err.validFilters ? { filtros_validos: err.validFilters } : {}) } : { error: message };
    }
  }
  async function revalidateResults(ctx){
    const service=await getService();if(!service.resultSets||!ctx.retainedResults?.length)return true;
    const before=ctx.retainedResults.length,allowed=[];
    for(const h of ctx.retainedResults)try{allowed.push(await service.resultSets.describeProduced(ctx,h.resultSetId));}catch{/* Never retain old counts after revocation. */}
    ctx.retainedResults=allowed;const ids=new Set(allowed.map(h=>h.resultSetId));
    ctx.resultBlocks=(ctx.resultBlocks??[]).filter(b=>!b.resultSetId||ids.has(b.resultSetId));
    return before===allowed.length;
  }
  return { def: SHOW_QUERY_RESULT_DEF, run, revalidateResults };
}
