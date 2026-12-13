// One retained result; backend remains authoritative. Intent: recover and inspect, without filling model context.
// States: skeleton, empty, available/partial, expired/revoked/stale error, mutation busy; existing theme/components.
import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button, DataTable, EmptyState, ErrorState, Skeleton, DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem } from '@runly/ui';
import { useAuth } from '../../auth/AuthProvider';
import { useActiveCompany } from '../../company/ActiveCompanyProvider';
import { runly } from '../../lib/runly';

export default function ResultSetCard({ resultSetId, conversationId, title='Resultado conservado', onContinue }) {
  const {session}=useAuth();const {activeCompanyId}=useActiveCompany();
  const [selected,setSelected]=useState(resultSetId),[page,setPage]=useState(1),[busy,setBusy]=useState(false),[failure,setFailure]=useState(null);
  const [history,setHistory]=useState([]);
  useEffect(()=>{setSelected(resultSetId);setPage(1);setHistory([]);setFailure(null);},[resultSetId,conversationId,activeCompanyId,session?.user?.id]);
  const token=session?.access_token;
  const q=useQuery({queryKey:['mirai-result-set',activeCompanyId,session?.user?.id,conversationId,selected,page],
    queryFn:({signal})=>runly.home.resultSet(selected,conversationId,{page,limit:20},token,signal),
    enabled:Boolean(token&&activeCompanyId&&conversationId),staleTime:0,gcTime:0,retry:false});
  async function action(name,body={}){
    setBusy(true);setFailure(null);
    try{
      const out=await runly.home.resultSetAction(selected,name,{conversationId,...body},token);
      if(out.header?.resultSetId){setSelected(out.header.resultSetId);setPage(1);}else await q.refetch();
    }catch(e){setFailure(e.message??'No fue posible completar la operación.');}finally{setBusy(false);}
  }
  async function recover(){try{const out=await runly.home.resultSets(conversationId,token);setHistory(out.data??[]);}catch(e){setFailure(e.message);}}
  if(q.isError)return <section className="space-y-2"><ErrorState title="Resultado no disponible" description={failure??q.error?.message} onRetry={()=>q.refetch()} showReport={false} /><Button variant="outline" size="sm" disabled={busy} onClick={()=>action('refresh')}>Actualizar consulta</Button></section>;
  if(!q.data||q.isFetching)return <div aria-busy="true" className="space-y-2 p-4"><Skeleton className="h-5 w-2/3"/><Skeleton className="h-20 w-full"/></div>;
  const {result,source,resultSet,plan}=q.data;
  const rows=result.rows??result.groups??[];
  const columns=result.groups?[{accessorKey:'label',header:'Grupo'},{accessorKey:'count',header:'Cantidad'}]
    :(source.columns??[]).map(c=>({accessorKey:c.key,header:c.label}));
  return <section aria-label={title} className="fluid-glass w-full min-w-0 space-y-3 rounded-2xl p-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h4 className="text-sm font-semibold">{title}</h4>
      <span className="text-xs text-[hsl(var(--muted-foreground))]">{resultSet.completeness==='complete'?'Resultado vigente':'Cobertura parcial'} · {resultSet.availableCount} de {resultSet.totalCount} registros</span>
    </div>
    {failure&&<ErrorState title="No se pudo completar" description={failure} showReport={false}/>}
    {result.kind==='number'?<p className="text-2xl font-semibold tabular-nums">{result.total}</p>
      :rows.length?<DataTable columns={columns} data={rows} manualPagination showPagination={false} showToolbar={false} mobileCards pageSize={20} stateKey={`result-set:${selected}`} />
      :<EmptyState title="No hay registros en este conjunto" variant="compact"/>}
    <div className="flex flex-wrap items-center gap-2">
      {result.kind==='list'&&<>
        <Button variant="outline" size="sm" disabled={busy||page<=1} onClick={()=>setPage(p=>p-1)}>Anterior</Button>
        <span className="text-xs">Página {page}</span>
        <Button variant="outline" size="sm" disabled={busy||!result.more} onClick={()=>setPage(p=>p+1)}>Siguiente</Button>
        <Button variant="ghost" size="sm" disabled={busy||!rows.length} onClick={()=>action('select',{ids:rows.map(r=>r.id),scope:'page'})}>Seleccionar esta página</Button>
      </>}
      <Button variant="outline" size="sm" disabled={busy||resultSet.completeness!=='complete'} onClick={()=>action('select')}>Fijar selección completa</Button>
      <Button variant="ghost" size="sm" disabled={busy} onClick={()=>action('refresh')}>Actualizar resultados</Button>
      {resultSet.parentResultSetId&&<Button variant="ghost" size="sm" disabled={busy} onClick={()=>{setSelected(resultSet.parentResultSetId);setPage(1);}}>Ver resultado padre</Button>}
      <DropdownMenu onOpenChange={open=>{if(open)recover();}}><DropdownMenuTrigger asChild><Button variant="ghost" size="sm" disabled={busy}>Resultados anteriores</Button></DropdownMenuTrigger><DropdownMenuContent>
        {history.length?history.map(h=><DropdownMenuItem key={h.resultSetId} onSelect={()=>{setSelected(h.resultSetId);setPage(1);}}>{h.sourceModule} · {h.availableCount} · {h.selectionType==='stable'?'Selección fija':'Resultado'}</DropdownMenuItem>):<DropdownMenuItem disabled>Sin otros resultados vigentes</DropdownMenuItem>}
      </DropdownMenuContent></DropdownMenu>
      {onContinue&&<Button variant="ghost" size="sm" disabled={busy} onClick={()=>onContinue(plan,title,selected)}>Continuar desde aquí</Button>}
    </div>
    {resultSet.selectionType==='stable'&&<p className="text-xs text-[hsl(var(--muted-foreground))]">Selección fija para revisión. No se ha modificado ningún registro.</p>}
  </section>;
}
