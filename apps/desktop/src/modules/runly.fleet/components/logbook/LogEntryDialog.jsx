import { useEffect, useState } from "react";
import {
  Button, CheckboxField, ComboboxField, CurrencyField, DateTimeField, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
  FileAssetField, NumberField, SwitchField, TextField, TextareaField,
} from "@runly/ui";
import { Fuel, Gauge, KeyRound } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "../../../../auth/AuthProvider";
import { useActiveCompany } from "../../../../company/ActiveCompanyProvider";
import { getApiUrl } from "../../../../lib/runtimeConfig.js";
import { useLogOptions, useSaveLogEntry } from "../../hooks/useFleetLog.js";
import { formatKm, formatMoney, toLocalInput } from "../../lib/fleet-log.js";

const COPY = {
  fuel: { icon: Fuel, title: "Registrar carga", edit: "Corregir carga", description: "Combustible cargado y odómetro al momento de cargar.", save: "Registrar carga", done: "Carga registrada" },
  trip: { icon: KeyRound, title: "Dar salida", edit: "Corregir viaje", description: "Quién se lleva el vehículo y con qué kilometraje sale.", save: "Dar salida", done: "Salida registrada" },
  reading: { icon: Gauge, title: "Anotar odómetro", edit: "Corregir lectura", description: "Una lectura suelta, sin carga ni viaje.", save: "Anotar odómetro", done: "Odómetro anotado" },
  replacement: { icon: Gauge, title: "Anotar odómetro", edit: "Corregir cambio de odómetro", description: "Lo que marcaba el odómetro anterior y dónde empieza el nuevo.", save: "Registrar cambio", done: "Cambio de odómetro registrado" },
};

function initialForm(entry, vehicleId) {
  return {
    vehicle_id: entry?.vehicle_id ?? vehicleId ?? null,
    driver_id: entry?.driver_id ?? null,
    occurred_at: toLocalInput(entry?.occurred_at),
    odometer_km: entry?.odometer_km ?? "",
    replaced: false,
    new_odometer_km: entry?.new_odometer_km ?? 0,
    liters: entry?.liters ?? "",
    total_cost: entry?.total_cost ?? 0,
    full_tank: entry?.full_tank ?? true,
    missed_previous: entry?.missed_previous ?? false,
    station: entry?.station ?? "",
    receipt_file_asset_id: entry?.receipt_file_asset_id ?? null,
    destination: entry?.destination ?? "",
    finished: Boolean(entry?.ended_at),
    ended_at: toLocalInput(entry?.ended_at ?? undefined),
    end_odometer_km: entry?.end_odometer_km ?? "",
    notes: entry?.notes ?? "",
  };
}

const iso = (local) => new Date(local).toISOString();
const isNumber = (value) => value !== "" && value !== null && Number.isFinite(Number(value));

// Creates or corrects one logbook entry. `kind` decides the fields.
export function LogEntryDialog({ open, onOpenChange, kind, entry = null, vehicleId = null }) {
  const { session } = useAuth();
  const { activeCompanyId } = useActiveCompany();
  const options = useLogOptions(open);
  const save = useSaveLogEntry();
  const [form, setForm] = useState(() => initialForm(entry, vehicleId));
  const [errors, setErrors] = useState({});
  const [failure, setFailure] = useState("");
  const isReplacement = kind === "replacement" || (kind === "reading" && !entry && form.replaced);
  const copy = COPY[isReplacement ? "replacement" : kind] ?? COPY.fuel;
  const set = (patch) => setForm((current) => ({ ...current, ...patch }));
  const typed = (key) => (event) => set({ [key]: event.target.value });

  useEffect(() => {
    if (!open) return;
    setForm(initialForm(entry, vehicleId));
    setErrors({});
    setFailure("");
  }, [open, entry, vehicleId]);

  const vehicles = options.data?.vehicles ?? [];
  const vehicle = vehicles.find((v) => v.id === form.vehicle_id) ?? null;
  const holder = vehicle?.open_trip ?? null;

  // A new entry starts from what is known about the vehicle: who has it, its
  // usual driver and, for a departure, where its odometer is.
  useEffect(() => {
    if (!open || entry || !vehicle) return;
    setForm((current) => ({
      ...current,
      driver_id: holder?.driver_id ?? vehicle.driver_id ?? null,
      ...(kind === "trip" ? { odometer_km: vehicle.odometer_km ?? "" } : {}),
    }));
  }, [open, entry, kind, vehicle?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const driverOptions = (options.data?.drivers ?? [])
    .filter((d) => d.status === "active" || d.id === form.driver_id)
    .map((d) => ({ value: d.id, label: d.name }));
  const lastReading = vehicle && vehicle.odometer_km !== null ? `Última lectura: ${formatKm(vehicle.odometer_km)}` : "Aún no tiene lecturas";
  const pricePerLiter = Number(form.total_cost) > 0 && Number(form.liters) > 0 ? form.total_cost / form.liters : null;
  const tripKm = form.finished && isNumber(form.end_odometer_km) && isNumber(form.odometer_km) ? form.end_odometer_km - form.odometer_km : null;
  const alreadyOut = kind === "trip" && !entry && holder && !form.finished;
  const capacity = Number(vehicle?.tank_capacity_liters) || 0;
  // Same 5% tolerance the API uses to mark a load.
  const overTank = kind === "fuel" && capacity > 0 && Number(form.liters) > capacity * 1.05;

  function validate() {
    const next = {};
    if (!form.vehicle_id) next.vehicle_id = "Elige un vehículo.";
    if (!form.occurred_at) next.occurred_at = "Indica la fecha y hora.";
    if (!isNumber(form.odometer_km)) next.odometer_km = "Escribe el odómetro.";
    if (isReplacement && !(isNumber(form.new_odometer_km) && Number(form.new_odometer_km) >= 0)) next.new_odometer_km = "Escribe en cuánto empieza el odómetro nuevo.";
    if (kind === "fuel" && !(Number(form.liters) > 0)) next.liters = "Escribe los litros cargados.";
    if (kind === "trip" && !form.driver_id) next.driver_id = "Elige quién se lo lleva.";
    if (kind === "trip" && form.finished && !isNumber(form.end_odometer_km)) next.end_odometer_km = "Escribe el odómetro de llegada.";
    if (kind === "trip" && form.finished && !form.ended_at) next.ended_at = "Indica la fecha y hora de llegada.";
    setErrors(next);
    return Object.keys(next).length === 0;
  }

  async function submit() {
    setFailure("");
    if (!validate()) return;
    const data = {
      kind: isReplacement ? "replacement" : kind, vehicle_id: form.vehicle_id, occurred_at: iso(form.occurred_at), odometer_km: Number(form.odometer_km), notes: form.notes,
      ...(isReplacement ? { new_odometer_km: Number(form.new_odometer_km) } : {}),
      ...(kind === "fuel" ? {
        driver_id: form.driver_id, liters: Number(form.liters), total_cost: Number(form.total_cost) > 0 ? Number(form.total_cost) : null,
        full_tank: form.full_tank, missed_previous: form.missed_previous, station: form.station, receipt_file_asset_id: form.receipt_file_asset_id,
      } : {}),
      ...(kind === "trip" ? {
        driver_id: form.driver_id, destination: form.destination,
        ended_at: form.finished ? iso(form.ended_at) : null, end_odometer_km: form.finished ? Number(form.end_odometer_km) : null,
      } : {}),
    };
    try {
      const saved = await save.mutateAsync({ id: entry?.id, data });
      toast.success(entry ? "Registro corregido" : copy.done);
      if (saved?.data?.ledger_status === "failed") toast.warning("La carga quedó guardada, pero no pasó a Ledger. Revisa la cuenta en Bitácora, botón Ledger.");
      onOpenChange(false);
    } catch (err) {
      setFailure(err?.message || "No se pudo guardar. Revisa tu conexión e inténtalo de nuevo.");
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="lg" scrollable>
        <DialogHeader icon={copy.icon}>
          <DialogTitle>{entry ? copy.edit : copy.title}</DialogTitle>
          <DialogDescription>{copy.description}</DialogDescription>
        </DialogHeader>
        <div className="-mx-1 grid min-h-0 flex-1 content-start gap-4 overflow-y-auto overscroll-contain p-1 sm:grid-cols-2">
          <ComboboxField
            label="Vehículo" required value={form.vehicle_id} loading={options.isLoading} error={errors.vehicle_id} disabled={Boolean(vehicleId) || (Boolean(entry) && kind === "replacement")}
            options={vehicles.map((v) => ({ value: v.id, label: [v.plate, v.model].filter(Boolean).join(" ") }))}
            onChange={(id) => set({ vehicle_id: id, receipt_file_asset_id: null, ...(form.replaced ? { replaced: false, odometer_km: "" } : {}) })} placeholder="Buscar vehículo..."
            hint={alreadyOut ? `Lo tiene ${holder.driver_name}. Recíbelo antes de darle otra salida.` : undefined}
          />
          {kind === "fuel" || kind === "trip" ? (
            <ComboboxField
              label="Chofer" required={kind === "trip"} clearable={kind === "fuel"} value={form.driver_id} options={driverOptions} loading={options.isLoading}
              onChange={(id) => set({ driver_id: id })} error={errors.driver_id} placeholder="Buscar chofer..."
            />
          ) : null}
          {kind === "reading" && !entry && vehicle && vehicle.odometer_km !== null ? (
            <div className="sm:col-span-2">
              <SwitchField
                id="log-replaced" label="Se cambió el odómetro" checked={form.replaced} description="Actívalo si le pusieron un tablero nuevo."
                onChange={(checked) => set({ replaced: checked, odometer_km: checked ? vehicle.odometer_km : "" })}
              />
            </div>
          ) : null}
          <DateTimeField label={kind === "trip" ? "Salida" : "Fecha y hora"} required value={form.occurred_at} onChange={typed("occurred_at")} error={errors.occurred_at} />
          <NumberField
            label={isReplacement ? "Última lectura del odómetro anterior" : kind === "trip" ? "Odómetro de salida" : "Odómetro"} required suffix="km" allowDecimal={false} min={0} value={form.odometer_km}
            onChange={typed("odometer_km")} error={errors.odometer_km} hint={vehicle ? lastReading : undefined}
          />
          {isReplacement ? (
            <NumberField
              label="El odómetro nuevo empieza en" required suffix="km" allowDecimal={false} min={0} value={form.new_odometer_km}
              onChange={typed("new_odometer_km")} error={errors.new_odometer_km}
            />
          ) : null}

          {kind === "fuel" ? (
            <>
              <div>
                <NumberField label="Litros" required suffix="L" min={0} value={form.liters} onChange={typed("liters")} error={errors.liters} />
                {overTank ? <p role="status" className="mt-1 text-xs text-amber-700 dark:text-amber-400">Al tanque le caben {capacity.toLocaleString("es-MX")} L. Revisa los litros.</p> : null}
              </div>
              <CurrencyField label="Importe" value={form.total_cost} onChange={(value) => set({ total_cost: value })} hint={pricePerLiter ? `${formatMoney(pricePerLiter)} por litro` : undefined} />
              <div className="sm:col-span-2">
                <SwitchField
                  id="log-full-tank" label="Llenó el tanque" checked={form.full_tank} onChange={(checked) => set({ full_tank: checked })}
                  description="El rendimiento se mide entre dos tanques llenos."
                />
              </div>
              <div className="sm:col-span-2">
                <CheckboxField
                  id="log-missed" label="Faltó registrar alguna carga anterior" checked={form.missed_previous} onChange={(checked) => set({ missed_previous: checked })}
                  hint="La medición empieza de nuevo desde esta carga, para no dar un rendimiento falso."
                />
              </div>
              <TextField label="Estación" value={form.station} onChange={typed("station")} maxLength={160} />
              <div className="sm:col-span-2">
                <FileAssetField
                  label="Foto del ticket" accept="image" camera value={form.receipt_file_asset_id} onChange={(id) => set({ receipt_file_asset_id: id })}
                  filesPath={form.vehicle_id ? "/files/upload" : null} signedUrlPath="/files/:id/signed-url" hint={form.vehicle_id ? undefined : "Elige primero el vehículo."}
                  uploadFields={{ moduleKey: "runly.fleet", entityType: "FleetVehicle", entityId: form.vehicle_id }}
                  apiBaseUrl={getApiUrl()} token={session?.access_token} companyId={activeCompanyId}
                />
              </div>
            </>
          ) : null}

          {kind === "trip" ? (
            <>
              <div className="sm:col-span-2">
                <TextField label="Destino o motivo" value={form.destination} onChange={typed("destination")} maxLength={300} />
              </div>
              <div className="sm:col-span-2">
                <SwitchField
                  id="log-finished" label="Ya regresó" checked={form.finished} onChange={(checked) => set({ finished: checked })}
                  description="Actívalo para registrar un viaje que ya terminó."
                />
              </div>
              {form.finished ? (
                <>
                  <DateTimeField label="Llegada" required value={form.ended_at} onChange={typed("ended_at")} error={errors.ended_at} />
                  <NumberField
                    label="Odómetro de llegada" required suffix="km" allowDecimal={false} min={0} value={form.end_odometer_km} onChange={typed("end_odometer_km")}
                    error={errors.end_odometer_km} hint={tripKm > 0 ? `Recorrió ${formatKm(tripKm)}` : undefined}
                  />
                </>
              ) : null}
            </>
          ) : null}

          <div className="sm:col-span-2">
            <TextareaField label="Notas" rows={2} value={form.notes} onChange={typed("notes")} maxLength={2000} />
          </div>
        </div>
        {failure ? <p role="alert" className="mt-3 shrink-0 text-sm text-red-600 dark:text-red-400">{failure}</p> : null}
        <DialogFooter className="mt-4 shrink-0">
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancelar</Button>
          <Button onClick={submit} disabled={save.isPending || Boolean(alreadyOut)}>{save.isPending ? "Guardando..." : entry ? "Guardar cambios" : copy.save}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
