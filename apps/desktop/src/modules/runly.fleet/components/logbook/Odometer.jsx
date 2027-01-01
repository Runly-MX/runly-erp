import { cn } from "@runly/ui";
import { formatKm } from "../../lib/fleet-log.js";

const DIGITS = Array.from({ length: 10 }, (_, n) => n);

// Drum odometer. Each digit is a strip that rolls to its place, so a new reading
// turns the drums the way the real instrument does.
export function Odometer({ value, className }) {
  if (value === null || value === undefined) {
    return <p className={cn("text-sm text-[hsl(var(--muted-foreground))]", className)}>Sin lecturas todavía</p>;
  }
  const digits = String(value).padStart(6, "0").split("").map(Number);
  const firstReal = digits.findIndex((n) => n !== 0);
  return (
    <div role="img" aria-label={`Odómetro: ${formatKm(value)}`} className={cn("inline-flex items-end gap-2", className)}>
      <span aria-hidden="true" className="inline-flex gap-px overflow-hidden rounded-md bg-slate-950 p-1 shadow-inner ring-1 ring-black/20 dark:ring-white/15">
        {digits.map((digit, i) => (
          // Position from the right, so the units drum is still the units drum when a digit is added.
          <span key={digits.length - i} className="relative h-[1.5em] w-[0.95em] overflow-hidden rounded-[3px] bg-slate-800 text-3xl font-semibold leading-[1.5em] tabular-nums text-white sm:text-4xl sm:leading-[1.5em]">
            <span
              className={cn(
                "absolute inset-x-0 top-0 text-center transition-transform duration-700 ease-[cubic-bezier(0.23,1,0.32,1)] motion-reduce:transition-none",
                (firstReal === -1 ? i < digits.length - 1 : i < firstReal) && "opacity-35",
              )}
              style={{ transform: `translateY(-${digit * 10}%)` }}
            >
              {DIGITS.map((n) => <span key={n} className="block h-[1.5em]">{n}</span>)}
            </span>
            <span className="absolute inset-0 bg-linear-to-b from-black/55 via-transparent to-black/55" />
          </span>
        ))}
      </span>
      <span aria-hidden="true" className="pb-2 text-sm text-[hsl(var(--muted-foreground))]">km</span>
    </div>
  );
}
