// Icon for a menu action that did not declare one, from its Spanish verb.
import {
  Archive, ArrowRight, BadgeCheck, Ban, Check, Copy, Download, ExternalLink, Eye, FileDown, History, Link2,
  Pencil, Plus, Power, PowerOff, Printer, QrCode, RefreshCw, RotateCcw, Send, Settings2, Share2, Star, Trash2, Undo2, Unlink, Upload, UserPlus, X,
} from "lucide-react";

// First match wins: the specific ones go before the general verbs.
const RULES = [
  [/pestaña nueva|nueva pestaña/, ExternalLink],
  [/\bqr\b/, QrCode],
  [/^(desvincular|desligar)/, Unlink],
  [/^(desactivar|deshabilitar|inhabilitar)/, PowerOff],
  [/^(eliminar|borrar|quitar)/, Trash2],
  [/^(editar|renombrar|modificar|corregir|cambiar)/, Pencil],
  [/^(ver|abrir|vista previa|previsualizar)\b/, Eye],
  [/^(duplicar|copiar|clonar)/, Copy],
  [/^(activar|habilitar|reactivar)/, Power],
  [/^archivar/, Archive],
  [/^(restaurar|recuperar|reabrir)/, RotateCcw],
  [/^(compartir)/, Share2],
  [/^exportar/, FileDown],
  [/^descargar/, Download],
  [/^(importar|subir|cargar)/, Upload],
  [/^imprimir/, Printer],
  [/^(enviar|reenviar)/, Send],
  [/^asignar/, UserPlus],
  [/^(aprobar|autorizar)/, BadgeCheck],
  [/^rechazar/, X],
  [/^(cancelar|anular)/, Ban],
  [/^(deshacer|revertir)/, Undo2],
  [/^(agregar|añadir|nuevo|nueva|crear|registrar)/, Plus],
  [/^(relacionar|vincular|enlazar)/, Link2],
  [/^(historial|bitácora)/, History],
  [/^(configurar|ajustes|configuración)/, Settings2],
  [/^(actualizar|recargar|sincronizar)/, RefreshCw],
  [/^(marcar|completar|finalizar)/, Check],
  [/^usar como/, Star],
  [/^mover/, ArrowRight],
];

export function menuIconFor(label) {
  if (typeof label !== "string") return null;
  const text = label.trim().toLowerCase();
  return RULES.find(([pattern]) => pattern.test(text))?.[1] ?? null;
}
