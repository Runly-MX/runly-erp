import {Button,ConfirmDialog} from '@runly/ui';
import {AiChangeDiff} from './AiChangeDiff.jsx';
export function AiSaveBar({editor}) {
  const {preview,dirty,save,reset,form,navigation,cancelNavigation,confirmNavigation}=editor;
  return <div className="sticky bottom-0 space-y-3 border-t border-[hsl(var(--border))] bg-[hsl(var(--background)/0.95)] py-3 backdrop-blur-xl">
    {preview&&<div role="status" className="text-sm space-y-2"><p className="font-medium">Revisa antes de aplicar</p><div className="max-h-64 overflow-y-auto space-y-3">{preview.changes.map(c=><AiChangeDiff key={c.property} change={c}/>)}</div><p className="text-[hsl(var(--muted-foreground))]">{preview.warning} {preview.tasks.filter(t=>t.pin).map(t=>`${t.key}: ${t.pin.variable}`).join('; ')}</p></div>}
    <div className="flex flex-wrap justify-end gap-2"><Button variant="outline" onClick={reset} disabled={!dirty||save.isPending}>Descartar cambios</Button><Button onClick={()=>save.mutate(form)} disabled={!dirty||save.isPending}>{save.isPending?'Validando…':preview?'Aplicar cambios':'Revisar cambios'}</Button></div>
    <ConfirmDialog open={Boolean(navigation)} onOpenChange={v=>{if(!v)cancelNavigation();}} title="Hay cambios sin guardar" description="Si continúas, se descartará el borrador de configuración." confirmLabel="Descartar y continuar" onConfirm={confirmNavigation}/>
  </div>;
}
