import { Button, Popover, PopoverContent, PopoverTrigger } from '@runly/ui'
import { useId } from 'react'
import { resolveCapability } from '../lib/siteModel.js'

// A button gated by a capability ({ allowed, reason }). When it is not allowed the button is disabled and the reason
// opens in a popover (click, tap or keyboard) instead of growing the layout; screen readers get it as a description.
// The server still enforces every command.
export function CapabilityButton({ capability, children, disabledReason, ...props }) {
  const reasonId = useId()
  const resolved = resolveCapability(capability)
  const reason = !resolved.allowed ? (disabledReason ?? resolved.text) : ''
  if (!reason) return <Button {...props}>{children}</Button>
  return (
    <Popover>
      <PopoverTrigger asChild>
        <span
          role="button"
          tabIndex={0}
          aria-disabled="true"
          aria-describedby={reasonId}
          title={reason}
          className="inline-flex max-w-full cursor-help rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--ring))]"
          onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); event.currentTarget.click() } }}
        >
          <Button {...props} disabled tabIndex={-1} className={`pointer-events-none ${props.className ?? ''}`}>{children}</Button>
        </span>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-64 text-sm"><p id={reasonId}>{reason}</p></PopoverContent>
    </Popover>
  )
}
