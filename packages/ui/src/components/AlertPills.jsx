import { AlertTriangle, Info } from "lucide-react";
import { cn } from "../lib/utils.js";

const TONES = {
  bad: "bg-red-500/12 text-red-800 dark:text-red-300",
  warn: "bg-amber-500/12 text-amber-900 dark:text-amber-300",
  info: "bg-sky-500/12 text-sky-800 dark:text-sky-300",
};

// Problems that need action: the first `max` with icon + text, then "+N".
export function AlertPills({ alerts, max = 1, className }) {
  if (!alerts?.length) return null;
  const rest = alerts.slice(max).map((alert) => alert.label).join(", ");
  return (
    <div className={cn("flex min-w-0 flex-wrap items-center gap-1", className)}>
      {alerts.slice(0, max).map((alert) => {
        const Icon = alert.tone === "info" ? Info : AlertTriangle;
        return (
          <span
            key={alert.label}
            title={alert.label}
            className={cn("inline-flex max-w-full items-center gap-1 rounded-sm px-1.5 py-0.5 text-xs font-medium", TONES[alert.tone] ?? TONES.warn)}
          >
            <Icon className="h-3 w-3 shrink-0" aria-hidden="true" />
            <span className="truncate">{alert.label}</span>
          </span>
        );
      })}
      {rest ? (
        <span role="img" title={rest} aria-label={`Además: ${rest}`} className="rounded-sm bg-[hsl(var(--muted))] px-1.5 py-0.5 text-xs font-medium text-[hsl(var(--muted-foreground))]">
          +{alerts.length - max}
        </span>
      ) : null}
    </div>
  );
}
