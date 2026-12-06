// The text of a document read in the Home (digital PDF, Word, text, or recognized by OCR): page by page, searchable, selectable,
// copyable and exportable. Nothing here is stored; it renders what the reader or the temporary recognition returned.
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Copy, Download, Search } from "lucide-react";
import { Button, Input, cn } from "@runly/ui";
import { countHits, exportText, highlight } from "../../lib/universal/documentText";

const SOURCE = { digital: "Texto digital", ocr: "Reconocido por OCR" };

// pages: [{ key, label, text, source?: 'digital'|'ocr', note?: string, confidence?: number|null }]
export function HomeDocumentText({ name, pages }) {
  const [query, setQuery] = useState("");
  const needle = query.trim();
  const hits = useMemo(() => pages.map((p) => (needle ? countHits(p.text, needle) : 0)), [pages, needle]);
  const total = hits.reduce((a, b) => a + b, 0);
  const shown = needle ? pages.filter((_, i) => hits[i] > 0) : pages;

  async function copy() {
    try {
      await navigator.clipboard.writeText(exportText(pages));
      toast.success("Texto copiado.");
    } catch {
      toast.error("No se pudo copiar. Selecciona el texto y cópialo manualmente.");
    }
  }
  function download() {
    const url = URL.createObjectURL(new Blob([exportText(pages)], { type: "text/plain;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `${String(name ?? "documento").replace(/\.[a-z0-9]{1,5}$/i, "")}.txt`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-52 flex-1">
          <Search size={15} aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[hsl(var(--muted-foreground))]" />
          <Input type="search" aria-label="Buscar en el texto" placeholder="Buscar en el texto" value={query} onChange={(e) => setQuery(e.target.value)} className="pl-9" />
        </div>
        <Button type="button" variant="outline" size="sm" className="gap-1.5" onClick={copy}><Copy size={14} aria-hidden /> Copiar</Button>
        <Button type="button" variant="outline" size="sm" className="gap-1.5" onClick={download}><Download size={14} aria-hidden /> Exportar .txt</Button>
      </div>
      <p className="text-xs text-[hsl(var(--muted-foreground))]" aria-live="polite">
        {needle
          ? total ? `${total} ${total === 1 ? "coincidencia" : "coincidencias"} en ${shown.length} ${shown.length === 1 ? "página" : "páginas"}.` : "Sin coincidencias."
          : `${pages.length} ${pages.length === 1 ? "página" : "páginas"}. Puedes seleccionar y copiar fragmentos.`}
      </p>
      <div className="max-h-[28rem] space-y-3 overflow-y-auto pr-1">
        {shown.map((p) => (
          <section key={p.key} aria-label={p.label} className="rounded-xl bg-[hsl(var(--muted)/0.45)] p-3">
            <header className="mb-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[hsl(var(--muted-foreground))]">
              <span className="font-medium text-[hsl(var(--foreground))]">{p.label}</span>
              {p.source && <span>{SOURCE[p.source]}</span>}
              {typeof p.confidence === "number" && <span>confianza del OCR {Math.round(p.confidence)}%</span>}
              {p.note && <span>{p.note}</span>}
            </header>
            {p.text.trim() ? (
              <pre className="whitespace-pre-wrap break-words font-sans text-sm leading-relaxed">
                {highlight(p.text, needle).map((piece, i) => (piece.hit ? <mark key={i} className="rounded bg-amber-300/60 px-0.5 text-inherit dark:bg-amber-400/40">{piece.text}</mark> : <span key={i}>{piece.text}</span>))}
              </pre>
            ) : (
              <p className={cn("text-sm italic text-[hsl(var(--muted-foreground))]")}>Sin texto en esta página.</p>
            )}
          </section>
        ))}
      </div>
    </div>
  );
}
