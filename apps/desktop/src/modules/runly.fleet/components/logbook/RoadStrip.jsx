import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger, cn } from "@runly/ui";
import { Fuel, Gauge, TriangleAlert, Wrench } from "lucide-react";
import { dialKm, dialTicks, formatKm, formatLiters, formatMoment, formatMoney, formatYield } from "../../lib/fleet-log.js";

const FOCUS = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--ring))]";
// Kilometres nobody accounted for: bare asphalt with hazard hatching.
const GAP = "repeating-linear-gradient(135deg, rgb(148 163 184 / 0.55) 0 4px, transparent 4px 10px)";

function Mark({ label, lines, children, ...props }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button type="button" aria-label={[label, ...lines].join(", ")} {...props}>{children}</button>
      </TooltipTrigger>
      <TooltipContent>
        <p className="font-semibold">{label}</p>
        {lines.map((line) => <p key={line} className="tabular-nums text-[hsl(var(--muted-foreground))]">{line}</p>)}
      </TooltipContent>
    </Tooltip>
  );
}

// The vehicle's road in a period. The axis is the odometer, not time: trips are
// stretches in their driver's colour, hatching is kilometres without a trip,
// pins are fuel loads (height = litres), wrenches are maintenance reports and
// gauges are odometer replacements. Positions are totals, texts what it showed.
export function RoadStrip({ vehicle, colors, drivers, driverId = null, onOpenEntry, onOpenReport }) {
  const { fromKm, toKm, dials } = vehicle;
  const span = (toKm ?? 0) - (fromKm ?? 0);
  if (span <= 0) {
    return <p className="text-sm text-[hsl(var(--muted-foreground))]">Hace falta una segunda lectura para dibujar el recorrido.</p>;
  }
  const at = (km) => `${Math.min(100, Math.max(0, ((km - fromKm) / span) * 100))}%`;
  const nameOf = (id) => drivers.find((d) => d.driverId === id)?.name ?? "Chofer";
  const stretchOf = new Map(vehicle.stretches.map((s) => [s.entryId, s]));
  const fuel = vehicle.fuel.filter((f) => f.km >= fromKm);
  const maxLiters = Math.max(1, ...fuel.map((f) => f.liters));
  const dim = (id) => driverId && id !== driverId;

  return (
    <TooltipProvider delayDuration={120}>
      <div className="relative mx-3 min-w-0">
        <div className="relative h-16" role="group" aria-label="Cargas de combustible">
          {fuel.map((f) => {
            const stretch = stretchOf.get(f.entryId);
            const lines = [
              `${formatLiters(f.liters)}${f.cost === null ? "" : ` por ${formatMoney(f.cost)}`}`,
              `En el km ${formatKm(f.odometerKm)}`,
              ...(stretch ? [`Rindió ${formatYield(stretch.kmPerLiter)}${stretch.high ? `, lo normal es ${formatYield(stretch.usualKmPerLiter)}` : ""}`] : []),
              ...(f.overTank ? ["Más litros de los que caben en el tanque"] : []),
            ];
            const warn = stretch?.high || f.overTank;
            const Icon = warn ? TriangleAlert : Fuel;
            return (
              <Mark
                key={f.entryId} label={`Carga, ${formatMoment(f.occurredAt)}`} lines={lines} onClick={() => onOpenEntry?.(f.entryId)}
                className={cn("absolute bottom-0 flex w-6 -translate-x-1/2 flex-col items-center rounded-full", FOCUS, dim(f.driverId) && "opacity-25")}
                style={{ left: at(f.km), height: `${40 + (f.liters / maxLiters) * 60}%` }}
              >
                <span className={cn(
                  "flex h-6 w-6 shrink-0 items-center justify-center rounded-full ring-2 ring-[hsl(var(--card))]",
                  warn ? "bg-amber-500 text-slate-950" : "bg-[hsl(var(--foreground))] text-[hsl(var(--background))]",
                )}
                >
                  <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                </span>
                <span className={cn("w-0.5 flex-1", warn ? "bg-amber-500" : "bg-[hsl(var(--foreground))]/45")} />
              </Mark>
            );
          })}
        </div>

        <div className="relative h-7 overflow-hidden rounded-md bg-slate-700 dark:bg-slate-800" role="group" aria-label="Recorrido por chofer">
          {vehicle.pieces.map((piece) => {
            const box = { left: at(piece.fromKm), width: `calc(${(piece.km / span) * 100}% - 2px)`, minWidth: 3 };
            const range = `Del ${formatKm(dialKm(dials, piece.fromKm))} al ${formatKm(dialKm(dials, piece.toKm, { closing: true }))}`;
            if (piece.type === "gap") {
              return (
                <Mark
                  key={`gap-${piece.fromKm}`} label="Sin viaje registrado" lines={[formatKm(piece.km), range]}
                  className={cn("absolute inset-y-0 cursor-default", FOCUS, driverId && "opacity-40")} style={{ ...box, backgroundImage: GAP }}
                />
              );
            }
            return (
              <Mark
                key={piece.entryId} label={nameOf(piece.driverId)} lines={[formatKm(piece.km), range, ...(piece.open ? ["En uso ahora"] : [])]}
                onClick={() => onOpenEntry?.(piece.entryId)}
                className={cn("absolute inset-y-0 rounded-[4px] transition-[filter] hover:brightness-110", FOCUS, dim(piece.driverId) && "opacity-25")}
                style={{ ...box, backgroundColor: colors.get(piece.driverId) }}
              />
            );
          })}
          <span
            aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-1/2 h-0.5 -translate-y-1/2 opacity-70"
            style={{ backgroundImage: "linear-gradient(90deg, white 55%, transparent 55%)", backgroundSize: "18px 100%" }}
          />
        </div>

        <div className="relative h-9">
          {dialTicks(dials, fromKm, toKm).map(({ km, label }) => (
            <span key={km} aria-hidden="true" className="absolute top-0 -translate-x-1/2 text-[11px] tabular-nums text-[hsl(var(--muted-foreground))]" style={{ left: at(km) }}>
              <span className="mx-auto mb-0.5 block h-1.5 w-px bg-[hsl(var(--border))]" />
              {label.toLocaleString("es-MX")}
            </span>
          ))}
          {vehicle.services.filter((s) => s.totalKm >= fromKm && s.totalKm <= toKm).map((s) => (
            <Mark
              key={s.id} label={s.title ?? "Mantenimiento"} lines={[formatKm(s.odometer_km), s.day.split("-").reverse().join("/")]} onClick={() => onOpenReport?.(s.id)}
              className={cn("absolute -top-2.5 flex h-5 w-5 -translate-x-1/2 items-center justify-center rounded-[4px] bg-[hsl(var(--card))] text-[hsl(var(--foreground))] shadow-sm ring-1 ring-[hsl(var(--border))]", FOCUS)}
              style={{ left: at(s.totalKm) }}
            >
              <Wrench className="h-3 w-3" aria-hidden="true" />
            </Mark>
          ))}
          {vehicle.replacements.filter((r) => r.km >= fromKm && r.km <= toKm).map((r) => (
            <Mark
              key={r.entryId} label="Cambio de odómetro" lines={[`De ${formatKm(r.oldKm)} a ${formatKm(r.newKm)}`, formatMoment(r.occurredAt)]} onClick={() => onOpenEntry?.(r.entryId)}
              className={cn("absolute -top-2.5 flex h-5 w-5 -translate-x-1/2 items-center justify-center rounded-[4px] bg-[hsl(var(--card))] text-[hsl(var(--foreground))] shadow-sm ring-1 ring-[hsl(var(--border))]", FOCUS)}
              style={{ left: at(r.km) }}
            >
              <Gauge className="h-3 w-3" aria-hidden="true" />
            </Mark>
          ))}
        </div>
      </div>
    </TooltipProvider>
  );
}
