// Home composer: the Home's search box. It runs the same resolver as Ctrl+K
// (useCommandEngine) and, while mounted, Ctrl+K / Cmd+K, the top bar search and
// "/" focus it instead of opening the palette over it.
// variant "hero": desktop, results open below. variant "dock": phones, results open above.
import { useEffect, useId, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { useNavigate } from "react-router-dom";
import { Info, Loader2, Search, SearchX, Sparkles, WifiOff, X } from "lucide-react";
import { ErrorState, ModuleNavIcon, cn } from "@runly/ui";
import { useCommandStore } from "../../stores/command";
import { useCommandEngine } from "../../lib/useCommandEngine";
import { isTypingTarget } from "../../lib/homeViews";
import { glassTileStyle, itemAccent } from "../../lib/paletteAccent";
import { openMiraiSidebar } from "../../modules/runly.chat/lib/miraiPageContext";
import { SPRING_SNAP, panelPop } from "../../lib/motion";
import { ModuleIcon } from "../../components/ModuleCard";
import { ScopeChip } from "../../components/ScopeChip";

const PREFIXES = [
  { prefix: "/", label: "Comandos" },
  { prefix: "@", label: "Menciones" },
  { prefix: "#", label: "Registros" },
  { prefix: ">", label: "Acciones" },
  { prefix: "?", label: "Ayuda" },
];

// Rows animate only when they mount: a row that survives the next keystroke keeps
// its key and never replays. `delay` staggers the first batch after opening.
function ResultRow({ item, id, selected, onRun, onHover, highlightId, delay }) {
  return (
    <div
      id={id}
      role="option"
      aria-selected={selected}
      aria-disabled={item.blocked || undefined}
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => onRun(item)}
      onMouseMove={selected ? undefined : onHover}
      style={delay ? { animationDelay: `${delay}ms` } : undefined}
      className={cn(
        "relative isolate flex min-h-11 items-center gap-3 rounded-md px-2.5 py-2 text-left",
        "motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-top-1 motion-safe:duration-150",
        item.blocked ? "cursor-not-allowed opacity-40" : "cursor-pointer",
      )}
    >
      {/* One highlight per list that glides to the selected row (keyboard and pointer). */}
      {selected && !item.blocked && (
        <motion.span layoutId={highlightId} transition={SPRING_SNAP} aria-hidden className="absolute inset-0 -z-10 rounded-md bg-(--brand-primary)/12" />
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
    </div>
  );
}

// onActiveChange(true) while the box has text: the Home steps its greeting aside for the results.
// onOpenChange(open): the results panel opened or closed (the phone dock suspends floating launchers).
export function HomeComposer({ variant = "hero", className, onActiveChange, onOpenChange }) {
  const navigate = useNavigate();
  const listId = useId();
  const inputRef = useRef(null);
  const rootRef = useRef(null);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const engine = useCommandEngine({ query, active: open });
  const { modeMeta, trimmedQuery, searching, searchingContent, error, retry, showEmpty, notice, scopeModule, clearScope } = engine;
  const dock = variant === "dock";

  // An empty query shows the prefix hints and the palette recents, not the whole catalog.
  const sections = !trimmedQuery && !modeMeta && !scopeModule ? engine.sections.filter((s) => s.id === "recent") : engine.sections;
  const flat = sections.flatMap((s) => s.items);
  const hasPanel = open;

  const focusComposer = useRef(() => {});
  focusComposer.current = () => {
    inputRef.current?.focus();
    setOpen(true);
  };

  // Ctrl+K / top bar / corner menu focus this composer while it is on screen.
  useEffect(() => {
    useCommandStore.getState().setHomeFocus(() => focusComposer.current());
    return () => useCommandStore.getState().setHomeFocus(null);
  }, []);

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
    if (engine.runItem(item, { navigate, setQuery }) === "keep") return;
    setQuery("");
    clearScope();
    setOpen(false);
    inputRef.current?.blur();
  }

  function setPrefix(prefix) {
    setQuery(prefix);
    focusComposer.current();
  }

  function onKeyDown(e) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setOpen(true);
      setSelectedIndex((i) => Math.min(i + 1, flat.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setSelectedIndex((i) => Math.max(i - 1, 0));
    } else if (e.key === "Enter") {
      if (flat[selectedIndex]) {
        e.preventDefault();
        runItem(flat[selectedIndex]);
      }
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
      {...panelPop(dock)}
      style={{ transformOrigin: dock ? "bottom center" : "top center" }}
      onMouseDown={(e) => e.preventDefault()}
      className={cn(
        "absolute inset-x-0 z-40 flex flex-col overflow-hidden rounded-lg",
        // Phones: opaque, it sits over the page content. Desktop: glass over the plain Home background.
        dock
          ? "bottom-full mb-2 max-h-[calc(var(--shell-viewport-height,100dvh)-13rem)] border border-[hsl(var(--border))] bg-[hsl(var(--card))] shadow-[0_-12px_32px_-16px_rgb(0_0_0/0.35)]"
          : "glass-floating top-full mt-2 max-h-[calc(100dvh-20rem)]",
      )}
    >
      {(modeMeta || notice || searching || searchingContent) && (
        <div className="flex shrink-0 items-center gap-2 border-b border-[hsl(var(--border))] px-3 py-2 text-xs text-[hsl(var(--muted-foreground))]">
          {searching || searchingContent ? <Loader2 size={13} className="animate-spin" aria-hidden /> : <Info size={13} aria-hidden />}
          <span className="min-w-0 truncate" aria-live="polite">
            {searching ? "Buscando..." : searchingContent ? "Buscando también dentro de los documentos..." : modeMeta ? `Buscando solo ${modeMeta.hint}. Borra «${modeMeta.prefix}» para volver a todo.` : notice}
          </span>
        </div>
      )}
      <div id={listId} role="listbox" aria-label="Resultados" className="min-h-0 overflow-y-auto overscroll-contain p-1.5">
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
            <p className={cn("text-[11px] font-medium text-[hsl(var(--muted-foreground))]", dock && "pb-2")}>
              {dock ? "Escribe para buscar en tus módulos y registros, o empieza con" : "Escribe para buscar en tus módulos y registros. Enter abre el resultado marcado."}
            </p>
            {dock && <div className="flex flex-wrap gap-1.5">
              {PREFIXES.map((p) => (
                <button key={p.prefix} type="button" onClick={() => setPrefix(p.prefix)} className="flex min-h-9 cursor-pointer items-center gap-1.5 rounded-md border border-[hsl(var(--border))] px-2.5 text-xs text-[hsl(var(--foreground))] transition-colors hover:bg-[hsl(var(--muted))]">
                  <kbd className="font-mono text-[11px] text-[hsl(var(--muted-foreground))]">{p.prefix}</kbd>
                  {p.label}
                </button>
              ))}
            </div>}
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
      {dock && panel}
      <div
        className={cn(
          "group/composer relative border bg-[hsl(var(--card))] transition-[border-color,box-shadow,background-color] duration-200 ease-out",
          "border-[hsl(var(--border))] hover:border-[hsl(var(--foreground)/0.18)] focus-within:border-(--brand-primary)/50 focus-within:hover:border-(--brand-primary)/50",
          hasText && "border-(--brand-primary)/40",
          dock
            ? "rounded-lg shadow-[0_8px_24px_-12px_rgb(0_0_0/0.25)]"
            : "rounded-lg shadow-[0_1px_2px_rgb(0_0_0/0.04),0_12px_32px_-18px_rgb(0_0_0/0.22)] focus-within:shadow-[0_0_0_4px_color-mix(in_srgb,var(--brand-primary)_14%,transparent),0_12px_32px_-18px_rgb(0_0_0/0.22)]",
        )}
      >
        <div className={cn("flex items-center gap-3", dock ? "px-3" : "px-4 pt-1")}>
          <span className="relative flex h-5 w-5 shrink-0 items-center justify-center text-[hsl(var(--muted-foreground))] transition-colors duration-150 group-focus-within/composer:text-(--brand-primary)" aria-hidden>
            <Search size={dock ? 18 : 20} className={cn("absolute transition-[opacity,transform] duration-150", searching ? "scale-75 opacity-0" : "opacity-100")} />
            <Loader2 size={dock ? 17 : 19} className={cn("absolute animate-spin transition-opacity duration-150", searching ? "opacity-100" : "opacity-0")} />
          </span>
          <ScopeChip module={scopeModule} onRemove={() => { clearScope(); inputRef.current?.focus(); }} />
          <input
            ref={inputRef}
            role="combobox"
            aria-expanded={hasPanel}
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={activeId}
            aria-label="Buscar o ir a cualquier parte de Runly"
            type="text"
            inputMode="search"
            enterKeyHint="go"
            autoComplete="off"
            spellCheck={false}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setOpen(true);
            }}
            onFocus={() => setOpen(true)}
            onKeyDown={onKeyDown}
            placeholder={dock ? "Busca o ve a cualquier parte..." : "Busca una persona, un registro, un folio o una aplicación..."}
            className={cn(
              "min-w-0 flex-1 bg-transparent text-[hsl(var(--foreground))] outline-none placeholder:text-[hsl(var(--muted-foreground))]",
              dock ? "h-12 text-base" : "h-14 text-[17px]",
            )}
          />
          {query && (
            <button
              type="button"
              aria-label="Limpiar"
              onClick={() => {
                setQuery("");
                inputRef.current?.focus();
              }}
              className="flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-md text-[hsl(var(--muted-foreground))] hover:bg-[hsl(var(--muted))] hover:text-[hsl(var(--foreground))]"
            >
              <X size={16} />
            </button>
          )}
          {dock && engine.miraiAvailable && (
            <button type="button" aria-label="Abrir MirAI" title="Abrir MirAI" onClick={() => openMiraiSidebar()} className="flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-md text-(--brand-primary) hover:bg-(--brand-primary)/10">
              <Sparkles size={18} aria-hidden />
            </button>
          )}
        </div>
        {!dock && (
          <div className="flex items-center gap-1 border-t border-[hsl(var(--border))]/70 px-2.5 py-2">
            {PREFIXES.slice(0, 3).map((p) => (
              <button key={p.prefix} type="button" onClick={() => setPrefix(p.prefix)} className="flex h-8 cursor-pointer items-center gap-1.5 rounded-md px-2 text-xs text-[hsl(var(--muted-foreground))] transition-colors hover:bg-[hsl(var(--muted))] hover:text-[hsl(var(--foreground))]">
                <kbd className="font-mono text-[11px]">{p.prefix}</kbd>
                {p.label}
              </button>
            ))}
            <span className="ml-auto flex items-center gap-2">
              {engine.miraiAvailable && (
                <button type="button" onClick={() => openMiraiSidebar()} className="flex h-8 cursor-pointer items-center gap-1.5 rounded-md px-2.5 text-xs font-medium text-(--brand-primary) transition-colors hover:bg-(--brand-primary)/10">
                  <Sparkles size={14} aria-hidden /> Preguntar a MirAI
                </button>
              )}
              <kbd className="hidden rounded border border-[hsl(var(--border))] px-1.5 py-0.5 font-mono text-[10px] text-[hsl(var(--muted-foreground))] lg:inline">Ctrl K</kbd>
            </span>
          </div>
        )}
      </div>
      {!dock && panel}
    </div>
  );
}
