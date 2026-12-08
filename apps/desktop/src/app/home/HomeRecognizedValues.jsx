// Values taken from recognized text: candidates (barcodes first, then tokens with a digit) the person picks or corrects before
// anything is searched; the search is the Inventory serial comparison. Shared by the text recognized from Archivos and by the
// temporary recognition. Candidates are suggestions: nothing is created or changed.
import { useMemo, useState } from "react";
import { Button, TextareaField, cn } from "@runly/ui";
import { recognizedIdentifiers } from "../../lib/universal/query/attachments";
import { HomeSerialCompare } from "./HomeSerialCompare";

export function HomeRecognizedValues({ pages }) {
  const [text, setText] = useState("");
  const [values, setValues] = useState(null);
  const candidates = useMemo(() => recognizedIdentifiers(pages), [pages]);
  const lines = text.split(/\r?\n/).map((v) => v.trim()).filter(Boolean);
  const toggle = (value) => setText((t) => {
    const list = t.split(/\r?\n/).map((v) => v.trim()).filter(Boolean);
    return (list.includes(value) ? list.filter((v) => v !== value) : [...list, value]).join("\n");
  });
  return (
    <div className="space-y-4">
      {candidates.length ? (
        <div className="space-y-2">
          <p className="text-sm">Posibles identificadores reconocidos. El reconocimiento puede equivocarse: elige o corrige los valores antes de buscar.</p>
          <div className="flex flex-wrap gap-2">
            {candidates.map((c) => (
              <button key={c} type="button" aria-pressed={lines.includes(c)} onClick={() => toggle(c)}
                className={cn("cursor-pointer rounded-full px-3 py-1 font-mono text-xs", lines.includes(c) ? "bg-(--brand-primary)/15 text-(--brand-primary-text) dark:text-(--brand-primary-on-dark)" : "fluid-glass")}>
                {c}
              </button>
            ))}
          </div>
        </div>
      ) : (
        <p className="text-sm text-[hsl(var(--muted-foreground))]">No se reconoció ningún valor con forma de número de serie. Escríbelo para buscarlo.</p>
      )}
      <TextareaField label="Números de serie a buscar (uno por línea)" rows={3} value={text} onChange={(e) => { setText(e.target.value); setValues(null); }} />
      <Button type="button" variant="outline" disabled={!lines.length} onClick={() => setValues(lines.slice(0, 500).map((value, i) => ({ row: i + 1, value })))}>Preparar búsqueda</Button>
      {values && <HomeSerialCompare values={values} sourceLabel="los identificadores elegidos" rowLabel="N.º" />}
    </div>
  );
}
