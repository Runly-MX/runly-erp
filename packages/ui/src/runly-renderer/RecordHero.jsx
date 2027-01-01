// Record page hero: photos beside identity, key facts and alerts. Presentational.
import { AlertTriangle, Copy, Info } from "lucide-react";
import { Button } from "../components/Button.jsx";
import { CopyOnDoubleClick } from "../components/CopyOnDoubleClick.jsx";
import { FilterByValueButton } from "../components/FilterByValueButton.jsx";
import { useCopyValue } from "../hooks/useCopyValue.js";
import { cn } from "../lib/utils.js";
import { ColorValue } from "./ColorValue.jsx";

const COLUMNS = {
  gallery: "@3xl:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]",
  square: "@3xl:grid-cols-[auto_minmax(0,1fr)]",
  empty: "@3xl:grid-cols-[200px_minmax(0,1fr)]",
};

const ALERT_TONES = {
  bad: "bg-red-500/12 text-red-800 dark:text-red-300",
  warn: "bg-amber-500/12 text-amber-900 dark:text-amber-300",
  info: "bg-sky-500/12 text-sky-800 dark:text-sky-300",
};

function Fact({ fact, data, renderValue, copyOnDoubleClick, filterBy, onFilterByValue }) {
  const copy = useCopyValue();
  let value;
  if (fact.empty) {
    value = <span className="font-normal text-[hsl(var(--muted-foreground))]">{fact.emptyLabel}</span>;
  } else {
    if (fact.type === "color") value = <ColorValue value={fact.rawValue} />;
    else if (fact.preformatted) value = String(fact.text);
    else value = renderValue({ type: fact.type, options: fact.options }, fact.rawValue, data);
    if (fact.href) {
      value = <a href={fact.href} className="text-(--brand-primary) hover:underline focus-visible:underline">{value}</a>;
    } else if (copyOnDoubleClick || fact.copyable) {
      value = <CopyOnDoubleClick text={fact.copyable ? String(fact.rawValue) : undefined}>{value}</CopyOnDoubleClick>;
    }
  }
  const filterValue = filterBy ? data?.[filterBy.valueField ?? fact.key] : null;
  const canFilter = onFilterByValue && !fact.empty && filterValue !== undefined && filterValue !== null && filterValue !== "";
  const shownText = String(fact.text ?? fact.rawValue ?? "");
  return (
    <div className="min-w-0">
      <dt className="text-xs text-[hsl(var(--muted-foreground))]">{fact.label}</dt>
      <dd className="flex min-w-0 items-center gap-1 text-sm font-semibold tabular-nums text-[hsl(var(--foreground))] [overflow-wrap:anywhere]">
        {value}
        {fact.copyable && !fact.empty ? (
          <button
            type="button"
            onClick={() => void copy(String(fact.rawValue))}
            className="shrink-0 rounded-sm p-0.5 text-[hsl(var(--muted-foreground))] transition-colors duration-150 hover:bg-[hsl(var(--muted))] hover:text-[hsl(var(--foreground))] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--ring))] motion-reduce:transition-none"
            aria-label={`Copiar ${fact.label}`}
            title="Copiar"
          >
            <Copy className="h-3 w-3" />
          </button>
        ) : null}
        {canFilter ? (
          <FilterByValueButton
            label={fact.label}
            value={shownText}
            onClick={(event) =>
              onFilterByValue(
                { param: filterBy.param, value: String(filterValue), label: fact.label, displayValue: shownText, field: fact.key },
                event,
              )
            }
          />
        ) : null}
      </dd>
    </div>
  );
}

function AlertRow({ alert, onFill }) {
  const Icon = alert.tone === "info" ? Info : AlertTriangle;
  const action = alert.action?.edit && !onFill ? null : alert.action;
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2">
      <span className={cn("inline-flex items-center gap-1 rounded-sm px-1.5 py-0.5 text-xs font-medium", ALERT_TONES[alert.tone] ?? ALERT_TONES.warn)}>
        <Icon className="h-3 w-3 shrink-0" aria-hidden="true" />
        {alert.label}
      </span>
      {alert.detail ? <span className="min-w-0 text-sm text-[hsl(var(--muted-foreground))]">{alert.detail}</span> : null}
      {action ? (
        action.href ? (
          <Button asChild variant="outline" size="sm" className="ml-auto rounded-sm">
            <a href={action.href}>{action.label}</a>
          </Button>
        ) : (
          <Button type="button" variant="outline" size="sm" className="ml-auto rounded-sm" onClick={() => onFill()}>
            {action.label}
          </Button>
        )
      ) : null}
    </li>
  );
}

export function RecordHero({
  layout,
  media,
  title,
  status = null,
  subtitle = "",
  actions = null,
  facts = [],
  alerts = [],
  data,
  renderValue,
  copyOnDoubleClick = false,
  onFill = null,
  // { [fieldName]: filterBy } from the sections, so a fact keeps its filter button.
  filters = null,
  onFilterByValue = null,
}) {
  const wrap = (node) => (copyOnDoubleClick && node ? <CopyOnDoubleClick>{node}</CopyOnDoubleClick> : node);
  return (
    <section className="@container rounded-md border border-[hsl(var(--border))] bg-[hsl(var(--card))] p-3">
      <div className={cn("grid grid-cols-1 gap-5", COLUMNS[layout])}>
        {media}
        <div className="flex min-w-0 flex-col gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <h1 className="min-w-0 text-2xl font-bold tracking-tight text-[hsl(var(--foreground))] [overflow-wrap:anywhere]">{wrap(title)}</h1>
              {status}
            </div>
            {subtitle ? <p className="text-sm text-[hsl(var(--muted-foreground))]">{wrap(subtitle)}</p> : null}
            {actions ? <div className="flex flex-wrap items-center justify-end gap-2">{actions}</div> : null}
          </div>
          {facts.length ? (
            <dl className="grid grid-cols-[repeat(auto-fit,minmax(150px,1fr))] gap-x-4 gap-y-3">
              {facts.map((fact) => (
                <Fact key={fact.key} fact={fact} data={data} renderValue={renderValue} copyOnDoubleClick={copyOnDoubleClick} filterBy={filters?.[fact.key]} onFilterByValue={onFilterByValue} />
              ))}
            </dl>
          ) : null}
          {alerts.length ? (
            <ul className={cn("divide-y divide-[hsl(var(--border))] rounded-md border border-[hsl(var(--border))]", facts.length > 0 && "mt-auto")}>
              {alerts.map((alert) => <AlertRow key={alert.label} alert={alert} onFill={onFill} />)}
            </ul>
          ) : null}
        </div>
      </div>
    </section>
  );
}
