import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { Copy, Download, Link2, Share2 } from "lucide-react";
import { Button } from "./Button.jsx";
import { TextField } from "./FormFieldsInput.jsx";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "./Dialog.jsx";
import { copyText } from "../lib/copy-text.js";
import { qrFileName } from "../lib/record-share.js";

// "Compartir" of a record: the internal link with its QR and, as `children`,
// whatever links without an account the module offers.
export function RecordShareDialog({ open, onOpenChange, title, url = null, children = null }) {
  const [dataUrl, setDataUrl] = useState("");
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState("");
  const canShare = typeof navigator !== "undefined" && Boolean(navigator.share);

  useEffect(() => {
    setCopied(false);
    setError("");
    setDataUrl("");
    if (!open || !url) return undefined;
    let cancelled = false;
    QRCode.toDataURL(url, { margin: 4, width: 480, errorCorrectionLevel: "M", color: { dark: "#000000", light: "#ffffff" } })
      .then((next) => { if (!cancelled) setDataUrl(next); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [open, url]);

  async function copy() {
    const ok = await copyText(url);
    setCopied(ok);
    setError(ok ? "" : "No se pudo copiar el enlace. Selecciónalo y cópialo.");
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={children ? "md:max-w-2xl" : "md:max-w-lg"} scrollable>
        <DialogHeader icon={Share2}>
          <DialogTitle>Compartir</DialogTitle>
          <DialogDescription className="break-words">{title}</DialogDescription>
        </DialogHeader>
        <div className="min-h-0 flex-1 space-y-6 overflow-y-auto p-4">
          {url ? (
            <section className="space-y-3">
              <div>
                <h3 className="text-sm font-semibold">Enlace interno</h3>
                <p className="text-xs text-[hsl(var(--muted-foreground))]">
                  Lo abre quien tenga cuenta en Runly y permiso para ver este registro.
                </p>
              </div>
              <TextField label="Enlace" icon={Link2} value={url} readOnly onFocus={(e) => e.target.select()} />
              <div className="flex flex-wrap gap-2">
                <Button type="button" size="sm" variant="outline" onClick={copy}>
                  <Copy className="mr-1 h-4 w-4" /> {copied ? "Copiado" : "Copiar enlace"}
                </Button>
                {canShare ? (
                  // Closing the system share sheet rejects; that is not an error.
                  <Button type="button" size="sm" variant="outline" onClick={() => navigator.share({ title, url }).catch(() => {})}>
                    <Share2 className="mr-1 h-4 w-4" /> Compartir...
                  </Button>
                ) : null}
              </div>
              {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
              {dataUrl ? (
                <div className="flex flex-col items-center gap-2">
                  <img src={dataUrl} alt={`Código QR del enlace a ${title}`} width={180} height={180} className="rounded-md bg-white" />
                  <Button asChild size="sm" variant="outline">
                    <a href={dataUrl} download={qrFileName(title)}>
                      <Download className="mr-1 h-4 w-4" /> Descargar QR
                    </a>
                  </Button>
                </div>
              ) : null}
            </section>
          ) : null}
          {children ? (
            <section className="space-y-3">
              <h3 className="text-sm font-semibold">Enlaces sin cuenta</h3>
              {children}
            </section>
          ) : null}
        </div>
        <DialogFooter>
          <Button type="button" onClick={() => onOpenChange(false)}>Listo</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
