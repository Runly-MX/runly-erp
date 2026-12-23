import { useRef, useState } from "react";
import { Badge, Button, TextField, cn, formatBytes } from "@runly/ui";
import { CheckCircle2, CircleAlert, Loader2, Upload } from "lucide-react";
import { getApiUrl } from "../../../lib/runtimeConfig.js";

const CONCURRENCY = 3;
const dateLabel = (value) => new Date(value).toLocaleString("es-MX", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });

// Anonymous upload page of a runly.files folder link (spec 2026-12-23-files-folder-upload-links-design).
// The sender sees where the files go, never what the folder already holds.
export function PublicFolderUpload({ token, data }) {
  const inputRef = useRef(null);
  const [name, setName] = useState("");
  const [items, setItems] = useState([]);
  const [remaining, setRemaining] = useState(data.remaining);
  const [dragOver, setDragOver] = useState(false);
  const imagesOnly = data.mode === "upload_images";
  const patch = (id, change) => setItems((list) => list.map((item) => (item.id === id ? { ...item, ...change } : item)));

  async function sendOne(item) {
    if (item.file.size > data.maxBytes) return patch(item.id, { state: "error", error: `Supera el límite de ${formatBytes(data.maxBytes)}.` });
    patch(item.id, { state: "uploading" });
    const form = new FormData();
    form.append("file", item.file);
    if (name.trim()) form.append("name", name.trim());
    try {
      const response = await fetch(`${getApiUrl()}/public/folders/${encodeURIComponent(token)}/upload`, { method: "POST", body: form });
      const json = await response.json().catch(() => ({}));
      if (!response.ok) {
        const message = json.reason === "agotado" ? "El enlace ya no acepta más archivos." : json.reason === "vencido" ? "El enlace ya venció." : json.error;
        return patch(item.id, { state: "error", error: message ?? "No se pudo subir." });
      }
      if (json.data?.remaining != null) setRemaining(json.data.remaining);
      patch(item.id, { state: "done" });
    } catch {
      patch(item.id, { state: "error", error: "Sin conexión. Intenta de nuevo." });
    }
  }

  async function add(fileList) {
    const next = [...fileList].map((file, index) => ({ id: `${Date.now()}-${index}-${file.name}`, file, state: "waiting", error: null }));
    if (!next.length) return;
    setItems((list) => [...next, ...list]);
    const queue = [...next];
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, queue.length) }, async () => {
      while (queue.length) await sendOne(queue.shift());
    }));
  }

  const done = items.filter((item) => item.state === "done").length;
  const busy = items.some((item) => item.state === "uploading" || item.state === "waiting");
  const closed = remaining === 0;
  return (
    <div className="mx-auto flex min-h-dvh max-w-2xl flex-col gap-5 p-4 md:p-8">
      <header className="flex items-center gap-3">
        {data.company?.logoUrl ? <img src={data.company.logoUrl} alt={data.company.name} className="h-8 w-8 shrink-0 rounded-md object-contain" /> : null}
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-base font-semibold">{data.label || `Enviar archivos a «${data.name}»`}</h1>
          <p className="text-xs text-[hsl(var(--muted-foreground))]">
            {data.company?.name ? `${data.company.name} te pidió estos archivos.` : "Te pidieron estos archivos."} No necesitas cuenta.
          </p>
        </div>
      </header>

      <div className="flex flex-wrap gap-2 text-xs">
        <Badge variant="outline">{imagesOnly ? "Solo fotos y videos" : "Fotos, PDF, documentos y más"}</Badge>
        <Badge variant="outline">Hasta {formatBytes(data.maxBytes)} por archivo</Badge>
        {remaining != null && <Badge variant="outline">Quedan {remaining} {remaining === 1 ? "archivo" : "archivos"}</Badge>}
        {data.expiresAt && <Badge variant="outline">Disponible hasta {dateLabel(data.expiresAt)}</Badge>}
      </div>

      <TextField label="Tu nombre (opcional)" value={name} maxLength={80} onChange={(event) => setName(event.target.value)} placeholder="Así sabrán quién envió los archivos" />

      <button
        type="button"
        disabled={closed}
        onClick={() => inputRef.current?.click()}
        onDragOver={(event) => { event.preventDefault(); setDragOver(true); }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(event) => { event.preventDefault(); setDragOver(false); if (!closed) add(event.dataTransfer.files); }}
        className={cn(
          "flex min-h-48 flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-[hsl(var(--border))] p-6 text-center transition-colors",
          dragOver ? "border-primary bg-primary/5" : "hover:bg-[hsl(var(--muted))]/50",
          closed && "cursor-not-allowed opacity-60",
        )}
      >
        <Upload className="h-8 w-8 text-primary" />
        <span className="text-sm font-medium">{closed ? "Este enlace ya no acepta más archivos" : "Toca para elegir archivos o arrástralos aquí"}</span>
        <span className="text-xs text-[hsl(var(--muted-foreground))]">Puedes enviar varios a la vez.</span>
      </button>
      <input
        ref={inputRef}
        type="file"
        multiple
        accept={imagesOnly ? "image/*,video/*,.heic,.heif" : undefined}
        className="hidden"
        onChange={(event) => { add(event.target.files); event.target.value = ""; }}
      />

      {items.length > 0 && (
        <section aria-label="Archivos enviados" className="grid gap-2">
          <p role="status" className="text-sm text-[hsl(var(--muted-foreground))]">
            {busy ? "Subiendo..." : `${done} de ${items.length} ${items.length === 1 ? "archivo enviado" : "archivos enviados"}`}
          </p>
          <ul className="divide-y divide-[hsl(var(--border))] rounded-md border border-[hsl(var(--border))] bg-[hsl(var(--card))]">
            {items.map((item) => (
              <li key={item.id} className="flex items-center gap-3 p-3">
                {item.state === "done" ? <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
                  : item.state === "error" ? <CircleAlert className="h-4 w-4 shrink-0 text-[hsl(var(--destructive))]" />
                  : <Loader2 className={cn("h-4 w-4 shrink-0 text-[hsl(var(--muted-foreground))]", item.state === "uploading" && "animate-spin")} />}
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm" title={item.file.name}>{item.file.name}</p>
                  <p className={cn("text-xs", item.error ? "text-[hsl(var(--destructive))]" : "text-[hsl(var(--muted-foreground))]")}>
                    {item.error ?? `${formatBytes(item.file.size)} · ${item.state === "done" ? "Enviado" : item.state === "uploading" ? "Subiendo" : "En espera"}`}
                  </p>
                </div>
                {item.state === "error" && !closed && (
                  <Button type="button" variant="ghost" size="sm" onClick={() => sendOne(item)}>Reintentar</Button>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
