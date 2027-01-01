// One list of entries drives the "..." menu and the right-click menu of a photo.
import { Fragment, useRef } from "react";
import { ArrowLeft, ArrowRight, ChevronsLeft, FileImage, Maximize2, Star, Trash2 } from "lucide-react";
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuLabel, ContextMenuSeparator, ContextMenuTrigger } from "../ContextMenu.jsx";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "../DropdownMenu.jsx";

// `index`/`count` are positions among the movable photos; a null callback hides its entries.
export function photoEntries({ onOpen, coverLabel, onSetCover = null, index = -1, count = 0, onMove = null, onRemove = null }) {
  const moves = onMove && index >= 0;
  return [
    { key: "open", group: 0, label: "Abrir", icon: Maximize2, onSelect: onOpen },
    onSetCover && { key: "cover", group: 0, label: coverLabel, icon: Star, onSelect: onSetCover },
    moves && index > 0 && { key: "before", group: 1, label: "Mover antes", icon: ArrowLeft, onSelect: () => onMove(index - 1) },
    moves && index < count - 1 && { key: "after", group: 1, label: "Mover después", icon: ArrowRight, onSelect: () => onMove(index + 1) },
    moves && index > 0 && { key: "first", group: 1, label: "Mover al inicio", icon: ChevronsLeft, onSelect: () => onMove(0) },
    onRemove && { key: "remove", group: 2, label: "Quitar", icon: Trash2, destructive: true, onSelect: onRemove },
  ].filter(Boolean);
}

function MenuBody({ entries, header, Label, Item, Separator }) {
  const { name, thumbUrl, position, total, coverText } = header;
  return (
    <>
      <Label className="flex items-center gap-2.5 font-normal text-[hsl(var(--foreground))]">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-md bg-[hsl(var(--muted))]">
          {thumbUrl ? <img src={thumbUrl} alt="" className="h-full w-full object-cover" /> : <FileImage className="h-4 w-4" aria-hidden="true" />}
        </span>
        <span className="min-w-0">
          <span className="block max-w-44 truncate text-sm font-medium">{name}</span>
          <span className="block text-xs tabular-nums text-[hsl(var(--muted-foreground))]">
            Foto {position} de {total}
            {coverText ? ` · ${coverText}` : ""}
          </span>
        </span>
      </Label>
      {entries.map((entry, i) => (
        <Fragment key={entry.key}>
          {i === 0 || entries[i - 1].group !== entry.group ? <Separator /> : null}
          <Item onSelect={entry.onSelect} className={entry.destructive ? "text-red-600 focus:text-red-600" : undefined}>
            <entry.icon aria-hidden="true" />
            {entry.label}
          </Item>
        </Fragment>
      ))}
    </>
  );
}

export function PhotoDropdown({ entries, header, children }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{children}</DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-60">
        <MenuBody entries={entries} header={header} Label={DropdownMenuLabel} Item={DropdownMenuItem} Separator={DropdownMenuSeparator} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function PhotoContextMenu({ entries, header, children }) {
  const pointer = useRef("mouse");
  return (
    <ContextMenu>
      {/* Mouse only: on touch the long press starts the drag, and preventDefault
          stops Radix's own long-press menu and the browser's. */}
      <ContextMenuTrigger
        asChild
        onPointerDown={(event) => {
          pointer.current = event.pointerType;
          if (event.pointerType !== "mouse") event.preventDefault();
        }}
        onContextMenu={(event) => {
          if (pointer.current === "touch") event.preventDefault();
        }}
      >
        {children}
      </ContextMenuTrigger>
      <ContextMenuContent className="min-w-60">
        <MenuBody entries={entries} header={header} Label={ContextMenuLabel} Item={ContextMenuItem} Separator={ContextMenuSeparator} />
      </ContextMenuContent>
    </ContextMenu>
  );
}
