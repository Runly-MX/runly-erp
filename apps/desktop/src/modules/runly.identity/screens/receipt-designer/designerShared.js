// F05-B Ticket Designer: shared helpers. The preview runs the SAME layout the printers use (@runly/local-identity
// layoutTemplate, ported line for line to the Rust runtime), over demonstration snapshots clearly marked as such.
import { layoutTemplate, modelFromDeviceSnapshot, modelFromDeviceRefund, modelFromCashClose, receiptHtml, receiptText, validateTemplate, BLOCKS, PAPER } from "@runly/local-identity";
import { useAuth } from "../../../../auth/AuthProvider";

export const DOC_LABELS = { SALE: "Venta", REFUND: "Devolución", CASH_CLOSE: "Corte de caja" };
export const STATUS = { DRAFT: ["Borrador", "secondary"], PUBLISHED: ["Publicada", "success"], ARCHIVED: ["Archivada", "outline"] };
export const SCOPE_LABELS = { COMPANY: "Empresa", OUTLET: "Sucursal", TERMINAL: "Caja" };
export const CONDITION_LABELS = { ALWAYS: "Siempre", HAS_DISCOUNT: "Si hay descuento", CASH_PAYMENT: "Si se pagó en efectivo", IS_COPY: "Solo en reimpresiones", NOT_COPY: "Solo en el original", HAS_LOGO: "Si hay logotipo" };
export const PROP_LABELS = { align: "Alineación", size: "Tamaño", bold: "Negritas", showSku: "Mostrar SKU", breakdown: "Desglosar por tasa", char: "Carácter", lines: "Líneas", text: "Texto", content: "Contenido" };
export const VALUE_LABELS = { L: "Izquierda", C: "Centro", R: "Derecha", N: "Normal", T: "Doble altura", FOLIO: "Folio", DOCUMENT_ID: "Identificador del documento" };

export function usePermissions() {
  const { userProfile } = useAuth();
  const permissions = userProfile?.permissions ?? [];
  return (key) => Boolean(userProfile?.isAdmin || permissions.includes(key));
}

const DEMO_NOTICE = "DATOS DE DEMOSTRACION. No es un comprobante.";
const line = (name, qty, price, total, tax, extra = {}) => ({ quantity: qty, discountAmount: extra.discount ?? "0.00", taxAmount: tax, totalAmount: total, amount: total,
  snapshot: { name, variantLabel: extra.variant ?? null, sku: extra.sku ?? "SKU-0001", unitPrice: price, tax: { rate: extra.rate ?? "16.0000", included: true } } });

/** Demonstration snapshots; header and messages come from the company's own receipt profile when it has one. */
export function sampleSnapshot(kind, variant, profile) {
  const header = { businessName: profile?.businessName || "Negocio de demostración", address: profile?.address ?? "Av. Ejemplo 123, Col. Centro", phone: profile?.phone ?? "55 0000 0000",
    taxId: profile?.taxId ?? "XAXX010101000", outletName: "Sucursal de ejemplo", terminalName: "Caja 1", logoSha256: profile?.hasLogo ? "logo" : null };
  const presentation = { thanks: profile?.thanks ?? "¡Gracias por su compra!", promo: profile?.promo ?? "Martes de 2x1 en bebidas", returnPolicy: profile?.returnPolicy ?? "Cambios dentro de 7 días con este comprobante." };
  const long = variant === "long";
  const lines = long
    ? [line("Café americano grande con leche deslactosada, extra caliente y canela", "2", "1234.50", "2469.00", "340.55", { variant: "Grande", sku: "CAF-AMER-G-0001", discount: "0.00" }),
      line("Piñata artesanal de cartón reciclado ÁÉÍÓÚ ñ", "1", "987654.32", "987654.32", "136228.18", { sku: "PIN-0007" }),
      line("Agua mineral", "3", "18.00", "48.00", "0.00", { rate: "0.0000", discount: "6.00" })]
    : [line("Café americano", "2", "35.00", "65.00", "8.97", { discount: "5.00" }), line("Pan dulce", "1", "18.00", "18.00", "2.48")];
  const totals = long ? { netBase: "853602.59", taxAmount: "136568.73", totalAmount: "990171.32" } : { netBase: "71.55", taxAmount: "11.45", totalAmount: "83.00" };
  const base = { folio: { text: "DEMO-C01-00000042" }, cashier: { name: "Cajera de ejemplo" }, currency: "MXN", localTime: "2026-12-12 13:45", header, presentation };
  if (kind === "REFUND") return { ...base, refundId: "01900000-0000-7000-8000-00000000demo", saleFolio: "DEMO-C01-00000041", folio: { text: "DEMO-C01-00000043" }, reason: { label: "Producto defectuoso" }, approver: { name: "Supervisora de ejemplo" },
    lines: lines.slice(0, 1), totals: long ? { netBase: "2128.45", taxAmount: "340.55", totalAmount: "2469.00" } : { netBase: "56.03", taxAmount: "8.97", totalAmount: "65.00" }, payments: [{ method: "CASH", amount: long ? "2469.00" : "65.00" }], notice: DEMO_NOTICE };
  if (kind === "CASH_CLOSE") return { sessionId: "01900000-demo", header, openedLocal: "2026-12-12 08:00", closedLocal: "2026-12-12 21:10", openedBy: "u1", closedBy: "u1", names: { u1: "Cajera de ejemplo" }, counted: "1653.00", difference: "-10.00", reason: "Faltante en arqueo",
    summary: { opening: "500.00", cashSales: long ? "990171.32" : "1113.00", salesCount: 67, cashIn: "100.00", cashOut: "50.00", refundsOut: "65.00", refundsCount: 1, expected: "1663.00", movements: 70 } };
  return { ...base, saleId: "01900000-0000-7000-8000-00000000demo", lines, totals, payments: [{ method: "CASH", applied: totals.totalAmount, tendered: long ? "1000000.00" : "100.00", change: long ? "9828.68" : "17.00" }], notice: DEMO_NOTICE };
}

/** Lines of the draft over a demonstration document; copy = reprint. Invalid drafts still preview (never print). */
export function previewLines(body, { kind, variant, paper, copy, profile }) {
  const snap = sampleSnapshot(kind, variant, profile);
  const opts = { copy, copyNote: copy ? "Reimpresión 2026-12-12 14:00 por Supervisora" : null, syncLabel: "Pendiente de sincronizar" };
  const model = kind === "REFUND" ? modelFromDeviceRefund(snap, opts) : kind === "CASH_CLOSE" ? modelFromCashClose(snap, opts) : modelFromDeviceSnapshot(snap, opts);
  return layoutTemplate(model, body, PAPER[paper].columns);
}
export function previewHtml(lines, paper, logoPngBase64) {
  return receiptHtml(lines, { title: "Vista previa", columns: PAPER[paper].columns, logoDataUrl: logoPngBase64 ? `data:image/png;base64,${logoPngBase64}` : null });
}
/** What an ESC/POS printer receives as text (accents follow the printer code page; shown here as plain text). */
export const previewText = (lines) => receiptText(lines);

export const validate = (body) => (body ? validateTemplate(body) : { ok: false, errors: [], warnings: [] });
export const blockLabel = (type) => BLOCKS[type]?.label ?? type;
export const isProtected = (type) => Boolean(BLOCKS[type]?.protected);

/** Undo/redo history of the draft body (bounded). */
export function historyReducer(state, action) {
  switch (action.type) {
    case "reset": return { past: [], present: action.body, future: [] };
    case "set": return action.body === state.present ? state : { past: [...state.past, state.present].slice(-100), present: action.body, future: [] };
    case "undo": return state.past.length ? { past: state.past.slice(0, -1), present: state.past.at(-1), future: [state.present, ...state.future] } : state;
    case "redo": return state.future.length ? { past: [...state.past, state.present], present: state.future[0], future: state.future.slice(1) } : state;
    default: return state;
  }
}

export function downloadJson(name, data) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
  const a = Object.assign(document.createElement("a"), { href: url, download: `${name.replace(/[^\w.-]+/g, "_")}.json` });
  a.click();
  URL.revokeObjectURL(url);
}
