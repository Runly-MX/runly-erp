import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { toLocalIso } from "@runly/core";
import {
  Button, ComboboxField, DatePickerField, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, SwitchField,
} from "@runly/ui";
import { BookOpen } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "../../../../auth/AuthProvider";
import { useActiveCompany } from "../../../../company/ActiveCompanyProvider";
import { runly } from "../../../../lib/runly";
import { useSaveLedgerLink, useSyncLedgerLink } from "../../hooks/useFleetLog.js";
import { formatMoney } from "../../lib/fleet-log.js";

const initialForm = (config) => ({
  on: Boolean(config),
  accountId: config?.accountId ?? null,
  categoryId: config?.categoryId ?? null,
  since: config?.since ?? toLocalIso(new Date()),
});

const loads = (n) => `${n} ${n === 1 ? "carga" : "cargas"}`;

// Where the company's fuel loads are written in runly.ledger.
export function LedgerLinkDialog({ open, onOpenChange, link }) {
  const token = useAuth().session?.access_token;
  const { activeCompanyId } = useActiveCompany();
  const save = useSaveLedgerLink();
  const sync = useSyncLedgerLink();
  const [form, setForm] = useState(() => initialForm(link.config));
  const [errors, setErrors] = useState({});
  const [failure, setFailure] = useState("");
  const set = (patch) => setForm((current) => ({ ...current, ...patch }));
  const categories = useQuery({
    queryKey: ["ledger", "categories", activeCompanyId],
    queryFn: () => runly.ledger.listCategories(token),
    enabled: open && Boolean(token),
  });

  // Only on opening, so a background refetch does not overwrite what is being typed.
  useEffect(() => {
    if (!open) return;
    setForm(initialForm(link.config));
    setErrors({});
    setFailure("");
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const accounts = link.accounts.map((a) => ({ value: a.id, label: `${a.name} (${a.currency})` }));
  // The configured account may belong to someone else: show its name anyway.
  if (link.config && !link.accounts.some((a) => a.id === link.config.accountId)) {
    accounts.push({ value: link.config.accountId, label: link.config.accountName ?? "Cuenta no disponible" });
  }

  async function submit() {
    setFailure("");
    const next = {};
    if (form.on && !form.accountId) next.accountId = "Elige una cuenta.";
    if (form.on && !form.since) next.since = "Indica desde qué fecha.";
    setErrors(next);
    if (Object.keys(next).length) return;
    try {
      await save.mutateAsync({
        accountId: form.on ? form.accountId : null,
        categoryId: form.on ? form.categoryId : null,
        since: form.since || toLocalIso(new Date()),
      });
      toast.success(form.on ? "Las cargas se registrarán en Ledger" : "Las cargas ya no se registran en Ledger");
      onOpenChange(false);
    } catch (err) {
      setFailure(err?.message || "No se pudo guardar. Revisa tu conexión e inténtalo de nuevo.");
    }
  }

  async function sendPending() {
    try {
      const { posted, failed } = await sync.mutateAsync();
      if (failed) toast.error(`Pasaron ${loads(posted)} y no se pudieron pasar ${failed}.`);
      else toast.success(`${loads(posted)} en Ledger.`);
    } catch (err) {
      toast.error(err?.message || "No se pudieron pasar las cargas.");
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="lg" scrollable>
        <DialogHeader icon={BookOpen}>
          <DialogTitle>Gasto de combustible en Ledger</DialogTitle>
          <DialogDescription>Cada carga con importe crea su retiro en la cuenta que elijas.</DialogDescription>
        </DialogHeader>
        <div className="-mx-1 min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain p-1">
          <SwitchField id="fuel-ledger-on" label="Registrar las cargas en Ledger" checked={form.on} onChange={(on) => set({ on })} />
          {form.on && !accounts.length ? (
            <p className="text-sm text-[hsl(var(--muted-foreground))]">No tienes ninguna cuenta de Ledger en la que puedas registrar movimientos.</p>
          ) : null}
          {form.on && accounts.length ? (
            <>
              <ComboboxField label="Cuenta" required value={form.accountId} options={accounts} onChange={(id) => set({ accountId: id || null })} error={errors.accountId} placeholder="Buscar cuenta..." />
              <ComboboxField
                label="Categoría" clearable value={form.categoryId} loading={categories.isLoading} placeholder="Sin categoría"
                options={(categories.data?.data ?? []).map((c) => ({ value: c.id, label: c.name }))} onChange={(id) => set({ categoryId: id || null })}
              />
              <DatePickerField label="Desde" required value={form.since} onChange={(since) => set({ since })} error={errors.since} hint="Las cargas con esta fecha o posterior pasan a Ledger." />
            </>
          ) : null}
          {link.config && link.pending?.count > 0 ? (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm text-[hsl(var(--muted-foreground))]">{loads(link.pending.count)} sin pasar, {formatMoney(link.pending.total)}</p>
              <Button variant="outline" size="sm" onClick={sendPending} disabled={sync.isPending}>{sync.isPending ? "Pasando..." : "Pasar pendientes"}</Button>
            </div>
          ) : null}
        </div>
        {failure ? <p role="alert" className="mt-3 shrink-0 text-sm text-red-600 dark:text-red-400">{failure}</p> : null}
        <DialogFooter className="mt-4 shrink-0">
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancelar</Button>
          <Button onClick={submit} disabled={save.isPending}>{save.isPending ? "Guardando..." : "Guardar"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
