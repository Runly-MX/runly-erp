// Historical answers of a Home conversation as the reader may see them now (Home 3 Block C). A result shows its
// receipt (counts of then) only if its source is still available and the reader's access key equals the one stored
// with it, or the reader is an administrator. Otherwise it is "restricted": no counts and no summary, and it can
// still be opened with current figures when the source is available. A MirAI answer that read a module whose access
// changed loses its text and cards. The same view feeds the model context, so MirAI never re-reads what the person
// can no longer see. Nothing is recomputed or rewritten in the database.
import { HOME_MESSAGE_VERSION } from "@runly/validators";

const RESTRICTED_RESULT = "Resultado restringido: con tus permisos actuales no puedes ver las cifras de esta consulta.";
const RESTRICTED_ANSWER = "Esta respuesta de MirAI usó información a la que ya no tienes acceso.";

const modulesOf = (home) => {
  if (home?.kind === "result") return [home.plan?.module];
  if (home?.kind === "answer") return (home.uses ?? []).map((u) => u.module);
  return [];
};

// access: home-query access(ctx) -> { isAdmin, key(module), sourceAvailable(sourceKey) }
export async function accessView(messages, access) {
  const needed = new Set(messages.flatMap((m) => (m.role === "assistant" ? modulesOf(m.home) : [])).filter(Boolean));
  const keys = new Map(await Promise.all([...needed].map(async (mod) => [mod, await access.key(mod)])));
  return messages.map((m) => (m.role === "assistant" ? viewOf(m, access, keys) : m));
}

function viewOf(m, access, keys) {
  const h = m.home;
  if (h?.kind === "result") {
    const available = access.sourceAvailable(h.sourceKey);
    const same = access.isAdmin || (h.receipt?.access && h.receipt.access === keys.get(h.plan?.module));
    if (available && same) return m;
    return {
      ...m,
      body: RESTRICTED_RESULT,
      home: {
        v: HOME_MESSAGE_VERSION, origin: h.origin, kind: "result", sourceKey: h.sourceKey,
        plan: available ? h.plan : { v: 1, module: h.plan?.module, entity: h.plan?.entity, op: h.plan?.op },
        receipt: { kind: h.receipt?.kind, at: h.receipt?.at },
        restricted: available ? "access-changed" : "unavailable",
      },
    };
  }
  if (h?.kind === "answer") {
    const lost = !access.isAdmin && (h.uses ?? []).some((u) => keys.get(u.module) !== u.key);
    if (lost) return { ...m, body: RESTRICTED_ANSWER, home: { ...h, results: [], records: [], uses: [], restricted: "access-changed" } };
    const results = (h.results ?? []).filter((r) => access.sourceAvailable(r.sourceKey));
    return results.length === (h.results ?? []).length ? m : { ...m, home: { ...h, results } };
  }
  return m;
}
