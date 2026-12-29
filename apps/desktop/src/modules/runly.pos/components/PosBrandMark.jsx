import { useState } from 'react'
import { Store } from 'lucide-react'
import { cn } from '@runly/ui'

const SIZES = { md: ['h-9 w-9 rounded-md', 'h-5 w-5', 'p-0.5'], lg: ['h-16 w-16 rounded-2xl', 'h-8 w-8', 'p-1.5'] }

// The company's logo at the head of the register; the store icon while there is none (or it cannot be loaded).
export default function PosBrandMark({ logoUrl, size = 'md', className }) {
  const [failed, setFailed] = useState(null)
  const [box, icon, pad] = SIZES[size]
  if (logoUrl && failed !== logoUrl) {
    return <img src={logoUrl} alt="" onError={() => setFailed(logoUrl)} className={cn('shrink-0 border border-[hsl(var(--border))] bg-white object-contain', box, pad, className)} />
  }
  return <span className={cn('flex shrink-0 items-center justify-center bg-(--pos-band) text-(--pos-band-accent)', box, className)}><Store className={icon} aria-hidden="true" /></span>
}
