// Block E search answer (deterministic, no model): records from GET /search and files from GET /content/search, the
// index Content Intelligence already keeps. Only the recipe is stored; hits are read when shown, with the reader's
// permissions at that moment. Changing the scope is a new turn of the conversation.
import { Suspense, lazy, useCallback, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { ExternalLink, FolderOpen, Info, Loader2, Lock, Search, SearchX, X } from "lucide-react";
import { identifierMatch } from "@runly/core/browser";
import { Button, MediaThumb, cn, createUrlBatcher } from "@runly/ui";
import { useAuth } from "../../../auth/AuthProvider";
import { useActiveCompany } from "../../../company/ActiveCompanyProvider";
import { runly } from "../../../lib/runly";
import { FileTypeIcon, fileTypeStyle } from "../../../components/FileTypeIcon";
import { highlightParts } from "../../../lib/universal/query/search";
import { matchKind } from "../../../lib/universal/contextResults";
import { useRuntimeModules } from "../../useRuntimeModules";
import { isFreshReply } from "./useHomeConversation";
import { OriginBadge } from "./HomeMessages";
import { MessageActions } from "./MessageActions";
import { useHomeConversationContext } from "./context";
import { fileOwnerLinks } from "../../../modules/runly.files/lib/file-origin-resolver";

const FilesContentViewer = lazy(() => import("../../../modules/runly.files/components/FilesContentViewer").then((m) => ({ default: m.FilesContentViewer })));

const SCOPES = [
  { value: "all", label: "Todo" },
  { value: "modules", label: "Módulos" },
  { value: "inventory", label: "Inventario" },
  { value: "files", label: "Archivos" },
  { value: "content", label: "Contenido" },
];
const SCOPE_TEXT = { all: "", modules: " en módulos", inventory: " en inventario", files: " en archivos", content: " en el contenido de archivos" };
const KIND_LABEL = { image: "imágenes", pdf: "PDF", doc: "documentos de texto", sheet: "hojas de cálculo", csv: "CSV", text: "texto" };
const FILE_PAGE = 10;
// Opens the file itself in the Files viewer (recognized-text panel open, the search term highlighted).
const fileTarget = (id, q) => `/app/m/runly.files/files/${id}?${new URLSearchParams({ view: "1", ...(q ? { q } : {}) })}`;
const MATCH_TEXT = { exact: "Exacta", prefix: "Empieza así", suffix: "Termina así", contains: "Contiene" };
// Where the searched identifier sits in a hit (title, subtitle, badge): the best place among its words.
function placeIn(item, q) {
  const order = ["exact", "prefix", "suffix", "contains"];
  let best = null;
  for (const w of [item.title, item.subtitle, item.badge].filter(Boolean).join(" ").split(/[\s·,;:()]+/)) {
    const m = identifierMatch(w, q);
    if (m && (!best || order.indexOf(m) < order.indexOf(best))) best = m;
  }
  return best;
}
const day = (iso) => (iso ? new Date(iso).toLocaleDateString("es-MX", { dateStyle: "medium" }) : "");

const wantsRecords = (scope) => scope === "all" || scope === "modules" || scope === "inventory";
const wantsFiles = (scope) => scope === "all" || scope === "files" || scope === "content";

function Snippet({ text, terms }) {
  return (
    <p className="mt-1 line-clamp-3 break-words text-xs text-[hsl(var(--muted-foreground))]">
      {highlightParts(text, terms).map((p, i) => (p.hit ? <mark key={i} className="rounded-sm bg-amber-300/40 px-0.5 text-[hsl(var(--foreground))]">{p.text}</mark> : <span key={i}>{p.text}</span>))}
    </p>
  );
}

function Badge({ children, title }) {
  return <span title={title} className="shrink-0 rounded-full bg-[hsl(var(--foreground)/0.06)] px-2 py-0.5 text-[11px] font-medium text-[hsl(var(--muted-foreground))]">{children}</span>;
}

function FileHit({ file, onOpen, moduleName, q, thumbResolver }) {
  const m = file.contentMatch;
  const kind = matchKind(m);
  const origin = !file.moduleKey || file.moduleKey === "runly.files" ? "Archivos" : `Adjunto en ${moduleName(file.moduleKey)}`;
  const owners = fileOwnerLinks(file);
  const isImage = String(file.mimeType ?? "").startsWith("image/");
  return (
    <li className="flex min-w-0 gap-3 rounded-[1rem] p-2.5 hover:bg-[hsl(var(--foreground)/0.04)]">
      {isImage ? (
        // Lazy, small variant (never the original); the thumbnail opens the existing viewer.
        <button type="button" onClick={() => onOpen(file)} aria-label={`Vista rápida de ${file.originalName ?? "la imagen"}`} className="h-14 w-14 shrink-0 cursor-pointer overflow-hidden rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-(--brand-primary)/50">
          <MediaThumb item={{ fileAssetId: file.id, mimeType: file.mimeType, contentRevision: file.contentRevision }} resolveSignedUrl={thumbResolver} variant="tile" className="h-14 w-14" />
        </button>
      ) : (
        <span className={cn("flex h-9 w-9 shrink-0 items-center justify-center rounded-lg", fileTypeStyle(file.mimeType, file.originalName).tile)}>
          <FileTypeIcon mimeType={file.mimeType} name={file.originalName} size={16} />
        </span>
      )}
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          <Link to={owners.length === 1 ? owners[0].path : fileTarget(file.id, m ? q : "")} className="min-w-0 max-w-full truncate text-sm font-medium hover:underline">{file.originalName ?? "Documento"}</Link>
          {m ? <Badge title={kind.label}>{m.source === "ocr" ? "OCR" : "Contenido"}</Badge> : <Badge title="Coincide en el nombre o los datos del archivo">Nombre</Badge>}
          {m?.partial && <Badge title="El texto buscado aparece dentro de una palabra o código más largo">Parcial</Badge>}
          {m?.approximate && <Badge title="La coincidencia no es exacta">Aproximada</Badge>}
        </div>
        <p className="mt-0.5 truncate text-xs text-[hsl(var(--muted-foreground))]">
          {[origin, m?.reference || (m?.page != null ? `página ${m.page}` : null), day(file.updatedAt ?? file.createdAt)].filter(Boolean).join(" · ")}
        </p>
        {m?.snippet && <Snippet text={m.snippet} terms={m.terms ?? []} />}
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          {/* The record that owns the file is the main action; with several owners all are listed, none is picked. */}
          {owners.map((o, i) => (
            <Button key={o.path} asChild variant={i === 0 && owners.length === 1 ? "outline" : "ghost"} size="sm" className="gap-1.5"><Link to={o.path}><ExternalLink size={13} aria-hidden /> {o.label}</Link></Button>
          ))}
          <Button asChild variant={owners.length ? "ghost" : "outline"} size="sm" className="gap-1.5"><Link to={fileTarget(file.id, m ? q : "")}><FolderOpen size={13} aria-hidden /> Abrir en Archivos</Link></Button>
          <Button type="button" variant="ghost" size="sm" onClick={() => onOpen(file)}>Vista rápida</Button>
        </div>
      </div>
    </li>
  );
}

function RecordGroup({ group, q, match }) {
  // A partial identifier search ("termina en 52NT"): hits where it sits as asked come first, and each says where.
  const items = match ? group.items.map((item) => ({ item, place: placeIn(item, q) })).sort((a, b) => rank(a.place, match) - rank(b.place, match)) : group.items.map((item) => ({ item, place: null }));
  return (
    <div>
      <p className="px-2.5 pb-1 text-[11px] font-medium text-[hsl(var(--muted-foreground))]">{group.label}{group.total > group.items.length ? ` · ${group.total}` : ""}</p>
      <ul>
        {items.map(({ item, place }) => (
          <li key={`${group.source}:${item.id}`}>
            <Link to={item.target} className="flex min-w-0 items-center gap-2 rounded-[1rem] px-2.5 py-2 hover:bg-[hsl(var(--foreground)/0.04)]">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">{item.title}</span>
                {item.subtitle && <span className="block truncate text-xs text-[hsl(var(--muted-foreground))]">{item.subtitle}</span>}
              </span>
              {item.matchedIn ? <Badge title="Dónde aparece el dato buscado">{item.matchedIn}</Badge> : place ? <Badge title="Dónde aparece el dato buscado">{MATCH_TEXT[place]}</Badge> : <Badge title="Coincide en el nombre o los datos del registro">Nombre o datos</Badge>}
            </Link>
          </li>
        ))}
      </ul>
      {group.seeAllTarget && group.total > group.items.length && <Link to={group.seeAllTarget} className="px-2.5 text-xs font-medium text-[hsl(var(--foreground))] underline decoration-[hsl(var(--foreground)/0.3)] underline-offset-[3px] hover:decoration-[hsl(var(--foreground))]">Ver todos</Link>}
    </div>
  );
}

const rank = (place, match) => (place === "exact" ? 0 : place === match ? 1 : place ? 2 : 3);

function Notice({ icon: Icon = Info, children, tone }) {
  return (
    <p className={cn("flex items-start gap-2 rounded-[1rem] px-3 py-2 text-xs", tone === "warn" ? "bg-amber-500/10 text-amber-800 dark:text-amber-200" : "bg-[hsl(var(--foreground)/0.04)] text-[hsl(var(--muted-foreground))]")}>
      <Icon size={13} className="mt-0.5 shrink-0" aria-hidden /> <span className="min-w-0">{children}</span>
    </p>
  );
}


// Everything the card shows, as Markdown: what was searched, every record and file found (with where it matched, the
// recognized-text snippet and a link), so copying or downloading gives the result and not just its title.
function searchMarkdown({ q, scope, fileKind, groups, hits, moduleName }) {
  if (!groups.length && !hits.length) return "";
  const abs = (path) => `${window.location.origin}${path}`;
  const clean = (t) => String(t ?? "").replace(/\s+/g, " ").trim();
  const out = [`# Búsqueda de «${q}»${SCOPE_TEXT[scope]}${fileKind ? ` (solo ${KIND_LABEL[fileKind]})` : ""}`, `_${new Date().toLocaleString("es-MX", { dateStyle: "medium", timeStyle: "short" })}_`];
  for (const g of groups) {
    out.push("", `## ${g.label}${g.total > g.items.length ? ` (${g.items.length} de ${g.total})` : ""}`);
    for (const it of g.items) out.push(`- [**${clean(it.title)}**](${abs(it.target)})${it.subtitle ? ` — ${clean(it.subtitle)}` : ""}${it.matchedIn ? ` · coincide en: ${it.matchedIn}` : ""}`);
  }
  if (hits.length) {
    out.push("", `## Archivos (${hits.length})`);
    for (const f of hits) {
      const m = f.contentMatch;
      const owners = fileOwnerLinks(f);
      const origin = !f.moduleKey || f.moduleKey === "runly.files" ? "Archivos" : `Adjunto en ${moduleName(f.moduleKey)}`;
      out.push(`- [**${clean(f.originalName) || "Documento"}**](${abs(owners.length === 1 ? owners[0].path : fileTarget(f.id, m ? q : ""))}) — ${[origin, m ? (m.source === "ocr" ? "OCR" : "Contenido") : "Nombre", m?.reference || (m?.page != null ? `página ${m.page}` : null), day(f.updatedAt ?? f.createdAt)].filter(Boolean).join(" · ")}`);
      if (m?.snippet) out.push(`  > ${clean(m.snippet)}`);
      for (const o of owners) out.push(`  - ${o.label}: ${abs(o.path)}`);
    }
  }
  return out.join("\n");
}

function SearchResults({ recipe, message }) {
  const { session } = useAuth();
  const token = session?.access_token;
  const { activeCompanyId } = useActiveCompany();
  const { availableModules } = useRuntimeModules();
  const moduleName = useCallback((key) => availableModules.find((m) => m.key === key)?.name ?? key, [availableModules]);
  const [viewing, setViewing] = useState(null);
  const thumbResolver = useMemo(() => createUrlBatcher(async (ids, variant) => (await runly.files.batchSignedUrls(ids, token, { variant }).catch(() => null))?.data ?? {}), [token, activeCompanyId]);
  const { q, scope, fileKind, match } = recipe;
  const navigate = useNavigate();
  const base = ["home-search", activeCompanyId, q, scope, fileKind];

  const records = useQuery({
    queryKey: [...base, "records"],
    enabled: Boolean(token) && wantsRecords(scope) && !fileKind,
    queryFn: ({ signal }) => runly.search.global(q, { limit: 8, module: scope === "inventory" ? "runly.inventory" : undefined, signal }, token),
    staleTime: 60_000,
  });
  const files = useInfiniteQuery({
    queryKey: [...base, "files"],
    enabled: Boolean(token) && wantsFiles(scope),
    initialPageParam: null,
    queryFn: ({ pageParam, signal }) => runly.contentIntelligence.search({ q, searchIn: scope === "content" ? "content" : "all", kind: fileKind ?? undefined, limit: FILE_PAGE, cursor: pageParam ?? undefined }, token, signal),
    getNextPageParam: (last) => last?.nextCursor ?? undefined,
    staleTime: 60_000,
  });

  // The federated search lists files by name too; the content search already covers them (with their match).
  const groups = (records.data?.groups ?? []).filter((g) => g.source !== "files" || !wantsFiles(scope));
  const firstPage = files.data?.pages?.[0];
  const hits = (files.data?.pages ?? []).flatMap((p) => p?.data ?? []);
  const disabled = firstPage?.state === "disabled";
  const filesDenied = [401, 403].includes(files.error?.status);
  const loading = records.isLoading || files.isLoading;
  const markdown = useMemo(() => searchMarkdown({ q, scope, fileKind, groups, hits, moduleName }), [q, scope, fileKind, groups, hits, moduleName]);
  const conv = useHomeConversationContext();
  const empty = !loading && !groups.length && !hits.length && !records.isError && !files.isError;

  return (
    <div className="w-full space-y-3">
      {loading && <p className="flex items-center gap-2 px-1 text-xs text-[hsl(var(--muted-foreground))]"><Loader2 size={13} className="animate-spin" aria-hidden /> Buscando...</p>}
      {records.data?.fallback && <Notice>Sin resultados en inventario; estos son de otros módulos.</Notice>}
      {groups.map((g) => <RecordGroup key={`${g.source}:${g.moduleKey}`} group={g} q={q} match={match} />)}
      {hits.length > 0 && (
        <div>
          <p className="px-2.5 pb-1 text-[11px] font-medium text-[hsl(var(--muted-foreground))]">Archivos</p>
          <ul>{hits.map((f) => <FileHit key={f.id} file={f} onOpen={setViewing} moduleName={moduleName} q={q} thumbResolver={thumbResolver} />)}</ul>
          {files.hasNextPage && (
            <Button type="button" variant="ghost" size="sm" className="gap-1.5" disabled={files.isFetchingNextPage} onClick={() => files.fetchNextPage()}>
              {files.isFetchingNextPage && <Loader2 size={13} className="animate-spin" aria-hidden />} Ver más archivos
            </Button>
          )}
        </div>
      )}
      {empty && !disabled && <Notice icon={SearchX}>Sin resultados para «{q}»{SCOPE_TEXT[scope]}{fileKind ? ` (solo ${KIND_LABEL[fileKind]})` : ""}.</Notice>}
      {disabled && wantsFiles(scope) && <Notice>La búsqueda dentro del texto de los archivos está desactivada en esta empresa; solo se buscó por nombre{wantsRecords(scope) ? " y en los módulos" : ""}. Un administrador la activa en Configuración, Archivos y OCR, «Buscar en el texto reconocido».</Notice>}
      {firstPage?.pendingProcessing && <Notice tone="warn">Hay archivos que todavía se están procesando; su contenido aún no aparece en la búsqueda.</Notice>}
      {filesDenied && <Notice icon={Lock}>No tienes permiso para buscar en archivos. Esto no significa que no existan.</Notice>}
      {files.isError && !filesDenied && <Notice tone="warn">No se pudo buscar en archivos (índice no disponible). <button type="button" className="font-medium underline" onClick={() => files.refetch()}>Reintentar</button></Notice>}
      {records.isError && <Notice tone="warn">No se pudo buscar en los módulos. <button type="button" className="font-medium underline" onClick={() => records.refetch()}>Reintentar</button></Notice>}
      {markdown && !loading && (
        <MessageActions
          className="[@media(hover:hover)]:opacity-100"
          text={markdown}
          markdown
          fileName="busqueda"
          onReply={conv?.onReply && message ? () => conv.onReply({ messageId: message.id, author: "runly", kind: "search", excerpt: message.body.slice(0, 140) }) : null}
        />
      )}
      {viewing && (
        <Suspense fallback={null}>
          <FilesContentViewer
            key={`${session?.user?.id}|${activeCompanyId}`}
            initialQuery={viewing.contentMatch ? q : ""}
            initialSidePanelOpen={viewing.contentMatch ? true : null}
            open
            onOpenChange={(o) => { if (!o) setViewing(null); }}
            files={[viewing]}
            activeIndex={0}
            onIndexChange={() => {}}
            fileLinks={(f) => {
              const go = (path) => { setViewing(null); navigate(path); };
              return [
                ...fileOwnerLinks(f).map((o, i) => ({ key: `record-${i}`, label: o.label, icon: ExternalLink, onSelect: () => go(o.path) })),
                { key: "files", label: "Ver en Archivos", icon: FolderOpen, onSelect: () => go(fileTarget(f.id, f.contentMatch ? q : "")) },
              ];
            }}
            onResolveSignedUrl={async (f) => (await runly.files.getSignedUrl(f.id, token).catch(() => null))?.data?.signedUrl ?? null}
            onResolveImageVariant={async (f, variant) => (await runly.files.getSignedUrl(f.id, token, { variant }).catch(() => null))?.data?.signedUrl ?? null}
          />
        </Suspense>
      )}
    </div>
  );
}

export function SearchMessage({ message, onSend }) {
  const home = message.home;
  const recipe = { q: home.q, scope: home.scope ?? "all", fileKind: home.fileKind ?? null, match: home.match ?? null };
  const [open, setOpen] = useState(() => isFreshReply(message.clientKey));
  const send = (next) => onSend({ text: `Buscar «${next.q}»${SCOPE_TEXT[next.scope]}${next.fileKind ? `, solo ${KIND_LABEL[next.fileKind]}` : ""}`, user: { kind: "search", ...next } });
  return (
    <div className="fluid-glass w-full rounded-[1.5rem] p-3 md:p-4">
      <div className="flex flex-wrap items-center gap-2 px-1 text-xs text-[hsl(var(--muted-foreground))]">
        <OriginBadge origin="runly" /> <Search size={12} aria-hidden /> <span className="min-w-0 truncate">{message.body}</span>
        {recipe.fileKind && (
          <button type="button" onClick={() => send({ ...recipe, fileKind: null })} className="flex cursor-pointer items-center gap-1 rounded-full bg-(--brand-primary)/10 px-2 py-0.5 font-medium text-[hsl(var(--foreground))]" aria-label={`Quitar el filtro ${KIND_LABEL[recipe.fileKind]}`}>
            Solo {KIND_LABEL[recipe.fileKind]} <X size={11} aria-hidden />
          </button>
        )}
      </div>
      {/* Compact scope chips: one row that scrolls sideways on narrow screens instead of squeezing the labels. */}
      <div role="radiogroup" aria-label="Buscar en" className="mt-2 flex gap-1 overflow-x-auto pb-0.5" style={{ scrollbarWidth: "none" }}>
        {SCOPES.map((o) => {
          const active = o.value === recipe.scope;
          return (
            <button
              key={o.value}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => !active && send({ ...recipe, scope: o.value, fileKind: wantsFiles(o.value) ? recipe.fileKind : null })}
              className={cn("h-8 shrink-0 cursor-pointer rounded-full px-3 text-xs font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-(--brand-primary)/50",
                active ? "bg-(--brand-primary)/12 text-[hsl(var(--foreground))]" : "text-[hsl(var(--muted-foreground))] hover:bg-[hsl(var(--foreground)/0.05)] hover:text-[hsl(var(--foreground))]")}
            >
              {o.label}
            </button>
          );
        })}
      </div>
      <div className="mt-3">
        {open ? <SearchResults recipe={recipe} message={message} /> : (
          <Button type="button" variant="outline" size="sm" onClick={() => setOpen(true)}>Ver resultados actuales</Button>
        )}
      </div>
    </div>
  );
}
