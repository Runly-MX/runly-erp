// apps/api/src/routes/chat/mirai-classifier.js
//
// Deterministic pre-classification of a MirAI turn (Home 3 Block C). The model classifier only ever changes one
// thing: whether the turn goes to the live (internet) path. "chat" and "general" run the same tool loop with the
// same tools and permissions. So the model call is only needed when internet is available AND the text has a live
// signal that the rules cannot settle. Everything else is decided here, without a model:
//   - no web provider            -> chat  (a live question is answered "no tengo internet" by the chat prompt)
//   - no live signal             -> chat
//   - strong live signal, no company words -> live
//   - otherwise                  -> null (ask the model classifier)
// Safety is unchanged: tools, permissions and confirmations are decided by the tool loop, never by the route.

const fold = (s) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

const STRONG_LIVE = /\b(tipo de cambio|dolar(es)?|euros?|bitcoin|btc|ethereum|cripto(moneda)?s?|cotizacion(es)?|clima|pronostico|noticias?|bolsa de valores|resultado del partido|marcador del)\b/;
const WEAK_LIVE = /\b(hoy|ahora mismo|actual(es|mente)?|reciente(s|mente)?|ultima version|en internet|en la web|busca en (internet|google|la web)|mercado)\b/;
const COMPANY = /\b(mis?|mio|nuestr[oa]s?|tengo|tenemos|empresa|inventario|equipos?|activos?|compras?|ordenes|orden de compra|facturas?|proveedor(es)?|clientes?|contactos?|empleados?|nomina|proyectos?|tareas?|calendario|eventos?|reunion(es)?|vehiculos?|flota|archivos?|documentos?|runly|registros?|ventas?|mensajes?|este|esta|estos|estas|esto)\b/;

// -> { route, mode } when the rules settle it, null when the model classifier must decide.
export function preClassify(text, { webEnabled = false } = {}) {
  if (!webEnabled) return { route: "chat", mode: "rule:no-web" };
  const t = fold(text);
  const strong = STRONG_LIVE.test(t);
  const weak = WEAK_LIVE.test(t);
  if (!strong && !weak) return { route: "chat", mode: "rule:no-live" };
  if (strong && !COMPANY.test(t)) return { route: "live", mode: "rule:live" };
  return null;
}
