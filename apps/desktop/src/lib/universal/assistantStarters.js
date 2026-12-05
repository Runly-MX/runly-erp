// "Hacer con MirAI" rows of the Home input: guided creations and lightweight listings that
// MirAI already supports (confirmable proposal cards for creating, read tools for listing).
// Choosing one starts a MirAI conversation with a guiding prompt; nothing is saved until the
// person confirms the proposal card, and MirAI itself enforces permissions. Pure: node --test.
import { tokenize } from "./textMatch.js";

const CREATE = ["crear", "nueva", "nuevo", "hacer", "generar", "registrar", "agregar", "anadir", "levantar", "alta", "capturar"];
const LIST = ["ver", "listar", "lista", "muestrame", "mostrar", "dame", "mis", "pendientes", "cuales", "cuantas", "cuantos", "consultar"];

const ask = (what) => `Quiero ${what}. Pídeme los datos que falten uno por uno, con preguntas cortas, y cuando los tengas propón el registro para que yo lo confirme.`;

export const ASSISTANT_STARTERS = [
  { id: "purchase-request", moduleKey: "runly.purchases", mode: "create", icon: "ShoppingCart", title: "Crear una solicitud de compra", terms: ["solicitud", "requisicion", "compra", "comprar"], prompt: ask("crear una solicitud de compra") },
  { id: "purchase-receipt", moduleKey: "runly.purchases", mode: "create", icon: "PackageCheck", title: "Registrar una recepción de compra", terms: ["recepcion", "recibir", "recibo", "mercancia"], prompt: ask("registrar la recepción de una compra") },
  { id: "purchase-pending", moduleKey: "runly.purchases", mode: "list", icon: "ClipboardList", title: "Ver compras pendientes", terms: ["compras", "solicitudes", "aprobaciones", "pendientes"], prompt: "Muéstrame mis compras y aprobaciones pendientes en una lista corta, con folio, proveedor, monto y estado." },
  { id: "inventory-item", moduleKey: "runly.inventory", mode: "create", icon: "PackagePlus", title: "Dar de alta un activo en inventario", terms: ["activo", "inventario", "equipo", "articulo"], prompt: ask("dar de alta un activo en inventario") },
  { id: "inventory-list", moduleKey: "runly.inventory", mode: "list", icon: "Package", title: "Ver equipos del inventario", terms: ["inventario", "equipos", "activos", "equipo"], prompt: "Muéstrame los equipos de mi inventario más recientes con una tarjeta de resultados, y pregúntame después si quiero filtrar por tipo, ubicación o estado." },
  { id: "fleet-list", moduleKey: "runly.fleet", mode: "list", icon: "CarFront", title: "Ver vehículos de la flotilla", terms: ["vehiculos", "flotilla", "unidades", "autos"], prompt: "Muéstrame los vehículos de la flotilla con una tarjeta de resultados y dime cuántos hay." },
  { id: "ledger-transaction", moduleKey: "runly.ledger", mode: "create", icon: "Receipt", title: "Registrar un movimiento contable", terms: ["movimiento", "factura", "gasto", "ingreso", "transaccion", "poliza"], prompt: ask("registrar un movimiento contable") },
  { id: "ledger-summary", moduleKey: "runly.ledger", mode: "list", icon: "Wallet", title: "Resumen de movimientos recientes", terms: ["movimientos", "gastos", "ingresos", "contabilidad", "resumen"], prompt: "Dame un resumen de mis movimientos contables recientes: totales de ingresos y gastos y los 5 más grandes." },
  { id: "pfm-movement", moduleKey: "runly.pfm", mode: "create", icon: "PiggyBank", title: "Registrar un gasto o ingreso personal", terms: ["gasto", "ingreso", "ticket", "personal", "finanzas"], prompt: ask("registrar un gasto o ingreso personal") },
  { id: "contact", moduleKey: "runly.contacts", mode: "create", icon: "UserPlus", title: "Crear un contacto", terms: ["contacto", "cliente", "proveedor", "persona"], prompt: ask("crear un contacto") },
  { id: "event", moduleKey: "runly.calendar", mode: "create", icon: "CalendarPlus", title: "Crear un evento en el calendario", terms: ["evento", "cita", "reunion", "calendario", "agendar"], prompt: ask("crear un evento en el calendario") },
  { id: "task", moduleKey: "runly.projects", mode: "create", icon: "ListPlus", title: "Crear una tarea de proyecto", terms: ["tarea", "pendiente", "proyecto"], prompt: ask("crear una tarea de proyecto") },
  { id: "employee", moduleKey: "runly.hr", mode: "create", icon: "UserRoundPlus", title: "Dar de alta un empleado", terms: ["empleado", "colaborador", "personal", "trabajador"], prompt: ask("dar de alta un empleado") },
  { id: "vehicle", moduleKey: "runly.fleet", mode: "create", icon: "CarFront", title: "Registrar un vehículo", terms: ["vehiculo", "unidad", "auto", "camioneta", "flotilla"], prompt: ask("registrar un vehículo de la flotilla") },
];

const hasWord = (words, list) => words.some((w) => list.includes(w));

// -> up to `limit` starters for modules the person has, best matches first.
export function assistantStarters(text, { moduleKeys, miraiAvailable = false, limit = 4 } = {}) {
  if (!miraiAvailable) return [];
  const words = tokenize(text);
  if (words.length < 1) return [];
  const allowed = moduleKeys instanceof Set ? moduleKeys : new Set(moduleKeys ?? []);
  const wantsCreate = hasWord(words, CREATE);
  const wantsList = hasWord(words, LIST);
  return ASSISTANT_STARTERS
    .filter((s) => allowed.has(s.moduleKey))
    .map((s) => {
      const hits = s.terms.filter((t) => words.some((w) => w === t || (w.length >= 4 && (t.startsWith(w) || w.startsWith(t))))).length;
      if (!hits) return null;
      const verb = s.mode === "create" ? wantsCreate : wantsList;
      return { s, score: hits * 2 + (verb ? 3 : 0) - (!verb && (wantsCreate || wantsList) ? 2 : 0) };
    })
    .filter((x) => x && x.score >= 2)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((x) => x.s);
}
