import { SegmentedControl, SelectField, SwitchField, TextareaField } from "@runly/ui";
import { Lock } from "lucide-react";
import { BLOCKS, CONDITIONS, TEMPLATE_LIMITS } from "@runly/local-identity";
import { CONDITION_LABELS, PROP_LABELS, VALUE_LABELS, blockLabel } from "./designerShared.js";

const HELP = {
  docTitle: "Obligatorio. Indica si es venta, devolución o corte, y marca siempre las reimpresiones como COPIA.",
  folio: "Obligatorio. El folio lo asigna la caja; el diseño no puede cambiarlo ni ocultarlo.",
  items: "Obligatorio. Cantidades, precios y descuentos vienen de la venta registrada.",
  taxes: "Obligatorio. Los impuestos vienen de la venta registrada.",
  total: "Obligatorio. El total no puede ocultarse ni modificarse.",
  payments: "Obligatorio. Forma de pago, efectivo recibido y cambio.",
  notice: "Obligatorio. Leyenda del documento (no es un CFDI) e identificador.",
  refundReference: "Obligatorio en devoluciones: venta original, motivo y quién autorizó.",
  closeSummary: "Obligatorio en cortes: fondo, ventas, movimientos y diferencia.",
  logo: "Usa el logotipo del perfil del comprobante. Si no hay, el bloque no se imprime.",
  thanks: "Texto del perfil del comprobante.", promo: "Texto del perfil del comprobante.", policies: "Texto del perfil del comprobante.",
  qr: "Contiene solo el folio o el identificador; nunca una dirección web.", barcode: "Código 128 del folio.",
};

// Properties of the selected block: only the closed set each block type allows (validated again on the server and on
// the register). Protected blocks show why they cannot be removed or conditioned.
export default function BlockInspector({ block, onChange, disabled, error }) {
  if (!block) return <p className="text-sm text-[hsl(var(--muted-foreground))]">Selecciona un bloque del documento para ver sus propiedades.</p>;
  const def = BLOCKS[block.type];
  const props = block.props ?? {};
  const setProp = (k, v) => onChange({ ...block, props: { ...props, [k]: v } });
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <h3 className="text-sm font-semibold">{blockLabel(block.type)}</h3>
        {def.protected && <Lock className="h-3.5 w-3.5 text-[hsl(var(--muted-foreground))]" aria-label="Bloque protegido" />}
      </div>
      {HELP[block.type] && <p className="text-xs text-[hsl(var(--muted-foreground))]">{HELP[block.type]}</p>}
      {Object.entries(def.props).map(([k, spec]) => {
        const value = props[k] ?? spec.default;
        if (spec.text) return <TextareaField key={k} label={PROP_LABELS[k]} value={value} maxLength={TEMPLATE_LIMITS.text} rows={3} disabled={disabled} error={error} onChange={(e) => setProp(k, e.target.value)} hint="Sin importes ni palabras como total, folio o cambio." />;
        if (spec.bool) return <SwitchField key={k} id={`prop-${block.id}-${k}`} label={PROP_LABELS[k]} checked={Boolean(value)} disabled={disabled} onChange={(v) => setProp(k, v)} />;
        if (spec.int) return <div key={k} className="space-y-1"><span className="text-sm font-medium">{PROP_LABELS[k]}</span><SegmentedControl ariaLabel={PROP_LABELS[k]} size="sm" value={String(value)} disabled={disabled} onChange={(v) => setProp(k, Number(v))} options={[1, 2, 3].map((n) => ({ value: String(n), label: String(n) }))} /></div>;
        if (spec.enum.length <= 4) return <div key={k} className="space-y-1"><span className="text-sm font-medium">{PROP_LABELS[k]}</span><SegmentedControl ariaLabel={PROP_LABELS[k]} size="sm" value={value} disabled={disabled} onChange={(v) => setProp(k, v)} options={spec.enum.map((v) => ({ value: v, label: VALUE_LABELS[v] ?? v }))} /></div>;
        return <SelectField key={k} label={PROP_LABELS[k]} value={value} disabled={disabled} onChange={(v) => setProp(k, v)} options={spec.enum.map((v) => ({ value: v, label: VALUE_LABELS[v] ?? v }))} />;
      })}
      {!def.protected && (
        <SelectField label="Mostrar" value={block.when ?? "ALWAYS"} disabled={disabled} options={CONDITIONS.map((c) => ({ value: c, label: CONDITION_LABELS[c] }))}
          onChange={(when) => { const { when: _w, ...rest } = block; onChange(when === "ALWAYS" ? rest : { ...rest, when }); }} />
      )}
    </div>
  );
}
