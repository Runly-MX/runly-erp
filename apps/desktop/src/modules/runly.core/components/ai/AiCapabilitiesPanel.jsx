import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ChevronDown, ChevronRight, Lock } from "lucide-react";
import { Alert, AlertDescription, Button, ConfirmDialog, EmptyState, ErrorState, SearchInput, SectionCard, SegmentedControl, Skeleton, StatusPill, Switch } from "@runly/ui";
import { runly } from "../../../../lib/runly.js";

// "Capacidades" section of the AI administration. The catalog and every effective state come from the server (same decision
// function the runtime enforces); this component only edits two lists. A company can only switch capabilities off.
const KINDS = [{ value: "all", label: "Todas" }, { value: "read", label: "Lectura" }, { value: "write", label: "Escritura" }];
const OPS = { read: "Lectura", create: "Crear", update: "Actualizar", delete: "Eliminar", other: "Acción" };
const TIER_TEXT = { certified: "Certificada", staged: "Implementada, sin habilitar", restricted: "Restringida", blocked: "Bloqueada" };

export function AiCapabilitiesPanel({ token, company = false, scopeKey }) {
  const api = company ? runly.aiAdmin.company.capabilities : runly.aiAdmin.capabilities;
  const query = useQuery({ queryKey: ["ai-capabilities", company, ...scopeKey], queryFn: () => api.get(token), staleTime: 0, gcTime: 0, retry: false });
  const [data, setData] = useState(null);
  const [on, setOn] = useState(null);
  const [filter, setFilter] = useState({ q: "", kind: "all" });
  const [open, setOpen] = useState({});
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState("");

  const load = (d) => { setData(d); setOn(new Set(d.modules.flatMap((m) => m.items).filter((i) => isOn(i, d, company)).map((i) => i.id))); };
  useEffect(() => { if (query.data) load(query.data); }, [query.data]); // eslint-disable-line react-hooks/exhaustive-deps

  const items = useMemo(() => (data ? data.modules.flatMap((m) => m.items) : []), [data]);
  const locked = (i) => !i.configurable || i.state.blockedBy === "infrastructure" || (company && ["not-enabled", "instance-disabled"].includes(i.state.blockedBy));
  const base = useMemo(() => (data ? new Set(items.filter((i) => isOn(i, data, company)).map((i) => i.id)) : new Set()), [items, data, company]);
  const dirty = on && (on.size !== base.size || [...on].some((k) => !base.has(k)));
  const changes = on ? { added: [...on].filter((k) => !base.has(k)).length, removed: [...base].filter((k) => !on.has(k)).length } : null;

  const set = (ids, value) => setOn((cur) => { const n = new Set(cur); ids.forEach((id) => (value ? n.add(id) : n.delete(id))); return n; });
  const profile = (p) => setOn((cur) => { const n = new Set(cur); items.filter((i) => !locked(i)).forEach((i) => (p.allow.includes(i.id) ? n.add(i.id) : n.delete(i.id))); return n; });
  const activeProfile = data && on ? (data.profiles.find((p) => items.filter((i) => !locked(i)).every((i) => on.has(i.id) === p.allow.includes(i.id)))?.id ?? "custom") : null;

  const save = useMutation({
    mutationFn: () => {
      const conf = items.filter((i) => i.configurable);
      const prev = data.lists.disabled;
      const body = company
        ? { disabled: conf.filter((i) => !on.has(i.id) && (!locked(i) || prev.includes(i.id))).map((i) => i.id) }
        : { enabled: conf.filter((i) => i.tier === "staged" && on.has(i.id)).map((i) => i.id), disabled: conf.filter((i) => !on.has(i.id) && (i.tier === "certified" || prev.includes(i.id))).map((i) => i.id) };
      return api.save({ ...body, revision: data.revision, profile: activeProfile }, token);
    },
    onSuccess: (d) => { setConfirm(false); setError(""); load(d); },
    onError: (e) => { setConfirm(false); setError(e?.message || "No se pudo guardar la política de capacidades."); },
  });

  if (query.isError) return <ErrorState description={query.error?.message || "No se pudo cargar el catálogo de capacidades."} onRetry={() => query.refetch()} />;
  if (!data || !on) return <div className="space-y-3"><Skeleton className="h-24 w-full rounded-md" /><Skeleton className="h-48 w-full rounded-md" /></div>;

  const q = filter.q.trim().toLowerCase();
  const visible = data.modules.map((m) => ({ ...m, items: m.items.filter((i) => (filter.kind === "all" || i.kind === filter.kind) && (!q || `${i.title} ${i.description} ${m.label} ${i.id}`.toLowerCase().includes(q))) })).filter((m) => m.items.length || (!q && filter.kind === "all" && m.registeredOnly));
  const s = data.summary, env = data.env;
  const configurable = items.filter((i) => i.configurable).length, restricted = items.length - configurable;

  return (
    <div className="space-y-4">
      <SectionCard title="Capacidades de MirAI" description={company ? "Desactiva lo que MirAI no debe hacer en esta empresa. Solo puedes restringir lo que la instancia permite." : "Define el máximo que MirAI puede hacer en esta instancia. Cada empresa puede restringirlo, nunca ampliarlo."}>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[["Disponibles ahora", s.availableReads + s.availableWrites], ["Lecturas", s.availableReads], ["Escrituras", s.availableWrites], ["Módulos activos", s.modulesWithAvailable]].map(([l, v]) => (
            <div key={l} className="rounded-md border border-[hsl(var(--border))] p-3"><p className="text-xs text-[hsl(var(--muted-foreground))]">{l}</p><p className="text-xl font-semibold">{v}</p></div>
          ))}
        </div>
        <p className="mt-3 text-xs text-[hsl(var(--muted-foreground))]">El registro universal tiene {s.registered} capacidades ({s.registeredModification} de modificación); {configurable} se administran aquí; {restricted} más se muestran como restringidas o bloqueadas y no se pueden activar. El resto no es ejecutable desde MirAI. Toda escritura exige confirmación humana y los permisos del usuario.</p>
      </SectionCard>

      {(!env.writesMaster || !env.readsMaster || env.writeList.length > 0 || env.readModules.length > 0) && (
        <Alert><AlertDescription>
          {!env.writesMaster && "Las escrituras están apagadas en el servidor (MIRAI_UNIVERSAL_WRITES). "}
          {!env.readsMaster && "Las lecturas empresariales están apagadas en el servidor (MIRAI_UNIVERSAL_READS). "}
          {env.writeList.length > 0 && `El servidor limita las acciones a una lista fija (${env.writeList.length}); solo quien administra el servidor puede ampliarla. `}
          {env.readModules.length > 0 && `El servidor limita las lecturas a ${env.readModules.length} módulos. `}
          Estos bloqueos tienen prioridad sobre esta configuración.
        </AlertDescription></Alert>
      )}

      <div className="flex flex-col gap-3 md:flex-row md:items-center">
        <div className="w-full min-w-0 md:flex-1"><SearchInput value={filter.q} onChange={(v) => setFilter((f) => ({ ...f, q: typeof v === "string" ? v : v?.target?.value ?? "" }))} onClear={() => setFilter((f) => ({ ...f, q: "" }))} placeholder="Buscar módulo u operación" /></div>
        <div className="w-full md:w-72 md:shrink-0"><SegmentedControl ariaLabel="Tipo de operación" value={filter.kind} onChange={(kind) => setFilter((f) => ({ ...f, kind }))} options={KINDS} /></div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-[hsl(var(--muted-foreground))]">Perfil rápido</span>
        {[...data.profiles, { id: "custom", label: "Personalizado" }].map((p) => (
          <Button key={p.id} type="button" size="sm" variant={activeProfile === p.id ? "default" : "outline"} disabled={p.id === "custom"} title={p.description} onClick={() => profile(p)}>{p.label}</Button>
        ))}
      </div>

      {visible.length === 0 ? <EmptyState title="Sin resultados" description="Ninguna capacidad coincide con la búsqueda." /> : visible.map((m) => {
        const cfg = m.items.filter((i) => !locked(i));
        const isOpen = open[m.moduleKey] ?? Boolean(q);
        const count = m.items.filter((i) => on.has(i.id)).length;
        return (
          <div key={m.moduleKey} className="rounded-md border border-[hsl(var(--border))]">
            <div className="flex items-center gap-2 p-3">
              <button type="button" className="flex min-w-0 flex-1 items-center gap-2 text-left" aria-expanded={isOpen} onClick={() => setOpen((o) => ({ ...o, [m.moduleKey]: !isOpen }))}>
                {isOpen ? <ChevronDown className="h-4 w-4 shrink-0" /> : <ChevronRight className="h-4 w-4 shrink-0" />}
                <span className="truncate font-medium">{m.label}</span>
                <StatusPill tone={count ? "success" : "neutral"} size="sm">{count} activas</StatusPill>
              </button>
              {cfg.length > 0 && <div className="flex shrink-0 gap-1">
                {["read", "write"].filter((k) => cfg.some((i) => i.kind === k)).map((k) => { const group = cfg.filter((i) => i.kind === k), all = group.every((i) => on.has(i.id)); return (
                  <Button key={k} type="button" size="sm" variant="outline" onClick={() => set(group.map((i) => i.id), !all)}>{all ? "Quitar" : "Activar"} {k === "read" ? "lecturas" : "escrituras"}</Button>
                ); })}
              </div>}
            </div>
            {isOpen && <ul className="divide-y divide-[hsl(var(--border))] border-t border-[hsl(var(--border))]">
              {m.items.filter((i) => i.configurable).map((i) => (
                <li key={i.id} className="flex items-start gap-3 p-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium break-words">{i.title}</p>
                    {i.description && <p className="text-xs text-[hsl(var(--muted-foreground))] break-words">{i.description}</p>}
                    <div className="mt-1 flex flex-wrap items-center gap-1.5">
                      <StatusPill size="sm" tone={i.tier === "certified" ? "success" : i.configurable ? "warning" : "danger"}>{TIER_TEXT[i.tier] ?? i.tier}</StatusPill>
                      <StatusPill size="sm">{OPS[i.operation] ?? "Acción"}</StatusPill>
                      {i.permissions?.slice(0, 2).map((p) => <StatusPill key={p} size="sm">{p}</StatusPill>)}
                    </div>
                    {(locked(i) || (!i.state.available && !on.has(i.id))) && i.state.detail && <p className="mt-1 flex items-center gap-1 text-xs text-[hsl(var(--muted-foreground))]">{locked(i) && <Lock className="h-3 w-3 shrink-0" />}{i.state.detail}</p>}
                  </div>
                  <Switch checked={on.has(i.id)} disabled={locked(i) || save.isPending} onCheckedChange={(v) => set([i.id], v)} aria-label={`Activar ${i.title}`} />
                </li>
              ))}
              {m.items.some((i) => !i.configurable) && <li className="p-3"><details>
                <summary className="cursor-pointer text-xs text-[hsl(var(--muted-foreground))]"><Lock className="mr-1 inline h-3 w-3" />{m.items.filter((i) => !i.configurable).length} no se pueden activar por seguridad</summary>
                <ul className="mt-2 space-y-1">{m.items.filter((i) => !i.configurable).map((i) => <li key={i.id} className="flex flex-wrap items-center gap-1.5 text-xs"><span className="break-words">{i.title}</span><StatusPill size="sm" tone="danger">{TIER_TEXT[i.tier] ?? i.tier}</StatusPill></li>)}</ul>
              </details></li>}
              {m.registeredOnly > 0 && filter.kind === "all" && !q && <li className="p-3 text-xs text-[hsl(var(--muted-foreground))]">{m.registeredOnly} capacidades registradas más no son ejecutables desde MirAI.</li>}
            </ul>}
          </div>
        );
      })}

      {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
      <div className="sticky bottom-0 flex flex-wrap items-center justify-end gap-2 border-t border-[hsl(var(--border))] bg-[hsl(var(--background)/0.95)] py-3 backdrop-blur-xl">
        {dirty && <span className="mr-auto text-sm">{changes.added} por activar, {changes.removed} por desactivar</span>}
        <Button type="button" variant="outline" disabled={!dirty || save.isPending} onClick={() => load(data)}>Descartar cambios</Button>
        <Button type="button" disabled={!dirty || save.isPending} onClick={() => setConfirm(true)}>Guardar cambios</Button>
      </div>
      <ConfirmDialog open={confirm} onOpenChange={setConfirm} title="Aplicar política de capacidades"
        description={`Se activarán ${changes?.added ?? 0} y se desactivarán ${changes?.removed ?? 0} capacidades. Aplica a los nuevos turnos y bloquea la confirmación de propuestas pendientes de lo desactivado. Cada escritura seguirá exigiendo confirmación humana.`}
        confirmLabel="Aplicar" onConfirm={() => save.mutate()} />
    </div>
  );
}

// Switch position from the saved policy (not from availability): instance = grant/remove, company = not disabled.
function isOn(i, d, company) {
  if (!i.configurable) return false;
  if (company) return !d.lists.disabled.includes(i.id) && i.state.blockedBy !== "not-enabled" && i.state.blockedBy !== "instance-disabled" && i.state.blockedBy !== "infrastructure";
  if (d.lists.disabled.includes(i.id)) return false;
  return i.tier === "certified" ? true : d.lists.enabled.includes(i.id);
}
