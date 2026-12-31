// Home composer: the Home's search box. It runs the same resolver as Ctrl+K
// (useCommandEngine) and, while mounted, Ctrl+K / Cmd+K, the top bar search and
// "/" focus it instead of opening the palette over it.
// variant "hero": desktop, results open below. variant "dock": phones, results open above.
// MirAI mode (H4): entered with the MirAI button, by choosing MirAI in the results,
// or by starting the text with "@MirAI ". It runs no search and calls nothing until
// the person sends; leaving it keeps the text. onMiraiSend(text) starts the chat.
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { useNavigate } from "react-router-dom";
import { ArrowUp, Info, Loader2, Paperclip, Search, SearchX, WifiOff, X } from "lucide-react";
import { ErrorState, MiraiAvatar, ModuleNavIcon, cn } from "@runly/ui";
import { useCommandStore } from "../../stores/command";
import { useCommandEngine } from "../../lib/useCommandEngine";
import { isTypingTarget } from "../../lib/homeViews";
import { glassTileStyle, itemAccent } from "../../lib/paletteAccent";
import { SPRING_SNAP, panelPop } from "../../lib/motion";
import { ModuleIcon } from "../../components/ModuleCard";
import { ScopeChip } from "../../components/ScopeChip";
import { FileTypeIcon, fileTypeStyle } from "../../components/FileTypeIcon";
import { ACCEPT, kindOf, pastedFiles } from "../../lib/universal/query/attachments";
import { rowClick, rowHref } from "../../lib/universal/rowLink";
import { recordRefOf } from "../../lib/universal/recordSources";
import { parseSearch, parseSearchRefinement, refineSearch } from "../../lib/universal/query/search";

const PREFIXES = [
  { prefix: "/", label: "Comandos" },
  { prefix: "@", label: "Menciones" },
  { prefix: "#", label: "Registros" },
  { prefix: ">", label: "Acciones" },
  { prefix: "?", label: "Ayuda" },
];

// An attached file as it will be recognized: a thumbnail for images, the app icon (sheet / document) otherwise.
function AttachmentChip({ file, onRemove }) {
  const kind = kindOf(file.name);
  const [broken, setBroken] = useState(false);
  const url = useMemo(() => (kind === "image" ? URL.createObjectURL(file) : null), [file, kind]);
  useEffect(() => () => url && URL.revokeObjectURL(url), [url]);
  return (
    <span className="fluid-pill flex h-11 max-w-48 shrink-0 items-center gap-2 rounded-xl py-1 pl-1 pr-1.5 text-xs">
      {url && !broken ? (
        <img src={url} alt="" onError={() => setBroken(true)} className="h-9 w-9 shrink-0 rounded-lg object-cover" />
      ) : (
        <span className={cn("flex h-9 w-9 shrink-0 items-center justify-center rounded-lg", fileTypeStyle(file.type, file.name).tile)}>
          <FileTypeIcon mimeType={file.type} name={file.name} size={17} />
        </span>
      )}
      <span className="min-w-0 truncate font-medium text-[hsl(var(--foreground))]">{file.name}</span>
      {onRemove && (
        <button type="button" aria-label={`Quitar ${file.name}`} onClick={onRemove} className="flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-full text-[hsl(var(--muted-foreground))] hover:bg-[hsl(var(--foreground)/0.08)] hover:text-[hsl(var(--foreground))]">
          <X size={12} aria-hidden />
        </button>
      )}
    </span>
  );
}

// Rows animate only when they mount: a row that survives the next keystroke keeps
// its key and never replays. `delay` staggers the first batch after opening.
function ResultRow({ item, id, selected, onRun, onHover, highlightId, delay }) {
  const href = rowHref(item);
  const Row = href ? "a" : "div";
  return (
    <Row
      id={id}
      role="option"
      aria-selected={selected}
      aria-disabled={item.blocked || undefined}
      {...(href ? { href, tabIndex: -1, draggable: false } : {})}
      onMouseDown={(e) => e.preventDefault()}
      onClick={href ? rowClick(() => onRun(item)) : () => onRun(item)}
      onMouseMove={selected ? undefined : onHover}
      style={delay ? { animationDelay: `${delay}ms` } : undefined}
      className={cn(
        "relative isolate flex min-h-11 items-center gap-3 rounded-xl px-2.5 py-2 text-left",
        "motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-top-1 motion-safe:duration-150",
        item.blocked ? "cursor-not-allowed opacity-40" : "cursor-pointer",
      )}
    >
      {/* One highlight per list that glides to the selected row (keyboard and pointer). */}
      {selected && !item.blocked && (
        <motion.span layoutId={highlightId} transition={SPRING_SNAP} aria-hidden className="fluid-pill absolute inset-0 -z-10 rounded-xl" />
      )}
      {item.kind === "module" && !item.blocked ? (
        <ModuleIcon module={item.module} size="sm" />
      ) : (
        <span
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md"
          style={item.blocked ? { backgroundColor: "hsl(var(--muted))" } : glassTileStyle(itemAccent(item))}
        >
          {item.blocked ? <WifiOff size={14} className="text-[hsl(var(--muted-foreground))]" /> : <ModuleNavIcon name={item.icon} size={15} />}
        </span>
      )}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium text-[hsl(var(--foreground))]">{item.title}</span>
        {item.subtitle && <span className="block truncate text-xs text-[hsl(var(--muted-foreground))]">{item.subtitle}</span>}
        {item.matchedIn && <span className="block truncate text-[11px] italic text-[hsl(var(--muted-foreground))]">Coincide en: {item.matchedIn}</span>}
      </span>
      {item.badge && (
        <span title={item.badgeLabel ?? undefined} className="max-w-36 shrink-0 truncate rounded px-2 py-0.5 font-mono text-[11px] font-semibold" style={glassTileStyle(itemAccent(item))}>
          {item.badge}
        </span>
      )}
    </Row>
  );
}

// onActiveChange(true) while the box has text: the Home steps its greeting aside for the results.
// onOpenChange(open): the results panel opened or closed (the phone dock suspends floating launchers).
// Only a leading, explicit "@MirAI " switches modes; the word elsewhere is plain text.
const MIRAI_PREFIX = /^@mirai\s+/i;

// onQuery(query, text) (Home 2.1): a deterministic query row was chosen; queryPlan is the plan on screen
// (continuations like "solo Cisco" change it). Without onQuery the composer offers no query rows.
// onAttach(files) (Home 2.1 Q3): attach button, pasted files. It does not depend on MirAI.
// Block E: onSearch(recipe, text) runs a deterministic search turn (records + the existing file index, no model).
// Explicit phrasing ("busca ...", "documentos que mencionen ...") puts the row first, so Enter searches; any other text
// gets it last. lastSearch: the recipe on screen, for "solo las imágenes".
const SEARCH_SCOPE_TEXT = { all: "en registros y archivos", modules: "en módulos", inventory: "en inventario", files: "en archivos", content: "en el contenido de archivos" };
const MATCH_TEXT = { prefix: "Que empiece así, ", suffix: "Que termine así, ", contains: "Que lo contenga, " };
function searchRow(recipe, refine) {
  return {
    key: `home-search:${recipe.scope}:${recipe.fileKind ?? ""}:${recipe.q}`, kind: "intent", title: `Buscar «${recipe.q.length > 60 ? `${recipe.q.slice(0, 57)}...` : recipe.q}»`,
    subtitle: refine ? `Afinar la búsqueda anterior ${SEARCH_SCOPE_TEXT[recipe.scope]}` : `${MATCH_TEXT[recipe.match] ?? ""}${MATCH_TEXT[recipe.match] ? SEARCH_SCOPE_TEXT[recipe.scope] : `${SEARCH_SCOPE_TEXT[recipe.scope][0].toUpperCase()}${SEARCH_SCOPE_TEXT[recipe.scope].slice(1)}`}, sin IA`,
    keywords: [], icon: "Search", action: { type: "home-search", recipe }, target: null, blocked: false,
  };
}
function withSearchRow(sections, text, lastSearch) {
  if (!text || /^[/@#>?]/.test(text)) return sections;
  const change = lastSearch ? parseSearchRefinement(text) : null;
  const explicit = change ? refineSearch(lastSearch, change) : parseSearch(text);
  if (explicit) return [{ id: "home-search", title: "Buscar", items: [searchRow(explicit, Boolean(change))] }, ...sections];
  if (text.length < 2) return sections;
  return [...sections, { id: "home-search", title: "Buscar", items: [searchRow({ q: text.slice(0, 200), scope: "all", fileKind: null }, false)] }];
}

export function HomeComposer({ variant = "hero", className, onActiveChange, onOpenChange, onMiraiSend, onQuery, queryPlan = null, onAttach, attachments = [], onRemoveAttachment, opensUp = false, focusOnMount = false, onRecord, onSearch, lastSearch = null }) {
  const navigate = useNavigate();
  const listId = useId();
  const inputRef = useRef(null);
  const fileRef = useRef(null);
  const rootRef = useRef(null);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [miraiMode, setMiraiMode] = useState(false);
  const wrapRef = useRef(null);
  const engine = useCommandEngine({ query, active: open && !miraiMode, analytics: onQuery ? { current: queryPlan, onQuery } : null, inConversation: focusOnMount });
  const { modeMeta, trimmedQuery, searching, searchingContent, error, retry, showEmpty, notice, scopeModule, clearScope } = engine;
  const dock = variant === "dock";
  // The dock always opens its results above; a desktop composer pinned to the bottom (a conversation) does too.
  const up = dock || opensUp;
  // The text box grows with what is typed, up to 5 lines (24px each), then scrolls. The wrapper animates its height.
  const padY = dock ? 12 : 18;
  const baseH = 24 + padY * 2;
  const maxH = 24 * 5 + padY * 2;
  const [boxH, setBoxH] = useState(baseH);
  const measure = () => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    const next = Math.max(baseH, Math.min(el.scrollHeight, maxH));
    el.style.height = "";
    el.style.overflowY = el.scrollHeight > maxH ? "auto" : "hidden";
    setBoxH(next);
  };

  // An empty query shows the prefix hints and the palette recents, not the whole catalog.
  const baseSections = !trimmedQuery && !modeMeta && !scopeModule ? engine.sections.filter((s) => s.id === "recent") : engine.sections;
  const sections = useMemo(() => withSearchRow(baseSections, onSearch && !modeMeta && !scopeModule ? trimmedQuery : "", lastSearch), [baseSections, onSearch, modeMeta, scopeModule, trimmedQuery, lastSearch]);
  const flat = sections.flatMap((s) => s.items);
  const canMirai = engine.miraiAvailable && Boolean(onMiraiSend);
  const mirai = miraiMode && canMirai;
  const hasPanel = open && !mirai;

  function enterMirai(text) {
    setMiraiMode(true);
    setQuery(text);
    clearScope();
    inputRef.current?.focus();
  }
  function leaveMirai() {
    setMiraiMode(false);
    inputRef.current?.focus();
  }
  function sendMirai() {
    const text = query.trim();
    if (!text) return;
    onMiraiSend(text);
    setQuery("");
    setMiraiMode(false);
    setOpen(false);
    inputRef.current?.blur();
  }

  const focusComposer = useRef(() => {});
  focusComposer.current = () => {
    inputRef.current?.focus();
    setOpen(true);
  };

  // Ctrl+K / top bar / corner menu focus this composer while it is on screen.
  useEffect(() => {
    // The composer leaving (it may still be on screen for a moment while Home changes mode) must not clear the new one's.
    const focusMine = () => focusComposer.current();
    useCommandStore.getState().setHomeFocus(focusMine);
    return () => { if (useCommandStore.getState().homeFocus === focusMine) useCommandStore.getState().setHomeFocus(null); };
  }, []);

  // CX13: the composer of a conversation takes focus when it appears (the one of the Inicio unmounted), without opening
  // the results panel over the answer that is arriving.
  const quietFocus = useRef(false);
  useEffect(() => {
    if (!focusOnMount) return;
    quietFocus.current = true;
    inputRef.current?.focus({ preventScroll: true });
    quietFocus.current = false;
  }, [focusOnMount]);

  // "/" from anywhere on Home (not while typing elsewhere) focuses the composer.
  useEffect(() => {
    function onKeyDown(e) {
      if (e.key !== "/" || e.ctrlKey || e.metaKey || e.altKey) return;
      if (isTypingTarget(document.activeElement)) return;
      e.preventDefault();
      focusComposer.current();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => setSelectedIndex(0), [flat.length, query]);

  useLayoutEffect(measure, [query, dock, miraiMode]);
  useEffect(() => {
    if (!wrapRef.current || typeof ResizeObserver === "undefined") return undefined;
    const ro = new ResizeObserver(measure);
    ro.observe(wrapRef.current);
    return () => ro.disconnect();
  }, [dock]);

  const hasText = query.trim().length > 0;
  useEffect(() => onActiveChange?.(hasText), [hasText, onActiveChange]);
  useEffect(() => onOpenChange?.(open), [open, onOpenChange]);

  // Rows rendered right after the panel opens enter in a short cascade; later rows just fade in.
  const openedAt = useRef(0);
  useEffect(() => {
    if (open) openedAt.current = performance.now();
  }, [open]);
  const cascade = performance.now() - openedAt.current < 260;

  useEffect(() => {
    rootRef.current?.querySelector(`[data-idx="${selectedIndex}"]`)?.scrollIntoView({ block: "nearest" });
  }, [selectedIndex]);

  function runItem(item) {
    if (item.action?.type === "home-search") {
      onSearch(item.action.recipe, query.trim());
      setQuery("");
      clearScope();
      setOpen(false);
      if (!focusOnMount) inputRef.current?.blur(); // the conversation composer keeps focus for the next message
      return;
    }
    // "Continuar con MirAI": the sentence is sent as it is, in this same Home conversation (no navigation).
    if (item.kind === "mirai-ask" && canMirai) {
      onMiraiSend(item.text);
      setQuery("");
      clearScope();
      setOpen(false);
      if (!focusOnMount) inputRef.current?.blur();
      return;
    }
    // Choosing MirAI in the results switches the composer to MirAI mode instead of opening the side panel.
    if (item.action?.type === "mirai" && canMirai) {
      // A guided starter ("Crear una solicitud de compra") opens the conversation right away.
      if (item.action.send && item.text) {
        onMiraiSend(item.text);
        setQuery("");
        clearScope();
        setOpen(false);
        if (!focusOnMount) inputRef.current?.blur();
        return;
      }
      enterMirai(item.text ?? "");
      return;
    }
    // Answers appear here, like a chat: an app with queryable data opens its list, a record opens as a card.
    // Only a fresh pick qualifies (Enter on a module row); the module itself stays one click away in the workspace.
    const source = item.kind === "module" && onQuery && !item.blocked ? engine.homeSources?.find((s) => s.module === item.module?.key && s.ops?.includes("list")) : null;
    const record = onRecord ? recordRefOf(item) : null;
    if (source || record) {
      if (source) onQuery({ plan: { v: 1, module: source.module, entity: source.entity, op: "list", filters: {} }, action: null, format: null, needsDimension: false }, item.title);
      else onRecord({ ...record, title: item.title, subtitle: item.subtitle, target: item.target });
      setQuery("");
      clearScope();
      setOpen(false);
      if (!focusOnMount) inputRef.current?.blur();
      return;
    }
    if (engine.runItem(item, { navigate, setQuery }) === "keep") return;
    setQuery("");
    clearScope();
    setOpen(false);
    if (!focusOnMount) inputRef.current?.blur();
  }

  function setPrefix(prefix) {
    setQuery(prefix);
    focusComposer.current();
  }

  function onKeyDown(e) {
    if (mirai) {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        sendMirai();
      } else if (e.key === "Escape" || (e.key === "Backspace" && !query)) {
        e.preventDefault();
        leaveMirai();
      }
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setOpen(true);
      setSelectedIndex((i) => Math.min(i + 1, flat.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setSelectedIndex((i) => Math.max(i - 1, 0));
    } else if (e.key === "Enter") {
      if (e.shiftKey) return; // Shift+Enter: new line
      e.preventDefault();
      if (flat[selectedIndex]) runItem(flat[selectedIndex]);
    } else if (e.key === "Backspace" && !query && scopeModule) {
      clearScope();
    } else if (e.key === "Escape") {
      if (query) setQuery("");
      else if (scopeModule) clearScope();
      else {
        setOpen(false);
        inputRef.current?.blur();
      }
    }
  }

  const activeId = hasPanel && flat[selectedIndex] ? `${listId}-o${selectedIndex}` : undefined;
  let running = -1;

  const panel = (
    <AnimatePresence>
    {hasPanel && (
    <motion.div
      key="panel"
      {...panelPop(up)}
      style={{ transformOrigin: up ? "bottom center" : "top center" }}
      onMouseDown={(e) => e.preventDefault()}
      className={cn(
        // Same material as the composer: the results grow out of it (scale from its edge).
        // Phones use the denser tint, since the panel sits over page content.
        "fluid-glass absolute inset-x-0 z-40 flex flex-col overflow-hidden rounded-[1.5rem]",
        // Desktop leaves room for the view tabs that float at the top.
        up ? cn("bottom-full mb-2", dock ? "max-h-[calc(var(--shell-viewport-height,100dvh)-13rem)] fluid-glass-strong" : "max-h-[calc(var(--shell-viewport-height,100dvh)-17.5rem)]") : "top-full mt-2 max-h-[calc(100dvh-20rem)]",
      )}
    >
      {(modeMeta || notice || searching || searchingContent) && (
        <div className="flex shrink-0 items-center gap-2 px-4 pb-1 pt-3 text-xs text-[hsl(var(--muted-foreground))]">
          {searching || searchingContent ? <Loader2 size={13} className="animate-spin" aria-hidden /> : <Info size={13} aria-hidden />}
          <span className="min-w-0 truncate" aria-live="polite">
            {searching ? "Buscando..." : searchingContent ? "Buscando también dentro de los documentos..." : modeMeta ? `Buscando solo ${modeMeta.hint}. Borra «${modeMeta.prefix}» para volver a todo.` : notice}
          </span>
        </div>
      )}
      <div id={listId} role="listbox" aria-label="Resultados" className="min-h-0 overflow-y-auto overscroll-contain p-2">
        {error && (
          <ErrorState className="py-5" title="No se pudo buscar" description="Revisa tu conexión e inténtalo de nuevo." showReport={false} onRetry={retry} />
        )}
        {sections.map((section) => (
          <div key={section.id} role="group" aria-label={section.title} className="mb-1 last:mb-0">
            <p className="px-2.5 pb-1 pt-2 text-[11px] font-medium text-[hsl(var(--muted-foreground))]">
              {section.title}
              {section.count != null ? ` · ${section.count}` : ""}
            </p>
            {section.items.map((item) => {
              running += 1;
              const idx = running;
              return (
                <div key={item.key} data-idx={idx}>
                  <ResultRow
                    item={item}
                    id={`${listId}-o${idx}`}
                    selected={idx === selectedIndex}
                    onRun={runItem}
                    onHover={() => setSelectedIndex(idx)}
                    highlightId={`${listId}-hl`}
                    delay={cascade ? Math.min(idx, 8) * 18 : 0}
                  />
                </div>
              );
            })}
          </div>
        ))}
        {!trimmedQuery && !modeMeta && (
          <div className="px-2.5 pb-2 pt-2">
            <p className="pb-2 text-[11px] font-medium text-[hsl(var(--muted-foreground))]">
              Escribe para buscar en tus módulos y registros, o empieza con
            </p>
            <div className="flex flex-wrap gap-1.5">
              {PREFIXES.map((p) => (
                <button key={p.prefix} type="button" onClick={() => setPrefix(p.prefix)} className="fluid-glass flex min-h-9 cursor-pointer items-center gap-1.5 rounded-full px-3 text-xs text-[hsl(var(--foreground))] transition-transform duration-150 active:scale-[0.97]">
                  <kbd className="font-mono text-[11px] text-[hsl(var(--muted-foreground))]">{p.prefix}</kbd>
                  {p.label}
                </button>
              ))}
            </div>
          </div>
        )}
        {trimmedQuery && !searching && !error && flat.length === 0 && (
          <div className="flex items-start gap-3 px-2.5 py-4 text-sm">
            <SearchX size={16} className="mt-0.5 shrink-0 text-[hsl(var(--muted-foreground))]" aria-hidden />
            <span>
              <span className="block font-medium text-[hsl(var(--foreground))]">{showEmpty ? `Sin resultados para «${trimmedQuery}»` : "Sigue escribiendo para buscar"}</span>
              <span className="block text-xs text-[hsl(var(--muted-foreground))]">Usa @ para personas o un módulo, / para comandos y # para folios.</span>
            </span>
          </div>
        )}
      </div>
    </motion.div>
    )}
    </AnimatePresence>
  );

  return (
    <div
      ref={rootRef}
      className={cn("relative", className)}
      onBlur={(e) => {
        if (!rootRef.current?.contains(e.relatedTarget)) setOpen(false);
      }}
    >
      {up && panel}
      <div
        className={cn(
          // Organic floating surface: glass, no drawn border; focus lifts it (see .fluid-composer).
          "fluid-glass fluid-composer group/composer relative",
          mirai && "fluid-composer-mirai",
          dock ? "rounded-full" : "rounded-[1.75rem]",
        )}
      >
        {attachments.length > 0 && (
          <div className={cn("flex gap-2 overflow-x-auto pb-0.5 pt-2.5", dock ? "px-3" : "px-4")} style={{ scrollbarWidth: "none" }}>
            {attachments.map((a) => <AttachmentChip key={a.id} file={a.file} onRemove={onRemoveAttachment ? () => onRemoveAttachment(a.id) : null} />)}
          </div>
        )}
        <div className={cn("flex items-end gap-3", dock ? "pl-4 pr-1.5" : "pl-5 pr-2.5")}>
          <div className={cn("flex shrink-0 items-center gap-3", dock ? "h-12" : "h-[3.75rem]")}>
          <span className={cn("relative flex h-5 w-5 shrink-0 items-center justify-center transition-colors duration-150", mirai && dock && "hidden", mirai ? "text-(--fluid-tint-text)" : "text-[hsl(var(--muted-foreground))] group-focus-within/composer:text-(--brand-primary-text) dark:group-focus-within/composer:text-(--brand-primary-on-dark)")} aria-hidden>
            <Search size={dock ? 18 : 20} className={cn("absolute transition-[opacity,transform] duration-150", searching || mirai ? "scale-75 opacity-0" : "opacity-100")} />
            <span className={cn("absolute inset-0 flex items-center justify-center transition-[opacity,transform] duration-150", mirai ? "opacity-100" : "scale-75 opacity-0")}>
              <MiraiAvatar size={dock ? 22 : 26} animated state={mirai && hasText ? "listening" : "idle"} title="MirAI" />
            </span>
            <Loader2 size={dock ? 17 : 19} className={cn("absolute animate-spin transition-opacity duration-150", searching && !mirai ? "opacity-100" : "opacity-0")} />
          </span>
          {mirai ? (
            <span className="fluid-pill flex h-7 shrink-0 items-center gap-1 rounded-full pl-2.5 pr-1 text-xs font-semibold text-(--fluid-tint-text)">
              MirAI
              <button type="button" aria-label="Salir del modo MirAI" onClick={leaveMirai} className="flex h-5 w-5 cursor-pointer items-center justify-center rounded-full hover:bg-[hsl(var(--foreground)/0.08)]">
                <X size={12} aria-hidden />
              </button>
            </span>
          ) : (
            <ScopeChip module={scopeModule} onRemove={() => { clearScope(); inputRef.current?.focus(); }} />
          )}
          </div>
          <motion.div ref={wrapRef} initial={false} animate={{ height: boxH }} transition={{ duration: 0.16, ease: "easeOut" }} className="min-w-0 flex-1 overflow-hidden">
          <textarea
            ref={inputRef}
            role="combobox"
            aria-expanded={hasPanel}
            aria-description={mirai ? "Modo MirAI: Enter envía la pregunta al asistente" : undefined}
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={activeId}
            aria-label="Buscar o ir a cualquier parte de Runly"
            rows={1}
            inputMode="search"
            enterKeyHint={mirai ? "send" : "go"}
            autoComplete="off"
            spellCheck={false}
            value={query}
            onChange={(e) => {
              const value = e.target.value;
              if (!mirai && canMirai && MIRAI_PREFIX.test(value)) {
                enterMirai(value.replace(MIRAI_PREFIX, ""));
                return;
              }
              setQuery(value);
              setOpen(true);
            }}
            onFocus={() => { if (!quietFocus.current) setOpen(true); }}
            onKeyDown={onKeyDown}
            onPaste={(e) => {
              // Pasted files, screenshots and spreadsheet cells are attached like a drop; plain text stays text.
              const files = onAttach ? pastedFiles(e.clipboardData) : null;
              if (!files) return;
              e.preventDefault();
              onAttach(files);
            }}
            placeholder={mirai ? "Pregunta a MirAI..." : dock ? "Busca o ve a cualquier parte..." : "Busca, escribe o realiza una acción..."}
            className={cn(
              "min-w-0 flex-1 bg-transparent text-[hsl(var(--foreground))] outline-none placeholder:text-[hsl(var(--muted-foreground))]",
              "block h-full w-full resize-none leading-6",
              dock ? "py-3 text-base" : "py-[18px] text-[17px]",
            )}
          />
          </motion.div>
          <div className={cn("flex shrink-0 items-center gap-0.5", dock ? "h-12" : "h-[3.75rem]")}>
          {query && !(mirai && dock) && (
            <button
              type="button"
              aria-label="Limpiar"
              onClick={() => {
                setQuery("");
                inputRef.current?.focus();
              }}
              className="flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-full text-[hsl(var(--muted-foreground))] hover:bg-[hsl(var(--foreground)/0.06)] hover:text-[hsl(var(--foreground))]"
            >
              <X size={16} />
            </button>
          )}
          {!dock && !query && !mirai && (
            <kbd className="hidden shrink-0 rounded-full px-2 py-0.5 font-mono text-[10px] text-[hsl(var(--muted-foreground))] transition-opacity duration-150 group-focus-within/composer:opacity-0 lg:inline">Ctrl K</kbd>
          )}
          {onAttach && !mirai && (
            <>
              <input ref={fileRef} type="file" multiple accept={ACCEPT} className="hidden" tabIndex={-1} aria-hidden onChange={(e) => { onAttach(e.target.files); e.target.value = ""; }} />
              <button
                type="button"
                aria-label="Adjuntar archivo"
                title="Adjuntar archivo (Excel, CSV, PDF, Word, texto o imagen)"
                onClick={() => fileRef.current?.click()}
                className="flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-full text-[hsl(var(--muted-foreground))] transition-[background-color,transform] duration-150 hover:bg-[hsl(var(--foreground)/0.06)] hover:text-[hsl(var(--foreground))] active:scale-[0.94]"
              >
                <Paperclip size={dock ? 18 : 17} aria-hidden />
              </button>
            </>
          )}
          {mirai ? (
            <button
              type="button"
              aria-label="Enviar a MirAI"
              title="Enviar a MirAI"
              disabled={!query.trim()}
              onClick={sendMirai}
              className="flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-full bg-(--fluid-tint-text) text-[hsl(var(--background))] transition-[opacity,transform] duration-150 active:scale-[0.94] disabled:cursor-default disabled:opacity-35"
            >
              <ArrowUp size={18} aria-hidden />
            </button>
          ) : canMirai && (
            <button
              type="button"
              aria-label="Preguntar a MirAI"
              title="Preguntar a MirAI"
              onClick={() => enterMirai(query)}
              className={cn(
                "flex shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-full text-(--brand-primary-text) dark:text-(--brand-primary-on-dark) transition-[background-color,transform] duration-150 hover:bg-(--brand-primary)/10 active:scale-[0.96]",
                dock ? "h-10 w-10" : "h-10 px-3.5 text-sm font-medium",
              )}
            >
              <MiraiAvatar size={dock ? 26 : 24} animated={!dock} title="MirAI" />
              {!dock && <span className="max-sm:sr-only">MirAI</span>}
            </button>
          )}
          </div>
        </div>
      </div>
      {!up && panel}
    </div>
  );
}
