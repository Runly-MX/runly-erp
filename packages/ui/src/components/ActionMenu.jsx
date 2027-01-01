import { MoreHorizontal } from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from './DropdownMenu.jsx'
import { Button } from './Button.jsx'
import { cn } from '../lib/utils.js'
import { menuIconFor } from '../lib/menu-icons.js'

// triggerClassName / triggerVariant: optional styling of the trigger button,
// e.g. a 44px outlined trigger next to a full-width action on phones.
export function ActionMenu({ items = [], label = 'Acciones', triggerClassName, triggerVariant = 'ghost' }) {
  const normalItems = items.filter((i) => i.variant !== 'destructive')
  const destructiveItems = items.filter((i) => i.variant === 'destructive')

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant={triggerVariant} size="icon-sm" aria-label={label} className={triggerClassName}>
          <MoreHorizontal className="h-4 w-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-56">
        {normalItems.map((item, index) => {
          const Icon = item.icon ?? menuIconFor(item.label)
          return (
            <DropdownMenuItem
              key={index}
              onClick={item.onClick}
              disabled={item.disabled}
              className="cursor-pointer"
            >
              {Icon && <Icon className="h-4 w-4 text-[hsl(var(--muted-foreground))]" />}
              {item.label}
            </DropdownMenuItem>
          )
        })}

        {destructiveItems.length > 0 && normalItems.length > 0 && (
          <DropdownMenuSeparator />
        )}

        {destructiveItems.map((item, index) => {
          const Icon = item.icon ?? menuIconFor(item.label)
          return (
            <DropdownMenuItem
              key={`d-${index}`}
              onClick={item.onClick}
              disabled={item.disabled}
              className={cn('cursor-pointer text-destructive focus:text-destructive')}
            >
              {Icon && <Icon className="h-4 w-4" />}
              {item.label}
            </DropdownMenuItem>
          )
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
