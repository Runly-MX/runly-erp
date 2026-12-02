// Declarative module actions on a generated screen: loads what the caller may run, exposes row menu
// items, selection (bulk) actions and detail actions, runs presentation steps in the browser and
// business actions through POST <entity>/actions/<key> (server authoritative, idempotent per dialog).
import { useCallback, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import * as Lucide from "lucide-react";
import { buildApiHeaders } from "@runly/ui";
import { renderTemplate, actionContext, actionFieldTypes, uuidv7 } from "@runly/module-engine/browser";
import { createActionEvaluator, actionsFor } from "./entityActionsRuntime.js";
import { ActionResultDialog, ActionRunDialog } from "./EntityActionDialogs.jsx";

const iconOf = (name) => (name && Lucide[name]) || null;
const join = (base, path) => `${String(base).replace(/\/$/, "")}${path}`;

function rowLabel(row) {
  if (!row) return "Registro";
  for (const key of ["name", "title", "folio", "titulo", "nombre", "codigo", "label"]) if (typeof row[key] === "string" && row[key]) return row[key];
  return Object.values(row).find((v) => typeof v === "string" && v && !/^[0-9a-f-]{36}$/i.test(v) && v.length < 60) ?? "Registro";
}

export function useEntityActions({ enabled, apiBaseUrl, apiPath, token, companyId, user, crudRef, navigate, onChanged }) {
  const [dialog, setDialog] = useState(null);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState(null);
  const [rowsById, setRowsById] = useState(new Map());

  const query = useQuery({
    queryKey: ["entity-actions", apiPath, companyId, token ? "t" : "x"],
    enabled: Boolean(enabled && apiPath && token),
    staleTime: 60_000,
    queryFn: async () => {
      const response = await fetch(join(apiBaseUrl, `${apiPath}/actions`), { headers: buildApiHeaders(token, companyId) });
      if (!response.ok) return { actions: [], fields: [] };
      return (await response.json()).data;
    },
  });
  const descriptor = query.data ?? null;
  const today = useMemo(() => new Date().toLocaleDateString("en-CA"), []);
  const evaluator = useMemo(() => createActionEvaluator({ descriptor, user, companyId, today }), [descriptor, user, companyId, today]);

  const remember = (rows) => setRowsById((current) => { const next = new Map(current); for (const row of rows) if (row?.id) next.set(row.id, row); return next; });

  const present = useCallback((action, row) => {
    const types = actionFieldTypes(descriptor?.fields ?? [], action.params);
    const context = actionContext({ record: row ?? {}, user, companyId, today });
    for (const step of action.steps ?? []) {
      if (step.op === "openForm") step.mode === "create" ? crudRef.current?.openCreate() : crudRef.current?.openEdit(row?.id);
      else if (step.op === "openRecord") {
        // A relation opens the related record in its own page; without a value there is nothing to open.
        if (step.field) { const target = row?.[step.field]; if (target && step.path) navigate?.(`${step.path}/${encodeURIComponent(String(target))}`); else toast.info("Este registro no tiene un registro relacionado."); }
        else crudRef.current?.openDetail(row?.id);
      }
      else if (step.op === "openView" || step.op === "navigate") navigate?.(step.path);
      else if (step.op === "message") toast[step.tone === "error" ? "error" : step.tone === "warning" ? "warning" : step.tone === "info" ? "message" : "success"](renderTemplate(step.text, context, types));
      else if (step.op === "refresh") onChanged?.();
    }
  }, [descriptor, user, companyId, today, crudRef, navigate, onChanged]);

  const execute = useCallback(async (action, rows, params, idempotencyKey) => {
    setRunning(true);
    try {
      const response = await fetch(join(apiBaseUrl, `${apiPath}/actions/${action.key}`), {
        method: "POST", headers: { ...buildApiHeaders(token, companyId), "Content-Type": "application/json" },
        body: JSON.stringify({ ids: rows.map((row) => row.id), params, idempotencyKey }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok && !body.data) {
        if (body.details) { setDialog((current) => (current ? { ...current, errors: body.details } : current)); return false; }
        toast.error(body.error ?? "No se pudo ejecutar la acción.");
        return false;
      }
      const data = body.data;
      setDialog(null);
      if (data.failed > 0 && (data.total > 1 || data.succeeded === 0)) setResult(data);
      else toast.success(data.message);
      if (data.succeeded > 0) {
        onChanged?.();
        if (action.after === "close" || action.after === "list") crudRef.current?.goToList();
      }
      return true;
    } catch {
      toast.error("No se pudo ejecutar la acción. Revisa tu conexión e intenta de nuevo.");
      return false;
    } finally { setRunning(false); }
  }, [apiBaseUrl, apiPath, token, companyId, onChanged, crudRef]);

  const start = useCallback((action, rows) => {
    remember(rows);
    if (action.kind === "presentation") { present(action, rows[0]); return; }
    // A toolbar action (creates records) has no selection: it runs on its own.
    const toolbar = rows.length === 0;
    const selection = toolbar ? { eligible: [], skipped: 0, overLimit: false, max: 1 } : evaluator.selection(action, rows);
    if (!toolbar && !selection.eligible.length) { toast.error("La acción no aplica a los registros seleccionados."); return; }
    const key = uuidv7();
    if (!evaluator.needsDialog(action) && !selection.overLimit) { void execute(action, selection.eligible, {}, key); return; }
    setDialog({ action, toolbar, key, eligible: selection.eligible, skipped: selection.skipped, overLimit: selection.overLimit, max: selection.max, text: evaluator.confirmText(action, selection.eligible), params: evaluator.defaults(action, selection.eligible), errors: null });
  }, [evaluator, execute, present]);

  const run = useCallback(async () => {
    if (!dialog) return;
    const checked = evaluator.validate(dialog.action, dialog.params);
    if (!checked.ok) { setDialog({ ...dialog, errors: checked.errors }); return; }
    await execute(dialog.action, dialog.eligible, checked.values, dialog.key);
  }, [dialog, evaluator, execute]);

  const extraRowActions = useMemo(() => {
    const actions = actionsFor(descriptor, "row");
    if (!actions.length) return null;
    return (row) => actions.flatMap((action) => {
      const state = evaluator.availability(action, row);
      if (!state.visible) return [];
      return [{ key: action.key, label: action.label, icon: iconOf(action.icon), variant: action.variant === "destructive" ? "destructive" : undefined, disabled: !state.enabled, title: state.reason ?? action.description ?? undefined, onClick: () => start(action, [row]) }];
    });
  }, [descriptor, evaluator, start]);

  const bulkActions = useMemo(() => {
    const actions = actionsFor(descriptor, "bulk").filter((action) => action.kind === "business");
    if (!actions.length) return undefined;
    return actions.map((action) => (rows) => {
      const selection = evaluator.selection(action, rows);
      return { key: action.key, label: action.label, icon: iconOf(action.icon), variant: action.variant === "destructive" ? "destructive" : undefined, hidden: selection.eligible.length === 0 && rows.length > 0 && selection.skipped === rows.length, disabled: selection.eligible.length === 0, title: selection.skipped ? `${selection.skipped} registro(s) no aplican y se omitirán` : action.description ?? undefined, onClick: (selected) => start(action, selected) };
    });
  }, [descriptor, evaluator, start]);

  const toolbarActions = useMemo(() => actionsFor(descriptor, "toolbar").filter((action) => action.kind === "business").map((action) => ({ key: action.key, label: action.label, icon: iconOf(action.icon), variant: action.variant, description: action.description, run: () => start(action, []) })), [descriptor, start]);

  const detailActions = useMemo(() => actionsFor(descriptor, "detail").map((action) => {
    const Icon = iconOf(action.icon);
    return { key: `action:${action.key}`, label: action.label, icon: Icon ? <Icon className="h-4 w-4" /> : undefined, isVisible: (record) => evaluator.availability(action, record).visible && evaluator.availability(action, record).enabled, onClick: (record) => start(action, [record]) };
  }), [descriptor, evaluator, start]);

  const dialogs = (
    <>
      <ActionRunDialog state={dialog} running={running} onChange={(params) => setDialog((c) => ({ ...c, params, errors: null }))} onCancel={() => setDialog(null)} onRun={run} />
      <ActionResultDialog result={result} labelOf={(id) => rowLabel(rowsById.get(id))} onClose={() => setResult(null)} />
    </>
  );
  return { extraRowActions, bulkActions, detailActions, toolbarActions, dialogs, available: Boolean(descriptor?.actions?.length) };
}
