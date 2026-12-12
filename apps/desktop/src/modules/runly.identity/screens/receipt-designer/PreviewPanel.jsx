import { useMemo, useState } from "react";
import { Badge, SegmentedControl } from "@runly/ui";
import { previewHtml, previewLines, previewText } from "./designerShared.js";

// Live preview of the draft: the shared layout over a demonstration document of the template's type. "Gráfica" is
// what the Windows driver and the PDF/HTML views draw; "Texto ESC/POS" is the text a thermal printer receives (codes,
// logo and double height are added only when the printer profile declares them).
export default function PreviewPanel({ body, profile }) {
  const [variant, setVariant] = useState("normal");
  const [copy, setCopy] = useState("original");
  const [paper, setPaper] = useState(String(body?.paper ?? 80));
  const [view, setView] = useState("graphic");
  const lines = useMemo(() => (body ? previewLines(body, { kind: body.documentType, variant, paper: Number(paper), copy: copy === "copy", profile }) : []), [body, variant, paper, copy, profile]);
  const html = useMemo(() => previewHtml(lines, Number(paper), profile?.logoPngBase64), [lines, paper, profile]);
  const width = paper === "80" ? "26rem" : "18rem";
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <SegmentedControl ariaLabel="Papel" size="sm" value={paper} onChange={setPaper} options={[{ value: "58", label: "58 mm" }, { value: "80", label: "80 mm" }]} />
        <SegmentedControl ariaLabel="Vista" size="sm" value={view} onChange={setView} options={[{ value: "graphic", label: "Gráfica" }, { value: "text", label: "Texto ESC/POS" }]} />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <SegmentedControl ariaLabel="Datos de ejemplo" size="sm" value={variant} onChange={setVariant} options={[{ value: "normal", label: "Normal" }, { value: "long", label: "Nombres largos" }]} />
        <SegmentedControl ariaLabel="Original o copia" size="sm" value={copy} onChange={setCopy} options={[{ value: "original", label: "Original" }, { value: "copy", label: "Reimpresión" }]} />
      </div>
      <div className="flex items-center gap-2">
        <Badge variant="warning" className="shrink-0 whitespace-nowrap">Datos de demostración</Badge>
        {String(body?.paper) !== paper && <span className="text-xs text-[hsl(var(--muted-foreground))]">Diseñado para {body?.paper} mm; se adapta al ancho real de la impresora.</span>}
      </div>
      <div className="overflow-x-auto rounded-md bg-[hsl(var(--muted))] p-3">
        {view === "graphic"
          ? <iframe title={`Vista previa ${paper} mm`} sandbox="" srcDoc={html} className="mx-auto block h-[36rem] rounded-md bg-white shadow-sm" style={{ width, maxWidth: "100%" }} />
          : <pre aria-label="Texto que recibe la impresora" className="mx-auto h-[36rem] overflow-auto rounded-md bg-white p-2 font-mono text-[12px] leading-tight text-black" style={{ width, maxWidth: "100%" }}>{previewText(lines)}</pre>}
      </div>
      <p className="text-xs text-[hsl(var(--muted-foreground))]">La impresora ESC/POS agrega QR, código de barras, logotipo y doble altura solo si su perfil los declara; si no, imprime el texto. El controlador de Windows imprime la doble altura en tamaño normal.</p>
    </div>
  );
}
