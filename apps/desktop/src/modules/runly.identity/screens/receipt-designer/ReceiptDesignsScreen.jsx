import { useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Badge, Button, ChoiceCardGroup, DataTable, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, ErrorState, PageHeader, SegmentedControl, SelectField, TextField } from "@runly/ui";
import { FilePlus2, Upload } from "lucide-react";
import { toast } from "sonner";
import { STARTER_DESIGNS, parseTemplateImport } from "@runly/local-identity";
import { useAuth } from "../../../../auth/AuthProvider";
import { useActiveCompany } from "../../../../company/ActiveCompanyProvider";
import { runly } from "../../../../lib/runly";
import { DOC_LABELS, STATUS, usePermissions } from "./designerShared.js";
import AssignmentsPanel from "./AssignmentsPanel.jsx";

const DESIGN_HINTS = { clasico: "El formato de siempre, ordenado y completo.", moderno: "Nombre y total destacados, con código QR.", minimalista: "Solo lo esencial, con aire.", detallado: "SKU, desglose de impuestos y código de barras." };
export const BASE = "/app/m/runly.identity/identity/receipt-designs";

// F05-B: receipt designs of the company. Drafts are edited in the designer; publishing freezes an immutable version;
// assignments choose the design per document type for the company, an outlet or a register. Printers are not here.
export default function ReceiptDesignsScreen() {
  const { session } = useAuth();
  const token = session?.access_token;
  const { activeCompanyId } = useActiveCompany();
  const can = usePermissions();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const fileRef = useRef(null);
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState({ design: "clasico", documentType: "SALE", paper: "80", name: "" });
  const query = useQuery({ queryKey: ["receipt-templates", activeCompanyId], queryFn: () => runly.posCommercial.listReceiptTemplates(token), enabled: Boolean(token && activeCompanyId && can("pos.receiptDesign.view")) });
  const data = query.data?.data;
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["receipt-templates"] });

  const create = useMutation({
    mutationFn: () => runly.posCommercial.createReceiptTemplate({ design: form.design, documentType: form.documentType, paper: Number(form.paper), name: form.name || undefined }, token),
    onSuccess: (r) => { setCreating(false); refresh(); navigate(`${BASE}/${r.data.id}`); },
    onError: (e) => toast.error(e?.message ?? "No se pudo crear el diseño"),
  });
  const importFile = useMutation({
    mutationFn: (file) => runly.posCommercial.importReceiptTemplate({ file }, token),
    onSuccess: (r) => { toast.success("Diseño importado como borrador."); refresh(); navigate(`${BASE}/${r.data.id}`); },
    onError: (e) => toast.error(e?.message ?? "No se pudo importar el archivo"),
  });

  async function pickImport(e) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (file.size > 64 * 1024) { toast.error("El archivo es demasiado grande."); return; }
    let parsed;
    try { parsed = JSON.parse(await file.text()); } catch { toast.error("El archivo no es un JSON válido."); return; }
    const check = parseTemplateImport(parsed);
    if (!check.ok) { toast.error(check.errors[0]?.message ?? "El archivo no es una plantilla válida."); return; }
    importFile.mutate(parsed);
  }

  if (!can("pos.receiptDesign.view")) return <ErrorState title="Sin permiso" description="No tienes permiso para ver los diseños de comprobante." />;
  const columns = [
    { accessorKey: "name", header: "Nombre", cell: ({ row }) => <button type="button" className="rounded-md text-left font-medium text-[hsl(var(--primary))] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--ring))]" onClick={() => navigate(`${BASE}/${row.original.id}`)}>{row.original.name}</button> },
    { accessorKey: "documentType", header: "Documento", cell: ({ row }) => DOC_LABELS[row.original.documentType] ?? row.original.documentType },
    { accessorKey: "paper", header: "Papel", cell: ({ row }) => (row.original.paper ? `${row.original.paper} mm` : "-") },
    { accessorKey: "status", header: "Estado", cell: ({ row }) => { const [label, variant] = STATUS[row.original.status] ?? [row.original.status, "outline"]; return <Badge variant={variant}>{label}</Badge>; } },
    { accessorKey: "publishedVersion", header: "Versión publicada", cell: ({ row }) => (row.original.publishedVersion ? `V${row.original.publishedVersion}` : "Sin publicar") },
    { accessorKey: "updatedAt", header: "Modificada", cell: ({ row }) => new Date(row.original.updatedAt).toLocaleString("es-MX", { dateStyle: "medium", timeStyle: "short" }) },
  ];

  return (
    <div className="space-y-6 p-4 md:p-6">
      <PageHeader title="Diseños de comprobante" description="Diseña los tickets de venta, devolución y corte de caja. Al publicar se crea una versión que ya no cambia: cada comprobante se reimprime siempre con la versión con la que se emitió."
        onBack={() => navigate("/app/m/runly.identity/identity/devices")}
        actions={<div className="flex flex-wrap gap-2">
          {can("pos.receiptDesign.import") && <><input ref={fileRef} type="file" accept="application/json,.json" className="hidden" onChange={pickImport} aria-hidden="true" tabIndex={-1} /><Button type="button" variant="outline" onClick={() => fileRef.current?.click()} loading={importFile.isPending}><Upload className="h-4 w-4" aria-hidden="true" />Importar</Button></>}
          {can("pos.receiptDesign.create") && <Button type="button" onClick={() => setCreating(true)}><FilePlus2 className="h-4 w-4" aria-hidden="true" />Nuevo diseño</Button>}
        </div>} />
      <DataTable columns={columns} data={data?.templates ?? []} isLoading={query.isLoading} isError={query.isError} onRetry={query.refetch} getRowId={(t) => t.id}
        emptyTitle="Sin diseños" emptyDescription="Sin diseños propios, las cajas imprimen el formato estándar de Runly. Crea uno desde un diseño base." />
      {data && <AssignmentsPanel data={data} canAssign={can("pos.receiptDesign.assign")} token={token} onChanged={refresh} />}

      <Dialog open={creating} onOpenChange={setCreating}>
        <DialogContent size="lg" className="flex max-h-[90vh] flex-col p-0 md:p-0">
          <DialogHeader icon={FilePlus2} className="px-6 pt-6">
            <DialogTitle>Nuevo diseño de comprobante</DialogTitle>
            <DialogDescription>Parte de un diseño base. Es una copia tuya: las mejoras futuras del diseño base no la modifican.</DialogDescription>
          </DialogHeader>
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-6 py-4">
            <ChoiceCardGroup ariaLabel="Diseño base" columns={2} value={form.design} onChange={(design) => setForm((f) => ({ ...f, design }))}
              options={Object.entries(STARTER_DESIGNS).map(([value, label]) => ({ value, label, description: DESIGN_HINTS[value] }))} />
            <SelectField label="Tipo de documento" value={form.documentType} onChange={(documentType) => setForm((f) => ({ ...f, documentType }))} options={Object.entries(DOC_LABELS).map(([value, label]) => ({ value, label }))} />
            <div className="space-y-1">
              <span className="text-sm font-medium">Papel</span>
              <SegmentedControl ariaLabel="Ancho de papel" value={form.paper} onChange={(paper) => setForm((f) => ({ ...f, paper }))} options={[{ value: "58", label: "58 mm" }, { value: "80", label: "80 mm" }]} />
            </div>
            <TextField label="Nombre" placeholder={`${STARTER_DESIGNS[form.design]} ${form.paper} mm`} value={form.name} maxLength={80} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} />
          </div>
          <DialogFooter className="px-6 pb-6">
            <Button type="button" variant="outline" onClick={() => setCreating(false)}>Cancelar</Button>
            <Button type="submit" onClick={() => create.mutate()} loading={create.isPending}>Crear y editar</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
