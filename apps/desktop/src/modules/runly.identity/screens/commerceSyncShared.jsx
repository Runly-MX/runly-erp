import { Badge } from "@runly/ui";

// F02-E shared labels for the offline sync reconciliation center.
export const OP_LABELS = { CASH_SESSION_OPEN: "Apertura de caja", SALE: "Venta", CASH_MOVEMENT: "Movimiento de efectivo", CASH_SESSION_CLOSE: "Corte de caja", REFUND: "Devolución", REFUND_RELEASE: "Liberación de devoluciones" };
export const DISPOSITION_LABELS = { RESALABLE: "Revendible", DAMAGED: "Dañado", DEFECTIVE: "Defectuoso", INSPECTION: "En revisión", NOT_RECEIVED: "No recibido", WRITE_OFF: "Baja" };
export const STATE_LABELS = {
  RECEIVED: ["Recibida", "secondary"], WAITING_DEPENDENCY: ["En espera", "warning"], APPLIED: ["En orden", "success"], DUPLICATE: ["Repetida (ya contada)", "success"],
  RECONCILE: ["En revisión", "warning"], RESOLVED: ["Resuelta", "secondary"], REJECTED_INTEGRITY: ["Rechazada: datos alterados", "destructive"], REJECTED_AUTH: ["Rechazada: sin permiso", "destructive"],
};
export const KIND_LABELS = { ADMINISTRATIVE: "Administrativa", LOST: "Perdido o robado", COMPROMISED: "Clave comprometida" };
export const when = (v) => (v ? new Date(v).toLocaleString("es-MX") : "-");
export const money = (v) => (v == null ? "-" : Number(v).toLocaleString("es-MX", { style: "currency", currency: "MXN" }));
export const StateBadge = ({ state }) => { const [label, variant] = STATE_LABELS[state] ?? [state, "secondary"]; return <Badge variant={variant}>{label}</Badge>; };
