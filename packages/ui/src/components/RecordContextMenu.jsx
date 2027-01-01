// Right-click (or long press) on a record opens the same actions as its "..." button.
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuLabel, ContextMenuSeparator, ContextMenuTrigger } from "./ContextMenu.jsx";
import { menuIconFor } from "../lib/menu-icons.js";
import { cn } from "../lib/utils.js";

// Links, fields and selected text keep the browser's own menu.
function wantsNativeMenu(event) {
  return Boolean(event.target.closest?.("a,input,textarea")) || Boolean(window.getSelection?.()?.toString());
}

// items: [{ label, icon, onClick, disabled, variant: "destructive" }], as in ActionMenu. One element child.
export function RecordContextMenu({ items = [], title = null, children }) {
  if (!items.length) return children;
  const safe = items.filter((item) => item.variant !== "destructive");
  const danger = items.filter((item) => item.variant === "destructive");
  const renderItem = (item) => {
    const Icon = item.icon ?? menuIconFor(item.label);
    return (
      <ContextMenuItem
        key={item.label}
        disabled={item.disabled}
        onSelect={item.onClick}
        className={cn(item.variant === "destructive" && "text-destructive focus:text-destructive")}
      >
        {Icon ? <Icon aria-hidden="true" className={item.variant === "destructive" ? undefined : "opacity-70"} /> : null}
        <span>{item.label}</span>
      </ContextMenuItem>
    );
  };
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild onContextMenuCapture={(event) => { if (wantsNativeMenu(event)) event.stopPropagation(); }}>
        {children}
      </ContextMenuTrigger>
      <ContextMenuContent className="min-w-56">
        {title ? <ContextMenuLabel className="max-w-64 truncate px-3 pt-2 font-semibold">{title}</ContextMenuLabel> : null}
        {safe.map(renderItem)}
        {safe.length && danger.length ? <ContextMenuSeparator /> : null}
        {danger.map(renderItem)}
      </ContextMenuContent>
    </ContextMenu>
  );
}
