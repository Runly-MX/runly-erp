import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Button, DataTable, SectionCard, SelectField, StatusPill, TextField } from "@runly/ui";
import { Building2 } from "lucide-react";
import { toast } from "sonner";
import { runly } from "../../../../lib/runly.js";

const MODE = { inherit: "Hereda lo compartido", custom: "Configuración propia", disabled: "IA desactivada" };
const KEYS = { openrouter: "OpenRouter", vercel: "Vercel", groq: "Groq" };

// Instance view of each company: mode, quota of the shared budget, whether it brings its own keys. Never their keys,
// fingerprints or settings. Hidden on an instance with a single company.
export function AiInstanceCompanies({ token }) {
  const list = useQuery({ queryKey: ["ai-admin-companies"], queryFn: () => runly.aiAdmin.companies(token), enabled: Boolean(token) });
  const [edit, setEdit] = useState(null); // { id, mode, quotaUsd }
  const save = useMutation({
    mutationFn: (p) => runly.aiAdmin.setCompanyPolicy(p.id, { mode: p.mode, quotaUsd: p.quotaUsd === "" ? null : p.quotaUsd,revision:p.revision }, token),
    onSuccess: () => { toast.success("Política de la empresa guardada."); setEdit(null); list.refetch(); },
    onError: (e) => toast.error(e.message),
  });
  const rows = list.data ?? [];
  if (rows.length < 2) return null;
  const columns = [
    { accessorKey: "name", header: "Empresa" },
    { id: "mode", header: "Modo", cell: ({ row }) => <StatusPill tone={row.original.source === "disabled" ? "neutral" : "success"} size="sm">{MODE[row.original.mode] ?? row.original.mode}</StatusPill> },
    { id: "keys", header: "Claves propias", cell: ({ row }) => (row.original.ownKeys.length ? row.original.ownKeys.map((k) => KEYS[k] ?? k).join(", ") : "—") },
    { id: "quota", header: "Cuota mensual (USD)", cell: ({ row }) => (row.original.quotaUsd ?? "Sin cuota") },
    { id: "act", header: "", cell: ({ row }) => <Button type="button" size="sm" variant="outline" onClick={() => setEdit({ id: row.original.id, revision:row.original.revision, name: row.original.name, mode: row.original.mode === "custom" ? "custom" : row.original.mode, quotaUsd: row.original.quotaUsd ?? "" })}>Editar</Button> },
  ];
  return (
    <SectionCard title="Empresas" icon={Building2} description="Autoriza o desactiva la IA por empresa y asigna una cuota mensual del presupuesto compartido. Las empresas con claves propias llevan su propio presupuesto.">
      <div className="space-y-4">
        <DataTable columns={columns} data={rows} getRowId={(r) => r.id} mobileCards emptyTitle="Sin empresas" />
        {edit && (
          <div className="grid gap-3 rounded-md border border-[hsl(var(--border))] p-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
            <SelectField label={`Modo de ${edit.name}`} value={edit.mode} onValueChange={(v) => setEdit({ ...edit, mode: v })}
              options={[{ value: "inherit", label: "Hereda la configuración compartida" }, { value: "disabled", label: "IA desactivada" }, ...(rows.find((r) => r.id === edit.id)?.ownKeys.length || rows.find((r) => r.id === edit.id)?.mode === "custom" ? [{ value: "custom", label: "Configuración propia" }] : [])]} />
            <TextField id="ai-company-quota" label="Cuota mensual (USD)" inputMode="decimal" value={edit.quotaUsd} onChange={(e) => setEdit({ ...edit, quotaUsd: e.target.value.trim() })} placeholder="Sin cuota" />
            <div className="flex gap-2">
              <Button type="button" variant="outline" onClick={() => setEdit(null)}>Cancelar</Button>
              <Button type="button" onClick={() => save.mutate(edit)} disabled={save.isPending}>{save.isPending ? "Guardando..." : "Guardar"}</Button>
            </div>
          </div>
        )}
      </div>
    </SectionCard>
  );
}
