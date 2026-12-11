// Records a file is linked to (any module, several at once): linked records with a way to open them, matches for the
// identifiers read in the file (serials, asset numbers, codes) and a search to link any other record.
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, SearchInput } from '@runly/ui';
import { ExternalLink, Link2, Loader2, Plus, X } from 'lucide-react';
import { toast } from 'sonner';
import { runly } from '../../../lib/runly';
import { useAuth } from '../../../auth/AuthProvider';

const NOT_RECORDS = new Set(['files', 'help']);

function Row({ title, subtitle, children }) {
  return <li className="flex min-w-0 items-center gap-2 rounded-md px-2 py-1.5 hover:bg-[hsl(var(--foreground)/0.04)]">
    <span className="min-w-0 flex-1">
      <span className="block truncate text-sm font-medium">{title}</span>
      {subtitle && <span className="block truncate text-xs text-muted-foreground">{subtitle}</span>}
    </span>
    {children}
  </li>;
}

export function FileRecordLinks({ file }) {
  const { session, userProfile } = useAuth();
  const token = session?.access_token;
  const client = useQueryClient();
  const canEdit = Boolean(userProfile?.isAdmin || userProfile?.permissions?.includes('files.assets.update'));
  const [draft, setDraft] = useState('');
  const [q, setQ] = useState('');
  useEffect(() => { const t = setTimeout(() => setQ(draft.trim()), 300); return () => clearTimeout(t); }, [draft]);

  const links = useQuery({ queryKey: ['file-links', file.id], queryFn: ({ signal }) => runly.contentIntelligence.links(file.id, token, signal), enabled: Boolean(token) });
  const suggestions = useQuery({ queryKey: ['file-link-suggestions', file.id], queryFn: ({ signal }) => runly.contentIntelligence.linkSuggestions(file.id, token, signal),
    enabled: Boolean(token) && canEdit, staleTime: 60_000 });
  const search = useQuery({ queryKey: ['file-link-search', q], queryFn: ({ signal }) => runly.search.global(q, { limit: 5, signal }, token),
    enabled: Boolean(token) && canEdit && q.length >= 2, staleTime: 30_000 });
  const refresh = () => { client.invalidateQueries({ queryKey: ['file-links', file.id] }); client.invalidateQueries({ queryKey: ['file-link-suggestions', file.id] }); };
  const link = useMutation({ mutationFn: item => runly.contentIntelligence.link(file.id, { source: item.source, recordId: String(item.id), q: item.q }, token),
    onSuccess: () => { toast.success('Registro vinculado', { id: 'file-link' }); refresh(); }, onError: error => toast.error(error.message) });
  const unlink = useMutation({ mutationFn: id => runly.contentIntelligence.unlink(file.id, id, token), onSuccess: refresh, onError: error => toast.error(error.message) });

  const linked = links.data?.data ?? [];
  const linkedKeys = new Set(linked.map(l => `${l.source}:${l.recordId}`));
  const suggested = (suggestions.data?.data?.items ?? []).filter(item => !linkedKeys.has(`${item.source}:${item.id}`));
  const found = (search.data?.groups ?? []).filter(g => !NOT_RECORDS.has(g.source))
    .flatMap(g => g.items.map(item => ({ ...item, source: g.source, group: g.label })))
    .filter(item => !linkedKeys.has(`${item.source}:${item.id}`));
  const linkButton = (item, q) => <Button type="button" size="sm" variant="outline" className="h-7 shrink-0 gap-1 px-2" disabled={link.isPending}
    onClick={() => link.mutate({ ...item, q })} aria-label={`Vincular ${item.title}`}><Plus className="h-3.5 w-3.5" /> Vincular</Button>;

  if (!canEdit && !linked.length) return null;
  return <section className="space-y-2 border-b border-[hsl(var(--border))] pb-3" aria-label="Registros vinculados">
    <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground"><Link2 className="h-3.5 w-3.5" /> Registros vinculados</h3>
    {links.isLoading ? <p className="text-xs text-muted-foreground">Cargando…</p> : linked.length ? <ul>
      {linked.map(l => <Row key={l.id} title={l.title} subtitle={l.subtitle}>
        <Button asChild size="sm" variant="ghost" className="h-7 shrink-0 gap-1 px-2"><Link to={l.target}><ExternalLink className="h-3.5 w-3.5" /> Abrir</Link></Button>
        {canEdit && <Button type="button" size="sm" variant="ghost" className="h-7 w-7 shrink-0 p-0" disabled={unlink.isPending} onClick={() => unlink.mutate(l.id)} aria-label={`Quitar vínculo con ${l.title}`} title="Quitar vínculo"><X className="h-3.5 w-3.5" /></Button>}
      </Row>)}
    </ul> : <p className="text-xs text-muted-foreground">Este archivo aún no está vinculado a ningún registro.</p>}
    {canEdit && suggested.length > 0 && <div>
      <p className="px-2 pb-1 text-[11px] font-medium text-muted-foreground">Coincidencias con el texto del archivo</p>
      <ul>{suggested.map(item => <Row key={`${item.source}:${item.id}`} title={item.title} subtitle={[item.group, `por «${item.identifier}»`].filter(Boolean).join(' · ')}>{linkButton(item, item.identifier)}</Row>)}</ul>
    </div>}
    {canEdit && suggestions.isFetching && !suggested.length && <p className="flex items-center gap-1.5 text-xs text-muted-foreground"><Loader2 className="h-3 w-3 animate-spin" /> Buscando registros que coincidan con el texto…</p>}
    {canEdit && <div className="space-y-1">
      <SearchInput value={draft} onChange={e => setDraft(e.target.value)} onClear={() => setDraft('')} placeholder="Vincular a un registro (número de serie, nombre…)" />
      {q.length >= 2 && (search.isLoading ? <p className="px-2 text-xs text-muted-foreground">Buscando…</p>
        : found.length ? <ul>{found.map(item => <Row key={`${item.source}:${item.id}`} title={item.title} subtitle={[item.group, item.subtitle].filter(Boolean).join(' · ')}>{linkButton(item, q)}</Row>)}</ul>
        : <p className="px-2 text-xs text-muted-foreground">Sin registros para «{q}».</p>)}
    </div>}
  </section>;
}
