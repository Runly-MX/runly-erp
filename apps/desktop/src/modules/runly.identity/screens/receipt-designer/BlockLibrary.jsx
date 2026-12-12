import { Lock, Plus } from "lucide-react";
import { BLOCKS } from "@runly/local-identity";

const GROUPS = [
  ["Encabezado", ["logo", "businessName", "address", "contact", "taxId", "branch"]],
  ["Documento", ["docTitle", "folio", "refundReference", "dateTime", "register", "operator"]],
  ["Importes", ["items", "closeSummary", "subtotal", "taxes", "total", "payments"]],
  ["Mensajes y códigos", ["text", "thanks", "promo", "policies", "qr", "barcode"]],
  ["Formato", ["separator", "spacer", "notice"]],
];

// Block catalog for the template's document type. Protected blocks appear once and are already in the document;
// the rest can be added (after the selected block) as many times as needed.
export default function BlockLibrary({ documentType, blocks, disabled, onAdd }) {
  return (
    <div className="space-y-3">
      {GROUPS.map(([title, types]) => {
        const items = types.filter((t) => BLOCKS[t].docs.includes(documentType));
        if (!items.length) return null;
        return (
          <div key={title} className="space-y-1">
            <h3 className="text-xs font-medium uppercase tracking-wide text-[hsl(var(--muted-foreground))]">{title}</h3>
            <ul className="space-y-1">
              {items.map((t) => {
                const locked = BLOCKS[t].protected && blocks.some((b) => b.type === t);
                return (
                  <li key={t}>
                    <button type="button" disabled={disabled || locked} onClick={() => onAdd(t)}
                      className="flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-[hsl(var(--muted))] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--ring))] disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:bg-transparent"
                      aria-label={locked ? `${BLOCKS[t].label}: ya está en el documento` : `Agregar ${BLOCKS[t].label}`}>
                      <span className="truncate">{BLOCKS[t].label}</span>
                      {locked ? <Lock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" /> : <Plus className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
    </div>
  );
}
