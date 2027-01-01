import { useState } from "react";
import { toLocalIso } from "@runly/core";
import { useLogOptions } from "../../hooks/useFleetLog.js";
import { useLogActions } from "./LogActions.jsx";
import { LogbookPanel } from "./LogbookPanel.jsx";
import { Odometer } from "./Odometer.jsx";

const DAYS = 90;

export default function VehicleLog({ vehicleId }) {
  const options = useLogOptions();
  const { actions, dialog, edit } = useLogActions({ vehicleId });
  const [initialRange] = useState(() => ({ from: toLocalIso(new Date(Date.now() - DAYS * 86_400_000)), to: toLocalIso() }));
  const vehicle = options.data?.vehicles.find((v) => v.id === vehicleId);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <Odometer value={options.isLoading ? 0 : vehicle?.odometer_km} />
          {vehicle?.odometer_day ? <p className="mt-1.5 text-sm text-[hsl(var(--muted-foreground))]">Última lectura: {vehicle.odometer_day.split("-").reverse().join("/")}</p> : null}
        </div>
        {actions}
      </div>
      <LogbookPanel vehicleId={vehicleId} initialRange={initialRange} onEdit={edit} />
      {dialog}
    </div>
  );
}
