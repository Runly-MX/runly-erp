// CX1: actions on a Home conversation message (MirAI answers, Runly results, the person's own turns). Only actions the
// message really supports are shown. Desktop: discreet until hover or keyboard focus. Touch screens (no hover): always
// visible. A copy says "Copiado" only when the browser copied.
import { useEffect, useRef, useState } from "react";
import { Check, Copy, CornerUpLeft, Download, FileText, MoreHorizontal, RotateCcw, Sparkles, X } from "lucide-react";
import { toast } from "sonner";
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger, cn } from "@runly/ui";
import { toLocalIso } from "@runly/core";
import { copyText, downloadText, markdownToPlain } from "./clipboard";

const ICON = "h-8 w-8 p-0 text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))]";

async function copyAndSay(text, what = "Copiado") {
  const ok = await copyText(text);
  if (ok) toast.success(what);
  else toast.error("El navegador no permitió copiar. Selecciona el texto y usa Ctrl+C.");
  return ok;
}

// text: the message body; markdown: the body is Markdown (MirAI); sources: labels of what was consulted;
// onReply/onRegenerate: present only when the message supports them; fileName: base name for "Descargar".
export function MessageActions({ text, markdown = false, sources = [], onReply, onRegenerate, fileName = "respuesta", align = "start", className }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef(0);
  useEffect(() => () => clearTimeout(timer.current), []);
  const plain = markdown ? markdownToPlain(text) : String(text ?? "");
  if (!plain && !onReply) return null;

  async function copy() {
    if (await copyAndSay(plain)) {
      setCopied(true);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 1500);
    }
  }
  const stamp = toLocalIso();
  return (
    <div
      role="toolbar"
      aria-label="Acciones del mensaje"
      className={cn(
        "flex items-center gap-0.5 transition-opacity duration-150 motion-reduce:transition-none",
        // the focus rule sits inside the same media query, or the hidden state (emitted later) wins for keyboard users
        "[@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover/msg:opacity-100 [@media(hover:hover)]:focus-within:opacity-100",
        align === "end" && "justify-end",
        className,
      )}
    >
      {plain && (
        <Button type="button" variant="ghost" size="sm" className={ICON} aria-label={copied ? "Copiado" : "Copiar"} title="Copiar" onClick={copy}>
          {copied ? <Check size={15} aria-hidden /> : <Copy size={15} aria-hidden />}
        </Button>
      )}
      {onReply && (
        <Button type="button" variant="ghost" size="sm" className={ICON} aria-label="Responder" title="Responder" onClick={onReply}>
          <CornerUpLeft size={15} aria-hidden />
        </Button>
      )}
      {onRegenerate && (
        <Button type="button" variant="ghost" size="sm" className={ICON} aria-label="Regenerar respuesta" title="Regenerar respuesta" onClick={onRegenerate}>
          <RotateCcw size={15} aria-hidden />
        </Button>
      )}
      {plain && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button type="button" variant="ghost" size="sm" className={ICON} aria-label="Más acciones" title="Más acciones"><MoreHorizontal size={15} aria-hidden /></Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align={align === "end" ? "end" : "start"} className="min-w-56">
            <DropdownMenuItem onSelect={() => copyAndSay(plain, "Texto copiado")}><Copy size={14} aria-hidden /> Copiar como texto plano</DropdownMenuItem>
            {markdown && <DropdownMenuItem onSelect={() => copyAndSay(text, "Markdown copiado")}><FileText size={14} aria-hidden /> Copiar como Markdown</DropdownMenuItem>}
            <DropdownMenuItem onSelect={() => (markdown ? downloadText(`${fileName}-${stamp}.md`, text) : downloadText(`${fileName}-${stamp}.txt`, plain, "text/plain"))}>
              <Download size={14} aria-hidden /> Descargar ({markdown ? ".md" : ".txt"})
            </DropdownMenuItem>
            {sources.length > 0 && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuLabel>Fuentes consultadas</DropdownMenuLabel>
                {sources.map((s) => <p key={s} className="px-2 pb-1 text-xs text-[hsl(var(--muted-foreground))]">{s}</p>)}
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );
}

// CX4: the text the person selected inside one message, read from the browser's own selection (no custom selection,
// so native handles, the iOS menu, scrolling and zoom keep working). -> string ("" when nothing inside `ref`).
export function useSelectedText(ref) {
  const [text, setText] = useState("");
  useEffect(() => {
    function read() {
      const sel = typeof window !== "undefined" ? window.getSelection() : null;
      const node = ref.current;
      if (!sel || sel.isCollapsed || !node || !sel.rangeCount) { setText(""); return; }
      const range = sel.getRangeAt(0);
      setText(node.contains(range.commonAncestorContainer) ? sel.toString().trim().slice(0, 600) : "");
    }
    document.addEventListener("selectionchange", read);
    return () => document.removeEventListener("selectionchange", read);
  }, [ref]);
  return [text, () => { window.getSelection()?.removeAllRanges(); setText(""); }];
}

// A bar under the message (never over the selection, so it cannot cover the iOS or Android selection menu).
export function FragmentBar({ text, onClear, onReply, onAskMirai }) {
  if (!text) return null;
  return (
    <div className="flex w-full max-w-[min(42rem,100%)] flex-wrap items-center gap-1.5 rounded-2xl bg-[hsl(var(--foreground)/0.05)] px-3 py-2 text-xs" role="group" aria-label="Fragmento seleccionado">
      <span className="min-w-0 flex-1 truncate text-[hsl(var(--muted-foreground))]">«{text}»</span>
      <Button type="button" variant="ghost" size="sm" className="h-8 gap-1 px-2 text-xs" onMouseDown={(e) => e.preventDefault()} onClick={() => copyAndSay(text, "Fragmento copiado")}><Copy size={13} aria-hidden /> Copiar</Button>
      {onReply && <Button type="button" variant="ghost" size="sm" className="h-8 gap-1 px-2 text-xs" onMouseDown={(e) => e.preventDefault()} onClick={onReply}><CornerUpLeft size={13} aria-hidden /> Usar como contexto</Button>}
      {onAskMirai && <Button type="button" variant="ghost" size="sm" className="h-8 gap-1 px-2 text-xs" onMouseDown={(e) => e.preventDefault()} onClick={onAskMirai}><Sparkles size={13} aria-hidden /> Preguntar a MirAI</Button>}
      <Button type="button" variant="ghost" size="sm" className="h-8 w-8 p-0" aria-label="Quitar selección" onClick={onClear}><X size={13} aria-hidden /></Button>
    </div>
  );
}
