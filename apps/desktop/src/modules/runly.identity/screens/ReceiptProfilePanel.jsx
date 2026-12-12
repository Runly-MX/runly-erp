import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, EmptyState, SegmentedControl, SwitchField, TextField } from "@runly/ui";
import { ImageOff, ImagePlus, LayoutTemplate, Receipt } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "../../../auth/AuthProvider";
import { useActiveCompany } from "../../../company/ActiveCompanyProvider";
import { runly } from "../../../lib/runly";

const TEXTS = [
  ["businessName", "Nombre comercial", 80], ["address", "Dirección", 160], ["phone", "Teléfono", 40], ["taxId", "RFC", 20],
  ["thanks", "Mensaje de agradecimiento", 160], ["promo", "Mensaje promocional", 160], ["returnPolicy", "Política de devoluciones", 160],
];
const FLAGS = [["showLogo", "Mostrar logotipo"], ["showSku", "Mostrar SKU de cada artículo"], ["showTaxBreakdown", "Desglosar impuestos por tasa"], ["showCashier", "Mostrar cajero"]];
const toBase64 = (file) => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(String(r.result).split(",")[1] ?? "");
  r.onerror = () => reject(r.error);
  r.readAsDataURL(file);
});

// F02-D basic ticket customization. Saved per company and versioned; every new sale document copies the version it was
// issued with, so edits never change receipts already issued. Terminals download it with their key for offline use.
export default function ReceiptProfilePanel({ can }) {
  const { session } = useAuth();
  const token = session?.access_token;
  const { activeCompanyId } = useActiveCompany();
  const queryClient = useQueryClient();
  const fileRef = useRef(null);
  const navigate = useNavigate();
  const [draft, setDraft] = useState(null);
  const [paper, setPaper] = useState("58");
  const [preview, setPreview] = useState(null);
  const canEdit = can("pos.admin.update");
  const query = useQuery({ queryKey: ["pos-commercial", "receipt-profile", activeCompanyId], queryFn: () => runly.posCommercial.getReceiptProfile(token), enabled: Boolean(token && activeCompanyId && can("pos.admin.read")) });
  const loaded = query.data?.data;
  useEffect(() => { if (loaded) { setDraft({ ...loaded }); setPaper(String(loaded.paperWidth)); } }, [loaded]);

  // Debounced server preview of the unsaved draft (the same layout the printers use).
  useEffect(() => {
    if (!draft || !token) return undefined;
    const t = setTimeout(() => {
      runly.posCommercial.previewReceiptProfile({ ...draft, paperWidth: Number(paper) }, token).then((r) => setPreview(r.data)).catch(() => setPreview(null));
    }, 300);
    return () => clearTimeout(t);
  }, [draft, paper, token]);

  const save = useMutation({
    mutationFn: () => {
      const body = { version: loaded.version, paperWidth: Number(paper) };
      for (const [k] of TEXTS) body[k] = draft[k] ?? null;
      for (const [k] of FLAGS) body[k] = Boolean(draft[k]);
      if (draft.logoPngBase64 !== loaded.logoPngBase64) body.logoPngBase64 = draft.logoPngBase64 ?? null;
      return runly.posCommercial.updateReceiptProfile(body, token);
    },
    onSuccess: () => { toast.success("Comprobante actualizado. Aplica a las ventas nuevas."); queryClient.invalidateQueries({ queryKey: ["pos-commercial", "receipt-profile"] }); },
    onError: (e) => toast.error(e?.message ?? "No se pudo guardar el comprobante"),
  });

  async function pickLogo(e) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (file.type !== "image/png" || file.size > 64 * 1024) { toast.error("El logotipo debe ser PNG de hasta 64 KB y 576 px por lado."); return; }
    setDraft((d) => ({ ...d, logoPngBase64: null }));
    const b64 = await toBase64(file);
    setDraft((d) => ({ ...d, logoPngBase64: b64, showLogo: true }));
  }

  if (!can("pos.admin.read")) return null;
  if (query.isError) return <EmptyState icon={Receipt} title="No se pudo cargar el comprobante" description="Revisa tu conexión e inténtalo de nuevo." />;
  if (!draft) return null;
  const set = (k) => (e) => setDraft((d) => ({ ...d, [k]: e.target.value }));
  const dirty = JSON.stringify({ ...draft, paperWidth: Number(paper) }) !== JSON.stringify(loaded);

  return (
    <section aria-labelledby="receipt-profile-title" className="space-y-4 rounded-md border border-[hsl(var(--border))] p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 id="receipt-profile-title" className="text-base font-semibold text-[hsl(var(--foreground))]">Comprobante de venta</h2>
          <p className="text-sm text-[hsl(var(--muted-foreground))]">Versión {loaded.version}. Los cambios aplican solo a ventas nuevas; los comprobantes emitidos no cambian.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {can("pos.receiptDesign.view") && <Button type="button" variant="outline" onClick={() => navigate("/app/m/runly.identity/identity/receipt-designs")}><LayoutTemplate className="h-4 w-4" aria-hidden="true" />Diseños de comprobante</Button>}
          <SegmentedControl ariaLabel="Ancho de papel" value={paper} onChange={setPaper} disabled={!canEdit} options={[{ value: "58", label: "58 mm" }, { value: "80", label: "80 mm" }]} />
        </div>
      </div>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_auto]">
        <div className="space-y-3">
          {TEXTS.map(([k, label, max]) => <TextField key={k} label={label} value={draft[k] ?? ""} onChange={set(k)} maxLength={max} disabled={!canEdit} />)}
          {FLAGS.map(([k, label]) => <SwitchField key={k} id={`receipt-${k}`} label={label} checked={Boolean(draft[k])} onChange={(v) => setDraft((d) => ({ ...d, [k]: v }))} disabled={!canEdit} />)}
          <div className="flex flex-wrap items-center gap-2">
            <input ref={fileRef} type="file" accept="image/png" className="hidden" onChange={pickLogo} aria-hidden="true" tabIndex={-1} />
            <Button type="button" variant="outline" onClick={() => fileRef.current?.click()} disabled={!canEdit}><ImagePlus className="h-4 w-4" aria-hidden="true" />{draft.logoPngBase64 ? "Cambiar logotipo" : "Subir logotipo PNG"}</Button>
            {draft.logoPngBase64 && <Button type="button" variant="ghost" onClick={() => setDraft((d) => ({ ...d, logoPngBase64: null }))} disabled={!canEdit}><ImageOff className="h-4 w-4" aria-hidden="true" />Quitar logotipo</Button>}
          </div>
          <p className="text-xs text-[hsl(var(--muted-foreground))]">PNG de hasta 64 KB y 576 px por lado. Se imprime en blanco y negro; si no se puede usar, el comprobante muestra solo el nombre.</p>
          {canEdit && <Button type="submit" onClick={() => save.mutate()} loading={save.isPending} disabled={!dirty}>Guardar comprobante</Button>}
        </div>
        <figure className="space-y-1">
          <figcaption className="text-xs text-[hsl(var(--muted-foreground))]">Vista previa {paper} mm (venta de ejemplo)</figcaption>
          {preview ? <iframe title={`Vista previa del comprobante ${paper} mm`} sandbox="" srcDoc={preview[paper]} className="h-[28rem] rounded-md border border-[hsl(var(--border))] bg-white" style={{ width: paper === "80" ? "26rem" : "18rem" }} /> : <div className="h-[28rem] w-72 animate-pulse rounded-md bg-[hsl(var(--muted))]" />}
        </figure>
      </div>
    </section>
  );
}
