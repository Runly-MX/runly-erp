import { forwardRef } from 'react'
import * as DropdownMenuPrimitive from '@radix-ui/react-dropdown-menu'
import { Check, ChevronRight, Circle } from 'lucide-react'
import { cn, mergeRefs } from '../lib/utils.js'
import { menuIconFor } from '../lib/menu-icons.js'
import { useIsolatedScrollRef } from '../hooks/useIsolatedScroll.js'
import { keepFocusInOpenDialog } from '../lib/menuFocus.js'

const DropdownMenu = DropdownMenuPrimitive.Root
const DropdownMenuTrigger = DropdownMenuPrimitive.Trigger
const DropdownMenuGroup = DropdownMenuPrimitive.Group
const DropdownMenuPortal = DropdownMenuPrimitive.Portal
const DropdownMenuSub = DropdownMenuPrimitive.Sub
const DropdownMenuRadioGroup = DropdownMenuPrimitive.RadioGroup

const DropdownMenuSubTrigger = forwardRef(function DropdownMenuSubTrigger(
  { className, inset, children, ...props },
  ref
) {
  return (
    <DropdownMenuPrimitive.SubTrigger
      ref={ref}
      className={cn(
        'flex cursor-default select-none items-center gap-2 rounded-lg px-2 py-1.5 text-sm outline-none',
        'focus:bg-[hsl(var(--foreground))]/[0.07]',
        'data-[state=open]:bg-[hsl(var(--foreground))]/[0.07]',
        inset && 'pl-8',
        className
      )}
      {...props}
    >
      {children}
      <ChevronRight className="ml-auto h-4 w-4" />
    </DropdownMenuPrimitive.SubTrigger>
  )
})

const DropdownMenuSubContent = forwardRef(function DropdownMenuSubContent(
  { className, ...props },
  ref
) {
  // Portalled: inline, it lives inside the parent menu's overflow-hidden box
  // and gets clipped (unreachable items in nested menus).
  return (
    <DropdownMenuPrimitive.Portal>
    <DropdownMenuPrimitive.SubContent
      ref={ref}
      className={cn(
        'z-50 min-w-[8rem] overflow-hidden rounded-xl glass-floating p-1.5 origin-(--radix-dropdown-menu-content-transform-origin) duration-200 ease-[cubic-bezier(0.23,1,0.32,1)] data-[state=closed]:duration-150 motion-reduce:animate-none',
        'data-[state=open]:animate-in data-[state=closed]:animate-out',
        'data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0',
        'data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95',
        'data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2',
        'data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2',
        className
      )}
      {...props}
    />
    </DropdownMenuPrimitive.Portal>
  )
})

const DropdownMenuContent = forwardRef(function DropdownMenuContent(
  { className, sideOffset = 4, onCloseAutoFocus, ...props },
  ref
) {
  const handleCloseAutoFocus = keepFocusInOpenDialog(onCloseAutoFocus)
  // Keep wheel/touch scrolling alive for long menus opened from inside a
  // Dialog/Sheet. See useIsolatedScroll for the full explanation.
  const scrollRef = useIsolatedScrollRef()
  // callback ref: the content node mounts only while open
  return (
    <DropdownMenuPrimitive.Portal>
      <DropdownMenuPrimitive.Content
        ref={mergeRefs(ref, scrollRef)}
        sideOffset={sideOffset}
        onCloseAutoFocus={handleCloseAutoFocus}
        className={cn(
          // Width follows the longest item (a fixed w-N from the caller becomes a minimum),
          // so an option never breaks into two lines.
          'z-50 min-w-[8rem] w-max max-w-[min(26rem,calc(100vw-1.5rem))] overflow-hidden rounded-xl glass-floating p-1.5 origin-(--radix-dropdown-menu-content-transform-origin) duration-200 ease-[cubic-bezier(0.23,1,0.32,1)] data-[state=closed]:duration-150 motion-reduce:animate-none',
          'data-[state=open]:animate-in data-[state=closed]:animate-out',
          'data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0',
          'data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95',
          'data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2',
          'data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2',
          typeof className === 'string' ? className.replace(/(^|\s)w-(\d+|\[[^\]]+\])(?=\s|$)/g, '$1min-w-$2') : className
        )}
        {...props}
      />
    </DropdownMenuPrimitive.Portal>
  )
})

const DropdownMenuItem = forwardRef(function DropdownMenuItem(
  { className, inset, children, ...props },
  ref
) {
  // A plain-text action gets the icon of its verb (Editar, Duplicar, Eliminar...).
  const Icon = menuIconFor(children)
  return (
    <DropdownMenuPrimitive.Item
      ref={ref}
      className={cn(
        'relative flex cursor-default select-none items-center gap-3 whitespace-nowrap rounded-lg px-3 py-2 text-sm outline-none pointer-coarse:min-h-11',
        'focus:bg-[hsl(var(--foreground))]/[0.07] focus:text-[hsl(var(--foreground))]',
        'data-[disabled]:pointer-events-none data-[disabled]:opacity-50',
        '[&>svg]:size-4 [&>svg]:shrink-0',
        inset && 'pl-8',
        className
      )}
      {...props}
    >
      {Icon ? <><Icon className="opacity-70" aria-hidden="true" />{children}</> : children}
    </DropdownMenuPrimitive.Item>
  )
})

const DropdownMenuCheckboxItem = forwardRef(function DropdownMenuCheckboxItem(
  { className, children, checked, ...props },
  ref
) {
  return (
    <DropdownMenuPrimitive.CheckboxItem
      ref={ref}
      className={cn(
        'relative flex cursor-default select-none items-center rounded-lg py-1.5 pl-8 pr-2 text-sm outline-none transition-colors',
        'focus:bg-[hsl(var(--foreground))]/[0.07]',
        'data-[disabled]:pointer-events-none data-[disabled]:opacity-50',
        className
      )}
      checked={checked}
      {...props}
    >
      <span className="absolute left-2 flex h-3.5 w-3.5 items-center justify-center">
        <DropdownMenuPrimitive.ItemIndicator>
          <Check className="h-4 w-4 text-(--brand-primary)" />
        </DropdownMenuPrimitive.ItemIndicator>
      </span>
      {children}
    </DropdownMenuPrimitive.CheckboxItem>
  )
})

const DropdownMenuRadioItem = forwardRef(function DropdownMenuRadioItem(
  { className, children, ...props },
  ref
) {
  return (
    <DropdownMenuPrimitive.RadioItem
      ref={ref}
      className={cn(
        'relative flex cursor-default select-none items-center rounded-lg py-1.5 pl-8 pr-2 text-sm outline-none transition-colors',
        'focus:bg-[hsl(var(--foreground))]/[0.07]',
        'data-[disabled]:pointer-events-none data-[disabled]:opacity-50',
        className
      )}
      {...props}
    >
      <span className="absolute left-2 flex h-3.5 w-3.5 items-center justify-center">
        <DropdownMenuPrimitive.ItemIndicator>
          <Circle className="h-2 w-2 fill-(--brand-primary) text-(--brand-primary)" />
        </DropdownMenuPrimitive.ItemIndicator>
      </span>
      {children}
    </DropdownMenuPrimitive.RadioItem>
  )
})

const DropdownMenuLabel = forwardRef(function DropdownMenuLabel(
  { className, inset, ...props },
  ref
) {
  return (
    <DropdownMenuPrimitive.Label
      ref={ref}
      className={cn(
        'px-2 py-1.5 text-xs font-medium text-[hsl(var(--muted-foreground))]',
        inset && 'pl-8',
        className
      )}
      {...props}
    />
  )
})

const DropdownMenuSeparator = forwardRef(function DropdownMenuSeparator(
  { className, ...props },
  ref
) {
  return (
    <DropdownMenuPrimitive.Separator
      ref={ref}
      className={cn('mx-2 my-1.5 h-px bg-[hsl(var(--foreground))]/10', className)}
      {...props}
    />
  )
})

function DropdownMenuShortcut({ className, ...props }) {
  return (
    <span
      className={cn('ml-auto text-xs tracking-widest text-[hsl(var(--muted-foreground))]', className)}
      {...props}
    />
  )
}

export {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuCheckboxItem,
  DropdownMenuRadioItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuGroup,
  DropdownMenuPortal,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuRadioGroup,
}
