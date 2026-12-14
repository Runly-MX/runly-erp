// Result rows that only navigate render as real links (href), so Ctrl/Cmd+click, middle click, the context menu and
// long-press keep the browser's own behaviour. Rows that run something (intents, commands, MirAI) stay buttons.
const NOT_NAVIGATION = new Set(["query", "mirai-ask", "command", "scope", "costume", "widen", "suggestion", "intent"]);

export function rowHref(item) {
  const t = item?.target;
  if (!t || item.blocked || item.run || item.action || NOT_NAVIGATION.has(item.kind)) return null;
  return typeof t === "string" && t.startsWith("/") ? t : null;
}

// Plain left click runs the row (it may open an in-page card); modified or non-primary clicks are left to the browser.
export function rowClick(run) {
  return (e) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    run();
  };
}
