// One frame for the POS list screens (Ventas, Clientes, Cotizaciones, Conciliación, Analítica): same width, padding and
// a 16 px step between the title row and the content.
import { PageHeader } from '@runly/ui'

export const POS_CARD = 'rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--card))]'
export const POS_ROW_BUTTON = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[hsl(var(--ring))]'

export default function PosListPage({ title, actions, children }) {
  return (
    <div className="min-h-full p-4 md:p-6 print:p-0">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-4">
        <PageHeader compact title={title} actions={actions} className="min-h-10 pb-0 print:hidden" />
        {children}
      </div>
    </div>
  )
}
