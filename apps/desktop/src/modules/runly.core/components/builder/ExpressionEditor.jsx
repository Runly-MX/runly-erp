// Module Builder — expression text box shared by formulas and validation rules: a plain
// text area (technical users type), plus pickers that insert fields, functions and operators
// at the caret (everyone else clicks), and a live status line from the same engine the server
// publishes with. Nothing here evaluates user text except through @runly/module-engine.
import { useRef } from "react";
import { Button, Popover, PopoverContent, PopoverTrigger, TextareaField } from "@runly/ui";
import { CheckCircle2, AlertTriangle, Braces, Sigma } from "lucide-react";
import { FIELD_TYPE_LABELS } from "../../lib/builderHelpers";
import { FUNCTION_GROUPS, OPERATORS, RESULT_TYPE_LABELS } from "../../lib/formulaHelpers";

export function ExpressionStatus({ check, expectLabel }) {
  if (check.empty) return <p className="text-xs text-[hsl(var(--muted-foreground))]">Escribe la expresión o elige campos y funciones de los botones.</p>;
  if (!check.ok) {
    return (
      <p role="alert" className="flex items-start gap-1.5 text-xs text-red-600 dark:text-red-400">
        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        <span>{check.error.message}{typeof check.error.position === "number" ? ` (posición ${check.error.position + 1})` : ""}</span>
      </p>
    );
  }
  return (
    <p className="flex items-start gap-1.5 text-xs text-emerald-700 dark:text-emerald-400">
      <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
      <span>
        Válida{check.type && check.type !== "any" ? ` · devuelve ${expectLabel ?? RESULT_TYPE_LABELS[check.type] ?? check.type}` : ""}
        {check.dependencies.length ? ` · usa ${check.dependencies.join(", ")}` : ""}
      </span>
    </p>
  );
}

export function ExpressionEditor({ label = "Fórmula", value, onChange, fields, check, readOnly, placeholder, hint, expectLabel, rows = 3 }) {
  const ref = useRef(null);

  function insert(text, caret = text.length) {
    const el = ref.current;
    const start = el?.selectionStart ?? value.length;
    const end = el?.selectionEnd ?? value.length;
    const needsSpace = (token) => /^[A-Za-z_(]/.test(token) && start > 0 && /[A-Za-z0-9_)]/.test(value[start - 1]);
    const piece = needsSpace(text) ? ` ${text}` : text;
    const offset = piece.length - text.length;
    onChange(value.slice(0, start) + piece + value.slice(end));
    requestAnimationFrame(() => {
      if (!ref.current) return;
      ref.current.focus();
      const pos = start + offset + caret;
      ref.current.setSelectionRange(pos, pos);
    });
  }

  return (
    <div className="space-y-2">
      <TextareaField
        ref={ref}
        label={label}
        rows={rows}
        spellCheck={false}
        value={value}
        disabled={readOnly}
        placeholder={placeholder}
        hint={hint}
        className="font-mono text-sm"
        onChange={(event) => onChange(event.target.value)}
      />
      {!readOnly && (
        <div className="flex flex-wrap items-center gap-1.5">
          <Popover>
            <PopoverTrigger asChild>
              <Button type="button" size="sm" variant="outline"><Braces className="h-3.5 w-3.5" />Campos</Button>
            </PopoverTrigger>
            <PopoverContent align="start" className="max-h-72 w-72 overflow-y-auto p-1">
              {fields.length ? fields.map((field) => (
                <button key={field.key} type="button" className="flex w-full items-center justify-between gap-3 rounded-md px-2 py-1.5 text-left text-sm hover:bg-[hsl(var(--muted))]" onClick={() => insert(field.key)}>
                  <span className="min-w-0 truncate">{field.label}</span>
                  <span className="shrink-0 font-mono text-xs text-[hsl(var(--muted-foreground))]">{field.key} · {FIELD_TYPE_LABELS[field.type] ?? field.type}</span>
                </button>
              )) : <p className="px-2 py-1.5 text-xs text-[hsl(var(--muted-foreground))]">Esta entidad no tiene otros campos utilizables todavía.</p>}
            </PopoverContent>
          </Popover>
          <Popover>
            <PopoverTrigger asChild>
              <Button type="button" size="sm" variant="outline"><Sigma className="h-3.5 w-3.5" />Funciones</Button>
            </PopoverTrigger>
            <PopoverContent align="start" className="max-h-80 w-80 overflow-y-auto p-1">
              {FUNCTION_GROUPS.map((group) => (
                <div key={group.label} className="py-1">
                  <p className="px-2 pb-1 text-xs font-semibold text-[hsl(var(--muted-foreground))]">{group.label}</p>
                  {group.items.map((item) => (
                    <button key={item.name} type="button" className="block w-full rounded-md px-2 py-1.5 text-left hover:bg-[hsl(var(--muted))]" onClick={() => insert(item.insert, item.caret)}>
                      <span className="block font-mono text-xs">{item.text}</span>
                      <span className="block text-xs text-[hsl(var(--muted-foreground))]">{item.help}</span>
                    </button>
                  ))}
                </div>
              ))}
            </PopoverContent>
          </Popover>
          <div className="flex flex-wrap gap-1" role="group" aria-label="Operadores">
            {OPERATORS.map((operator) => (
              <Button key={operator} type="button" size="sm" variant="ghost" className="h-8 min-w-8 px-2 font-mono" onClick={() => insert(` ${operator} `)}>{operator}</Button>
            ))}
          </div>
        </div>
      )}
      <ExpressionStatus check={check} expectLabel={expectLabel} />
    </div>
  );
}
