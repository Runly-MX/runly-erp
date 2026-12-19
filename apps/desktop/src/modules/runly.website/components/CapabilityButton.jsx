import { Button } from '@runly/ui'
import { useId } from 'react'
import { reasonText } from '../lib/capabilities.js'

// A button gated by a capability ({ allowed, reason }). When not allowed it is
// disabled and the reason stays readable (title + screen-reader text), so the
// user always learns why. The server still enforces every command.
export function CapabilityButton({ capability, children, disabledReason, ...props }) {
  const reasonId = useId()
  const allowed = capability ? capability.allowed : true
  const reason = !allowed ? (disabledReason ?? reasonText(capability?.reason)) : ''
  return (
    <span title={reason || undefined} className="inline-flex flex-col gap-1" tabIndex={reason ? 0 : undefined} aria-describedby={reason ? reasonId : undefined}>
      <Button {...props} disabled={props.disabled || !allowed} aria-describedby={reason ? reasonId : props['aria-describedby']}>
        {children}
      </Button>
      {reason ? <span id={reasonId} className={capability?.reason?.code === 'isolation_required' ? 'max-w-64 text-xs text-[hsl(var(--muted-foreground))]' : 'sr-only'}>{reason}</span> : null}
    </span>
  )
}
