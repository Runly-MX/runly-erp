import { useEffect, useState } from "react";
import {
  Button, DateTimeField, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, NumberField, TextareaField,
} from "@runly/ui";
import { LogIn } from "lucide-react";
import { toast } from "sonner";
import { useFinishTrip } from "../../hooks/useFleetLog.js";
import { formatKm, toLocalInput } from "../../lib/fleet-log.js";

// `trip`: { id, plate, driver_name, odometer_km }
export function FinishTripDialog({ trip, onOpenChange }) {
  const finish = useFinishTrip();
  const [form, setForm] = useState({ ended_at: "", end_odometer_km: "", notes: "" });
  const [failure, setFailure] = useState("");
  useEffect(() => {
    if (!trip) return;
    setForm({ ended_at: toLocalInput(), end_odometer_km: "", notes: "" });
    setFailure("");
  }, [trip]);
  const typed = (key) => (event) => setForm((current) => ({ ...current, [key]: event.target.value }));
  const km = form.end_odometer_km === "" || !trip ? null : Number(form.end_odometer_km) - trip.odometer_km;

  async function submit() {
    if (km === null) { setFailure("Escribe el odómetro de llegada."); return; }
    if (!form.ended_at) { setFailure("Indica la fecha y hora de llegada."); return; }
    setFailure("");
    try {
      await finish.mutateAsync({ id: trip.id, data: { ended_at: new Date(form.ended_at).toISOString(), end_odometer_km: Number(form.end_odometer_km), notes: form.notes } });
      toast.success(`${trip.plate} recibido: ${formatKm(km)} recorridos`);
      onOpenChange(false);
    } catch (err) {
      setFailure(err?.message || "No se pudo recibir el vehículo. Revisa tu conexión e inténtalo de nuevo.");
    }
  }

  return (
    <Dialog open={Boolean(trip)} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader icon={LogIn}>
          <DialogTitle>Recibir {trip?.plate}</DialogTitle>
          <DialogDescription>Lo trae {trip?.driver_name}. Salió con {trip ? formatKm(trip.odometer_km) : ""}.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <NumberField
            label="Odómetro de llegada" required suffix="km" allowDecimal={false} min={0} autoFocus value={form.end_odometer_km} onChange={typed("end_odometer_km")}
            hint={km > 0 ? `Recorrió ${formatKm(km)}` : undefined}
          />
          <DateTimeField label="Llegada" required value={form.ended_at} onChange={typed("ended_at")} />
          <TextareaField label="Notas" rows={2} value={form.notes} onChange={typed("notes")} maxLength={2000} placeholder="Golpes, fallas o pendientes" />
          {failure ? <p role="alert" className="text-sm text-red-600 dark:text-red-400">{failure}</p> : null}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancelar</Button>
          <Button onClick={submit} disabled={finish.isPending}>{finish.isPending ? "Guardando..." : "Recibir vehículo"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
